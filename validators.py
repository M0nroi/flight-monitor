"""
Camada de validação estrita, sanitização, cálculo de Smart Score e auditoria de dados.
Garante que nenhuma oferta corrompida, duplicada, sem passageiros sincronizados ou com
links quebrados chegue ao banco SQLite ou à API consumida pelo frontend React.
"""
from datetime import datetime
import math
import re
from typing import Any
from urllib.parse import urlparse

from providers.base import FlightOffer
from providers.url_builder import FlightUrlBuilder

IATA_RE = re.compile(r"^[A-Z]{3}$")
ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

# Agrupamento automático de aeroportos da mesma área metropolitana
# Crucial para capturar voos low-cost / regionais como Azul VCP -> ORY (Paris Orly) e Newark (EWR)
METROPOLITAN_AIRPORTS: dict[str, list[str]] = {
    "CDG": ["CDG", "ORY"],
    "ORY": ["ORY", "CDG"],
    "JFK": ["JFK", "EWR"],
    "EWR": ["EWR", "JFK"],
    "MXP": ["MXP", "LIN"],
    "LIN": ["LIN", "MXP"],
    "FCO": ["FCO", "CIA"],
    "LHR": ["LHR", "LGW"],
}


def expand_destination_airports(code: str, alt_airports: list[str] | None = None) -> list[str]:
    """Retorna o código principal seguido dos aeroportos alternativos da mesma metrópole sem duplicatas."""
    primary = (code or "").strip().upper()
    ordered: list[str] = []
    if IATA_RE.match(primary):
        ordered.append(primary)

    candidates = list(alt_airports or [])
    if not candidates and primary in METROPOLITAN_AIRPORTS:
        candidates = METROPOLITAN_AIRPORTS[primary]

    for c in candidates:
        cu = (c or "").strip().upper()
        if IATA_RE.match(cu) and cu not in ordered:
            ordered.append(cu)
    return ordered


def _is_valid_iata(code: Any) -> bool:
    return isinstance(code, str) and bool(IATA_RE.match(code.strip().upper()))


def _is_valid_iso_date(value: Any) -> bool:
    if not isinstance(value, str) or not ISO_DATE_RE.match(value.strip()):
        return False
    try:
        datetime.strptime(value.strip(), "%Y-%m-%d")
        return True
    except ValueError:
        return False


def sanitize_offer(offer: FlightOffer) -> FlightOffer | None:
    """
    Valida uma oferta antes da gravação no banco SQLite.
    Retorna None caso detecte preço absurdo/NaN, datas invertidas, aeroportos inválidos ou duração irreal.
    """
    if not offer:
        return None

    origin = (offer.origin or "").strip().upper()
    destination = (offer.destination or "").strip().upper()
    if not _is_valid_iata(origin) or not _is_valid_iata(destination) or origin == destination:
        return None

    try:
        price = float(offer.price)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(price) or price < 50.0 or price > 150000.0:
        return None

    dep_date = (offer.departure_date or "").strip()
    if not _is_valid_iso_date(dep_date):
        return None

    ret_date = offer.return_date.strip() if isinstance(offer.return_date, str) and offer.return_date.strip() else None
    if ret_date is not None:
        if not _is_valid_iso_date(ret_date) or ret_date < dep_date:
            return None

    dur = int(offer.duration_minutes or 0)
    if dur <= 0 or dur > 6000:
        # Se o provedor retornou duração zerada por falha de parsing, descarta ou normaliza apenas se > 0
        return None

    adults = max(1, int(offer.adults or 1))
    children = max(0, int(offer.children or 0))
    infants = max(0, int(offer.infants_on_lap or 0))
    carry_on = max(0, int(offer.carry_on_bags or 0))
    checked = max(0, int(offer.checked_bags or 0))

    offer.origin = origin
    offer.destination = destination
    offer.departure_date = dep_date
    offer.return_date = ret_date
    offer.price = round(price, 2)
    offer.adults = adults
    offer.children = children
    offer.infants_on_lap = infants
    offer.carry_on_bags = carry_on
    offer.checked_bags = checked
    offer.duration_minutes = dur
    offer.stops = max(0, int(offer.stops or 0))
    offer.currency = (offer.currency or "BRL").strip().upper()
    offer.seat_type = (offer.seat_type or "economy").strip().lower()
    return offer


def compute_smart_score(
    flight: dict[str, Any],
    route_min: float | None = None,
    route_median: float | None = None,
) -> tuple[int, float]:
    """
    Calcula nota de custo-benefício (0 a 100) ponderando preço vs mediana (65%),
    eficiência de duração (20%) e penalidade de paradas (15%).
    Retorna (smart_score, price_per_person).
    """
    price = float(flight.get("price") or 0.0)
    adults = max(1, int(flight.get("adults") or 1))
    children = max(0, int(flight.get("children") or 0))
    total_pax = max(1, adults + children)
    price_per_person = round(price / total_pax, 2) if price > 0 else 0.0

    if price <= 0:
        return 0, 0.0

    # 1. Competitividade de preço (65%)
    ref_min = float(route_min) if route_min and route_min > 0 else price
    ref_med = float(route_median) if route_median and route_median > ref_min else ref_min * 1.45

    if price <= ref_min:
        price_score = 100.0
    elif price >= ref_med * 1.35:
        price_score = 20.0
    else:
        ratio = (price - ref_min) / max(1.0, (ref_med * 1.35) - ref_min)
        price_score = max(20.0, 100.0 - ratio * 80.0)

    # 2. Eficiência de duração (20%)
    dur = int(flight.get("duration_minutes") or 0)
    if dur <= 0:
        dur_score = 60.0
    elif dur <= 660:  # <= 11h
        dur_score = 100.0
    elif dur >= 1500:  # >= 25h
        dur_score = 20.0
    else:
        dur_score = 100.0 - ((dur - 660) / (1500 - 660)) * 80.0

    # 3. Penalidade de conexões (15%)
    stops = int(flight.get("stops") if flight.get("stops") is not None else 1)
    if stops <= 0:
        stops_score = 100.0
    elif stops == 1:
        stops_score = 72.0
    else:
        stops_score = 35.0

    total = round(price_score * 0.65 + dur_score * 0.20 + stops_score * 0.15)
    return max(1, min(100, int(total))), price_per_person


def _validate_url_integrity(url: str, platform: str, adults: int) -> str | None:
    """Retorna descrição do erro se a URL estiver malformada ou vazia, senão None."""
    if not url or not isinstance(url, str) or not url.startswith("https://"):
        return f"{platform}: URL ausente ou protocolo inválido"

    parsed = urlparse(url)
    if not parsed.netloc or not parsed.path:
        return f"{platform}: URL incompleta ({url})"

    # Detecta rota sem destino ou sem origem no path (ex.: //270225 ou GRU-/2027...)
    if "//" in parsed.path or "-/" in parsed.path or "/-" in parsed.path:
        return f"{platform}: segmento IATA vazio no path ({parsed.path})"

    if platform == "google":
        if "tfs=" not in url:
            return "google: parâmetro protobuf tfs ausente"
        tfs_part = url.split("tfs=", 1)[1].split("&", 1)[0]
        if any(ch in tfs_part for ch in ("+", "/", " ", "=")):
            return "google: tfs contém caracteres não URL-safe"
    elif platform == "skyscanner":
        if f"adultsv2={adults}" not in url:
            return f"skyscanner: contagem adultsv2={adults} ausente"
    elif platform == "kiwi":
        has_pax = bool(re.search(rf"(?:adults|passengers)={adults}(?:[-&]|$)", url))
        if not has_pax:
            return f"kiwi: contagem adults={adults} ausente"
    elif platform == "kayak":
        if adults > 1 and f"/{adults}adults" not in url:
            return f"kayak: contagem /{adults}adults ausente"

    return None


def validate_and_enrich_flight(
    f: dict[str, Any],
    search_cfg: dict[str, Any],
    fallback_dest: str = "",
    fallback_origin: str = "",
) -> tuple[dict[str, Any], list[str]]:
    """
    Normaliza, sincroniza parâmetros de passageiros/bagagens com o config ativo,
    reconstrói os 4 links de compra e audita 100% da integridade da saída.
    """
    issues: list[str] = []

    raw_orig = (f.get("origin") or fallback_origin or search_cfg.get("origin") or "GRU").strip().upper()
    if raw_orig == "ALL" or not _is_valid_iata(raw_orig):
        cfg_orig = (fallback_origin or search_cfg.get("origin") or "GRU").strip().upper()
        raw_orig = cfg_orig if _is_valid_iata(cfg_orig) else "GRU"

    raw_dest = (
        f.get("destination")
        or f.get("city")
        or f.get("code")
        or fallback_dest
        or ""
    ).strip().upper()

    if not _is_valid_iata(raw_dest):
        issues.append(f"IATA de destino inválido: '{raw_dest}'")

    dep_date = (f.get("departure_date") or f.get("cheapest_date") or "").strip()
    ret_date_raw = f.get("return_date") or f.get("cheapest_return_date")
    ret_date = ret_date_raw.strip() if isinstance(ret_date_raw, str) and ret_date_raw.strip() else None

    if not _is_valid_iso_date(dep_date):
        issues.append(f"Data de partida inválida: '{dep_date}'")
    if ret_date is not None and (not _is_valid_iso_date(ret_date) or ret_date < dep_date):
        issues.append(f"Data de retorno inválida: '{ret_date}'")

    # Sincronia estrita com os filtros do usuário para dados e links
    cfg_adults = search_cfg.get("adults")
    cfg_children = search_cfg.get("children")
    cfg_infants = search_cfg.get("infants_on_lap")
    cfg_carry = search_cfg.get("carry_on_bags")
    cfg_checked = search_cfg.get("checked_bags")
    cfg_seat = search_cfg.get("seat_type")
    cfg_currency = search_cfg.get("currency")
    cfg_max_stops = search_cfg.get("max_stops")

    adults = int(f.get("adults") or cfg_adults or 1)
    children = int(f.get("children") if f.get("children") is not None else (cfg_children if cfg_children is not None else 0))
    infants_on_lap = int(f.get("infants_on_lap") if f.get("infants_on_lap") is not None else (cfg_infants if cfg_infants is not None else 0))
    carry_on_bags = int(cfg_carry if cfg_carry is not None else (f.get("carry_on_bags") if f.get("carry_on_bags") is not None else 0))
    checked_bags = int(cfg_checked if cfg_checked is not None else (f.get("checked_bags") if f.get("checked_bags") is not None else 0))
    seat_type = str(cfg_seat or f.get("seat_type") or "economy").strip().lower()
    currency = str(cfg_currency or f.get("currency") or "BRL").strip().upper()
    max_stops = cfg_max_stops if cfg_max_stops is not None else f.get("max_stops")

    f["origin"] = raw_orig
    if "destination" in f or raw_dest:
        f["destination"] = raw_dest
    f["adults"] = max(1, adults)
    f["children"] = max(0, children)
    f["infants_on_lap"] = max(0, infants_on_lap)
    f["carry_on_bags"] = max(0, carry_on_bags)
    f["checked_bags"] = max(0, checked_bags)
    f["seat_type"] = seat_type
    f["currency"] = currency

    # Parâmetros ativos para os links diretos (sempre refletem 100% da configuração atual de busca!)
    link_adults = max(1, int(cfg_adults or f["adults"]))
    link_children = max(0, int(cfg_children if cfg_children is not None else f["children"]))
    link_infants = max(0, int(cfg_infants if cfg_infants is not None else f["infants_on_lap"]))
    link_carry = max(0, int(f["carry_on_bags"]))
    link_checked = max(0, int(f["checked_bags"]))
    link_max_stops = int(max_stops) if max_stops is not None and str(max_stops).strip() != "" else None

    # Arredondamento limpo de valores monetários (evita R$ 10770.726603)
    for price_field in ("price", "min_price", "avg_price", "max_price", "median_price", "p10_price"):
        if f.get(price_field) is not None:
            try:
                f[price_field] = round(float(f[price_field]), 2)
            except (TypeError, ValueError):
                issues.append(f"Campo numérico inválido: {price_field}")

    effective_price = f.get("price") if f.get("price") is not None else f.get("min_price")
    if effective_price is not None and effective_price <= 0:
        issues.append(f"Preço inválido: {effective_price}")

    # Gera URLs apenas se origem, destino e data de ida forem válidos
    if not issues:
        f["google_link"] = FlightUrlBuilder.google_flights(
            origin=raw_orig,
            dest=raw_dest,
            dep_date=dep_date,
            ret_date=ret_date,
            adults=link_adults,
            children=link_children,
            infants_on_lap=link_infants,
            carry_on_bags=link_carry,
            checked_bags=link_checked,
            seat_type=seat_type,
            currency=currency,
            max_stops=link_max_stops,
        )
        f["skyscanner_link"] = FlightUrlBuilder.skyscanner(
            origin=raw_orig,
            dest=raw_dest,
            dep_date=dep_date,
            ret_date=ret_date,
            adults=link_adults,
            children=link_children,
            infants_on_lap=link_infants,
            seat_type=seat_type,
            currency=currency,
            max_stops=link_max_stops,
        )

        existing_deep = f.get("deep_link")
        want_bags_token = f"bags={link_carry}.{link_checked}-" if (link_carry > 0 or link_checked > 0) else ""
        can_keep_kiwi_deep = (
            f.get("provider") == "Kiwi"
            and isinstance(existing_deep, str)
            and existing_deep.startswith("https://www.kiwi.com/")
            and bool(re.search(rf"(?:adults|passengers)={link_adults}(?:[-&]|$)", existing_deep))
            and (not want_bags_token or want_bags_token in existing_deep)
        )
        if can_keep_kiwi_deep:
            f["kiwi_link"] = existing_deep
        else:
            f["kiwi_link"] = FlightUrlBuilder.kiwi(
                origin=raw_orig,
                dest=raw_dest,
                dep_date=dep_date,
                ret_date=ret_date,
                adults=link_adults,
                children=link_children,
                infants_on_lap=link_infants,
                carry_on_bags=link_carry,
                checked_bags=link_checked,
                seat_type=seat_type,
                currency=currency,
                max_stops=link_max_stops,
            )

        f["kayak_link"] = FlightUrlBuilder.kayak(
            origin=raw_orig,
            dest=raw_dest,
            dep_date=dep_date,
            ret_date=ret_date,
            adults=link_adults,
            children=link_children,
            infants_on_lap=link_infants,
            carry_on_bags=link_carry,
            checked_bags=link_checked,
            seat_type=seat_type,
            max_stops=link_max_stops,
        )
        f["provider_link"] = f["kiwi_link"] if f.get("provider") == "Kiwi" else f["google_link"]

        for plat, key in (("google", "google_link"), ("skyscanner", "skyscanner_link"), ("kiwi", "kiwi_link"), ("kayak", "kayak_link")):
            err = _validate_url_integrity(f.get(key, ""), plat, link_adults)
            if err:
                issues.append(err)

    f["data_validated"] = len(issues) == 0
    return f, issues


def audit_payload_batch(items: list[dict[str, Any]], search_cfg: dict[str, Any]) -> dict[str, Any]:
    """
    Consolida relatório de validação de um lote de voos/ofertas retornado ao frontend.
    """
    warnings: list[str] = []
    checked = 0
    valid = 0
    target_adults = int(search_cfg.get("adults", 1))
    target_bags = int(search_cfg.get("checked_bags", 0))
    pax_synced = True

    seen_keys = set()
    dupes = 0

    for item in items:
        checked += 1
        if item.get("data_validated", False):
            valid += 1
        else:
            warnings.append(f"Oferta {item.get('origin')}-{item.get('destination')} ({item.get('departure_date')}) falhou na validação.")

        if int(item.get("adults", 0)) != target_adults or int(item.get("checked_bags", 0)) != target_bags:
            pax_synced = False

        key = (
            item.get("origin"),
            item.get("destination"),
            item.get("departure_date"),
            item.get("return_date"),
            item.get("airlines"),
            round(float(item.get("price") or item.get("min_price") or 0.0)),
            item.get("provider"),
        )
        if key in seen_keys:
            dupes += 1
        seen_keys.add(key)

    if dupes > 0:
        warnings.append(f"Detectadas {dupes} duplicatas no lote.")
    if not pax_synced:
        warnings.append("Divergência pontual de passageiros/bagagens com o filtro ativo (ex.: dados legados em fallback).")

    pct = round((valid / checked) * 100.0, 1) if checked > 0 else 100.0
    return {
        "is_valid": len(warnings) == 0 and valid == checked,
        "checked_count": checked,
        "valid_count": valid,
        "valid_links_pct": pct,
        "passengers_synced": pax_synced,
        "duplicates_found": dupes,
        "warnings": warnings[:10],
        "checked_at": datetime.now().isoformat(),
    }
