"""
Motor do Buscador Avançado de Preços (AdvancedSearchEngine).
Suporta 3 modos avançados com validação estrita de dados:
  1. flexible  -> Busca Multi-Origem × Multi-Destino, dias da semana, câmbio (BRL/USD/EUR) e Matriz de Calor.
  2. hub_combo -> Garimpo em 2 Emissões (Brasil <-> Hub Europeu barato + Trecho interno Low-Cost).
  3. open_jaw  -> Roteiro Multi-Cidades (Chegar por Cidade A e Voltar por Cidade B).
"""
import concurrent.futures
from datetime import datetime, timedelta
import logging
import re
import threading
import time
from typing import Any

from pydantic import BaseModel, Field
import requests

from providers.base import FlightOffer
from providers.url_builder import FlightUrlBuilder
from smart_routing import SmartRoutingEngine, normalize_smart_routing_config
from utils import format_iso_date, generate_date_range, generate_monthly_sample_dates, parse_date
from validators import (
    audit_payload_batch,
    compute_smart_score,
    expand_destination_airports,
    sanitize_offer,
    validate_and_enrich_flight,
)

logger = logging.getLogger("FlyDealAdvancedSearch")
IATA_RE = re.compile(r"^[A-Z]{3}$")

DEFAULT_FX_RATES = {"BRL": 1.0, "USD": 5.80, "EUR": 6.15}
DEFAULT_EURO_HUBS = ["MAD", "LIS", "BCN", "OPO"]


class AdvancedSearchRequest(BaseModel):
    mode: str = "flexible"  # "flexible" | "hub_combo" | "open_jaw"
    origins: list[str] = Field(default_factory=lambda: ["GRU", "VCP"])
    destinations: list[str] = Field(default_factory=lambda: ["LIS", "MAD", "FCO"])
    open_jaw_return_origins: list[str] = Field(default_factory=lambda: ["FCO", "CDG"])
    trip_type: str = "round-trip"  # "round-trip" | "one-way"
    dep_start: str
    dep_end: str
    exact_return_date: str | None = None
    min_stay_days: int = 7
    max_stay_days: int = 12
    weekdays_only: list[int] | None = None  # 0=Seg .. 6=Dom
    adults: int = 2
    children: int = 0
    infants_on_lap: int = 0
    carry_on_bags: int = 2
    checked_bags: int = 2
    seat_type: str = "economy"
    max_stops: int | None = None
    max_price: float | None = None
    quote_currency: str = "BRL"  # "BRL" | "USD" | "EUR"
    providers: list[str] = Field(default_factory=lambda: ["Google Flights", "Kiwi"])
    fetch_live: bool = False
    max_live_combinations: int = 16
    # Parâmetros inteligentes para modo hub_combo (Meios & Jumps Multi-Salto)
    max_jumps: int = 1  # Padrão: 1 salto (configurável de 1 a 3)
    transfer_buffer_days: int = 1
    preferred_hubs: list[str] = Field(default_factory=list)
    scan_18_months: bool = False
    include_positioning: bool = True


class AdvancedSearchEngine:
    """Orquestra consultas avançadas no banco SQLite e varreduras ao vivo direcionadas."""

    def __init__(
        self,
        flight_provider: Any,
        kiwi_provider: Any,
        history_engine: Any,
        smart_router: SmartRoutingEngine | None = None,
    ):
        self.flight_provider = flight_provider
        self.kiwi_provider = kiwi_provider
        self.history_engine = history_engine
        self.smart_router = smart_router or SmartRoutingEngine(flight_provider, kiwi_provider, history_engine)
        self._lock = threading.Lock()
        self._cancel_event = threading.Event()
        self._search_seq: int = 0
        self._fx_cache: tuple[float, dict[str, float]] = (0.0, dict(DEFAULT_FX_RATES))
        self.state: dict[str, Any] = {
            "is_running": False,
            "mode": "flexible",
            "quote_currency": "BRL",
            "fx_rates": dict(DEFAULT_FX_RATES),
            "progress": 0.0,
            "completed": 0,
            "total": 0,
            "status_text": "Pronto para buscar",
            "error": None,
            "results": [],
            "matrix": [],
            "hub_combos": [],
            "open_jaw_combos": [],
            "summary": None,
            "validation": None,
            "last_run": None,
        }

    def get_state(self) -> dict[str, Any]:
        with self._lock:
            return dict(self.state)

    def _is_active(self, search_id: int, cancel_ev: threading.Event) -> bool:
        return not cancel_ev.is_set() and search_id == self._search_seq

    def stop(self) -> dict[str, Any]:
        with self._lock:
            self._cancel_event.set()
            if self.state["is_running"]:
                self.state["status_text"] = "Interrompendo busca avançada..."
                return {"status": "stopping", "message": "Solicitação de parada da busca avançada enviada."}
            return {"status": "idle", "message": "Nenhuma busca avançada em execução."}

    def _get_fx_rates(self) -> dict[str, float]:
        """Obtém cotação USD->BRL e EUR->BRL com cache de 30 min e fallback seguro."""
        cached_ts, cached_rates = self._fx_cache
        if time.time() - cached_ts < 1800:
            return dict(cached_rates)

        rates = dict(DEFAULT_FX_RATES)
        try:
            resp = requests.get(
                "https://economia.awesomeapi.com.br/json/last/USD-BRL,EUR-BRL",
                timeout=3,
            )
            if resp.status_code == 200:
                payload = resp.json()
                usd = float(payload.get("USDBRL", {}).get("bid") or 0)
                eur = float(payload.get("EURBRL", {}).get("bid") or 0)
                if 2.0 < usd < 15.0:
                    rates["USD"] = round(usd, 4)
                if 2.0 < eur < 15.0:
                    rates["EUR"] = round(eur, 4)
        except Exception as exc:
            logger.debug(f"[AdvancedSearch] Fallback de câmbio: {exc}")

        self._fx_cache = (time.time(), rates)
        return dict(rates)

    @staticmethod
    def _clean_iata_list(codes: list[str], fallback: list[str]) -> list[str]:
        cleaned: list[str] = []
        for raw in codes:
            c = (raw or "").strip().upper()
            if IATA_RE.match(c) and c not in cleaned:
                cleaned.append(c)
        return cleaned or fallback

    @staticmethod
    def _effective_search_cfg(req: AdvancedSearchRequest) -> dict[str, Any]:
        return {
            "origin": req.origins[0] if req.origins else "GRU",
            "adults": max(1, req.adults),
            "children": max(0, req.children),
            "infants_on_lap": max(0, req.infants_on_lap),
            "carry_on_bags": max(0, req.carry_on_bags),
            "checked_bags": max(0, req.checked_bags),
            "seat_type": req.seat_type or "economy",
            "currency": (req.quote_currency or "BRL").upper(),
        }

    def _active_providers(self, requested: list[str]) -> list[Any]:
        req_set = {p.strip().lower() for p in requested if p}
        provs: list[Any] = []
        if not req_set or "google flights" in req_set or "google_flights" in req_set or "google" in req_set:
            provs.append(self.flight_provider)
        if not req_set or "kiwi" in req_set:
            provs.append(self.kiwi_provider)
        return provs or [self.flight_provider, self.kiwi_provider]

    def _search_target_live(
        self,
        origin: str,
        dest: str,
        dep_date: str,
        ret_date: str | None,
        req: AdvancedSearchRequest,
        cancel_ev: threading.Event | None = None,
    ) -> list[FlightOffer]:
        ev = cancel_ev or self._cancel_event
        if ev.is_set() or origin == dest:
            return []

        provs = self._active_providers(req.providers)
        curr = (req.quote_currency or "BRL").upper()
        collected: list[FlightOffer] = []

        def _call(p: Any) -> list[FlightOffer]:
            if ev.is_set():
                return []
            try:
                return p.search(
                    origin=origin,
                    destination=dest,
                    departure_date=dep_date,
                    return_date=ret_date,
                    adults=max(1, req.adults),
                    children=max(0, req.children),
                    infants_on_lap=max(0, req.infants_on_lap),
                    carry_on_bags=max(0, req.carry_on_bags),
                    checked_bags=max(0, req.checked_bags),
                    currency=curr,
                    seat_type=req.seat_type,
                    max_stops=req.max_stops,
                )
            except Exception as exc:
                logger.debug(f"[AdvLive] {p.name} {origin}->{dest} {dep_date}: {exc}")
                return []

        with concurrent.futures.ThreadPoolExecutor(max_workers=len(provs)) as pool:
            futs = [pool.submit(_call, p) for p in provs]
            for fut in concurrent.futures.as_completed(futs):
                try:
                    collected.extend(fut.result())
                except Exception:
                    pass

        valid: list[FlightOffer] = []
        for off in collected:
            clean = sanitize_offer(off)
            if clean is not None:
                valid.append(clean)

        if valid and curr == "BRL":
            try:
                self.history_engine.save_offers(valid, min_discount_pct=15.0)
            except Exception as exc:
                logger.debug(f"[AdvLive] Aviso ao persistir ofertas: {exc}")

        return valid

    def _offer_to_dict(self, o: FlightOffer) -> dict[str, Any]:
        return {
            "origin": o.origin,
            "destination": o.destination,
            "route": o.route_key,
            "departure_date": o.departure_date,
            "departure_time": o.departure_time,
            "return_date": o.return_date,
            "trip_type": "round-trip" if o.is_round_trip else "one-way",
            "price": round(float(o.price), 2),
            "currency": o.currency,
            "airlines": o.airlines_str,
            "stops": o.stops,
            "duration_minutes": o.duration_minutes,
            "adults": o.adults,
            "children": o.children,
            "infants_on_lap": o.infants_on_lap,
            "carry_on_bags": o.carry_on_bags,
            "checked_bags": o.checked_bags,
            "seat_type": o.seat_type,
            "provider": getattr(o, "provider", "Google Flights"),
            "deep_link": getattr(o, "deep_link", None),
            "is_deal": 1 if o.is_deal else 0,
            "deal_type": o.deal_type,
            "historical_discount": o.historical_discount,
            "found_at": o.found_at,
        }

    def _query_db_matches(
        self,
        origins: list[str],
        destinations: list[str],
        req: AdvancedSearchRequest,
        trip_type_override: str | None = None,
        dep_start_override: str | None = None,
        dep_end_override: str | None = None,
        ignore_weekdays: bool = False,
        ignore_stay: bool = False,
        limit: int = 250,
    ) -> list[dict[str, Any]]:
        """Consulta SQLite para o conjunto multi-origem x multi-destino aplicando filtros dinâmicos."""
        expanded_dests: list[str] = []
        for d in destinations:
            for a in expand_destination_airports(d):
                if a not in expanded_dests:
                    expanded_dests.append(a)
        if not origins or not expanded_dests:
            return []

        t_type = trip_type_override or req.trip_type
        d_start = dep_start_override or req.dep_start
        d_end = dep_end_override or req.dep_end

        orig_ph = ", ".join(["?"] * len(origins))
        dest_ph = ", ".join(["?"] * len(expanded_dests))
        where = [
            f"origin IN ({orig_ph})",
            f"destination IN ({dest_ph})",
            "departure_date >= ?",
            "departure_date <= ?",
            "trip_type = ?",
            "price > 0",
        ]
        params: list[Any] = [*origins, *expanded_dests, d_start, d_end, t_type]

        if req.max_stops is not None:
            where.append("stops <= ?")
            params.append(req.max_stops)
        if req.max_price is not None and req.max_price > 0 and req.quote_currency == "BRL":
            where.append("price <= ?")
            params.append(req.max_price)
        if req.providers and len(req.providers) < 2:
            where.append("provider = ?")
            params.append(req.providers[0])

        with self.history_engine._get_connection() as conn:
            cursor = conn.cursor()
            adults_val = max(1, req.adults)
            carry_val = max(0, req.carry_on_bags)
            checked_val = max(0, req.checked_bags)
            tiers = [
                ([*where, "adults = ?", "carry_on_bags = ?", "checked_bags = ?"], [*params, adults_val, carry_val, checked_val]),
                ([*where, "adults = ?", "checked_bags = ?"], [*params, adults_val, checked_val]),
                ([*where, "adults = ?"], [*params, adults_val]),
                (where, params),
            ]
            rows = []
            for t_where, t_params in tiers:
                cursor.execute(
                    f"SELECT * FROM flight_records WHERE {' AND '.join(t_where)} ORDER BY price ASC, found_at DESC LIMIT 800",
                    t_params,
                )
                rows = cursor.fetchall()
                if rows:
                    break

        filtered: list[dict[str, Any]] = []
        seen: dict[tuple[Any, ...], dict[str, Any]] = {}
        weekdays_set = set(req.weekdays_only) if (req.weekdays_only and not ignore_weekdays) else None

        for r in rows:
            item = dict(r)
            dep_str = item.get("departure_date") or ""
            ret_str = item.get("return_date")
            try:
                dep_dt = parse_date(dep_str)
            except Exception:
                continue

            if weekdays_set is not None and dep_dt.weekday() not in weekdays_set:
                continue

            if not ignore_stay and t_type == "round-trip" and ret_str:
                if req.exact_return_date:
                    if ret_str != req.exact_return_date:
                        continue
                else:
                    try:
                        stay = (parse_date(ret_str) - dep_dt).days
                        if stay < req.min_stay_days or stay > req.max_stay_days:
                            continue
                    except Exception:
                        continue

            key = (
                item.get("origin"),
                item.get("destination"),
                dep_str,
                ret_str or "",
                item.get("airlines"),
                round(float(item.get("price") or 0.0)),
                item.get("provider"),
            )
            prev = seen.get(key)
            if not prev or (item.get("found_at") or "") > (prev.get("found_at") or ""):
                seen[key] = item

        filtered = list(seen.values())
        filtered.sort(key=lambda x: float(x.get("price") or 999999.0))
        return filtered[:limit]

    def _enrich_and_score_list(
        self,
        items: list[dict[str, Any]],
        req: AdvancedSearchRequest,
        fx_rates: dict[str, float],
    ) -> list[dict[str, Any]]:
        eff_cfg = self._effective_search_cfg(req)
        curr = eff_cfg["currency"]
        fx = float(fx_rates.get(curr, 1.0))

        # Cache de medianas históricas em BRL para calcular Smart Score e Error Fare
        baselines: dict[str, tuple[float | None, float | None]] = {}
        enriched: list[dict[str, Any]] = []

        for raw in items:
            item = dict(raw)
            validate_and_enrich_flight(item, eff_cfg)
            if not item.get("data_validated"):
                continue

            orig_curr = (raw.get("currency") or "BRL").upper()
            raw_price = float(item.get("price") or 0.0)
            if orig_curr == "BRL" and curr != "BRL":
                # Converte oferta vinda do banco (BRL) para moeda solicitada na visualização
                item["price"] = round(raw_price / fx, 2)
                item["price_brl"] = round(raw_price, 2)
                item["currency"] = curr
            elif orig_curr != "BRL":
                item["price_brl"] = round(raw_price * float(fx_rates.get(orig_curr, fx)), 2)
            else:
                item["price_brl"] = round(raw_price, 2)

            if req.max_price is not None and req.max_price > 0 and item["price"] > req.max_price:
                continue

            dest_code = (item.get("destination") or "").upper()
            orig_code = (item.get("origin") or "").upper()
            b_key = f"{orig_code}-{dest_code}"
            if b_key not in baselines:
                st = self.history_engine.get_route_stats(
                    orig_code, dest_code, adults=req.adults, children=req.children,
                    destinations=expand_destination_airports(dest_code),
                )
                baselines[b_key] = (st.get("min_price"), st.get("median_price"))
            r_min_brl, r_med_brl = baselines[b_key]

            # Normaliza baseline para mesma escala de item["price"] ao calcular Smart Score
            scale = fx if (curr != "BRL") else 1.0
            r_min = round(r_min_brl / scale, 2) if r_min_brl else None
            r_med = round(r_med_brl / scale, 2) if r_med_brl else None

            score, ppp = compute_smart_score(item, route_min=r_min, route_median=r_med)
            item["smart_score"] = score
            item["price_per_person"] = ppp

            # Detector de Error Fare: >= 38% abaixo da mediana histórica em BRL
            if r_med_brl and r_med_brl > 0:
                disc_brl = round(((r_med_brl - item["price_brl"]) / r_med_brl) * 100.0, 1)
                if disc_brl >= 38.0:
                    item["is_error_fare"] = True
                    item["historical_discount"] = disc_brl
                    item["deal_type"] = f"POSSÍVEL ERROR FARE 🚨 (-{disc_brl:.0f}%)"
                elif item.get("historical_discount") is None and disc_brl >= 15.0:
                    item["historical_discount"] = disc_brl

            enriched.append(item)

        enriched.sort(key=lambda x: (-int(x.get("smart_score") or 0), float(x.get("price") or 999999.0)))
        enriched = self._unique_flight_dicts(enriched)
        if enriched:
            best_val = max(enriched, key=lambda x: (int(x.get("smart_score") or 0), -float(x.get("price") or 999999.0)))
            best_val["is_best_value"] = True
            cheapest = min(enriched, key=lambda x: float(x.get("price") or 999999.0))
            cheapest["is_cheapest"] = True

        return enriched

    @staticmethod
    def _build_heatmap_matrix(results: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Agrupa a menor tarifa encontrada por par (departure_date, destination) para a Matriz de Calor."""
        cells: dict[tuple[str, str], dict[str, Any]] = {}
        for f in results:
            key = (f.get("departure_date") or "", f.get("destination") or "")
            if not key[0] or not key[1]:
                continue
            cur = cells.get(key)
            if cur is None or float(f.get("price") or 999999.0) < float(cur["min_price"]):
                cells[key] = {
                    "departure_date": key[0],
                    "destination": key[1],
                    "origin": f.get("origin"),
                    "return_date": f.get("return_date"),
                    "min_price": f.get("price"),
                    "min_price_brl": f.get("price_brl"),
                    "currency": f.get("currency"),
                    "airline": f.get("airlines"),
                    "provider": f.get("provider"),
                    "smart_score": f.get("smart_score"),
                    "google_link": f.get("google_link"),
                    "kiwi_link": f.get("kiwi_link"),
                    "skyscanner_link": f.get("skyscanner_link"),
                    "kayak_link": f.get("kayak_link"),
                    "provider_link": f.get("provider_link"),
                }
        out = list(cells.values())
        out.sort(key=lambda c: (c["departure_date"], float(c["min_price"])))
        return out

    @staticmethod
    def _build_summary(
        results: list[dict[str, Any]],
        hub_combos: list[dict[str, Any]],
        open_jaw_combos: list[dict[str, Any]],
        req: AdvancedSearchRequest,
    ) -> dict[str, Any]:
        min_item = min(results, key=lambda x: float(x.get("price") or 999999.0)) if results else None
        best_score_item = max(results, key=lambda x: int(x.get("smart_score") or 0)) if results else None
        error_fares = sum(1 for x in results if x.get("is_error_fare") or (x.get("historical_discount") or 0) >= 35.0)
        best_combo_savings = max(
            [float(c.get("net_savings") or 0.0) for c in hub_combos] +
            [float(c.get("savings_vs_roundtrip") or 0.0) for c in open_jaw_combos] +
            [0.0]
        )
        return {
            "total_results": len(results),
            "min_price": min_item.get("price") if min_item else None,
            "min_price_currency": req.quote_currency,
            "min_route": f"{min_item['origin']} ➔ {min_item['destination']}" if min_item else None,
            "best_score": best_score_item.get("smart_score") if best_score_item else None,
            "best_score_route": f"{best_score_item['origin']} ➔ {best_score_item['destination']}" if best_score_item else None,
            "error_fares_count": error_fares,
            "hub_combos_count": len(hub_combos),
            "open_jaw_count": len(open_jaw_combos),
            "best_combo_savings": round(best_combo_savings, 2),
        }

    def _build_live_targets(
        self,
        origins: list[str],
        destinations: list[str],
        req: AdvancedSearchRequest,
    ) -> list[tuple[str, str, str, str | None]]:
        all_days = generate_date_range(req.dep_start, req.dep_end)
        if req.weekdays_only:
            wset = set(req.weekdays_only)
            all_days = [d for d in all_days if parse_date(d).weekday() in wset]
        if not all_days:
            all_days = [req.dep_start]

        # Amostragem uniforme se o range for longo para caber em max_live_combinations
        step = max(1, len(all_days) // 4)
        picked_days = all_days[::step][:5]
        mid_stay = (req.min_stay_days + req.max_stay_days) // 2

        targets: list[tuple[str, str, str, str | None]] = []
        for orig in origins:
            for dst in destinations:
                for airport in expand_destination_airports(dst)[:2]:
                    if orig == airport:
                        continue
                    for dep_str in picked_days:
                        if req.trip_type == "one-way":
                            ret_str = None
                        elif req.exact_return_date and req.exact_return_date >= dep_str:
                            ret_str = req.exact_return_date
                        else:
                            ret_str = format_iso_date(parse_date(dep_str) + timedelta(days=mid_stay))
                        targets.append((orig, airport, dep_str, ret_str))
                        if len(targets) >= req.max_live_combinations:
                            return targets
        return targets

    def _run_hub_combo_mode(
        self,
        origins: list[str],
        destinations: list[str],
        req: AdvancedSearchRequest,
        fx_rates: dict[str, float],
        search_id: int = 0,
        cancel_ev: threading.Event | None = None,
    ) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        """
        Executa Estratégias Inteligentes & Jumps Multi-Salto (1..3 saltos, padrão 1).
        Suporta janela de datas escolhida OU pesquisa inteligente dos 18 meses.
        """
        ev = cancel_ev or self._cancel_event
        eff_cfg = self._effective_search_cfg(req)
        curr = eff_cfg["currency"]
        fx = float(fx_rates.get(curr, 1.0))
        mid_stay = (req.min_stay_days + req.max_stay_days) // 2

        sr_cfg = normalize_smart_routing_config({
            "enabled": True,
            "max_jumps": req.max_jumps,
            "transfer_buffer_days": req.transfer_buffer_days,
            "preferred_hubs": req.preferred_hubs,
            "include_positioning": req.include_positioning,
            "max_hubs_per_hop": 4,
            "max_months_live": 6,
        })

        tasks_list: list[tuple[str, str]] = [
            (orig, dst) for orig in origins for dst in destinations if orig != dst
        ]
        if not tasks_list:
            return [], []

        combos: list[dict[str, Any]] = []
        baseline_offers_all: list[dict[str, Any]] = []
        leg_cache: dict[tuple[Any, ...], dict[str, Any] | None] = {}

        # Monta janelas mensais: ou 18 meses completos, ou os meses cobertos por [dep_start, dep_end]
        def _build_windows_for_pair(orig: str, dst: str) -> list[tuple[str, str | None, dict[str, Any] | None]]:
            if req.scan_18_months:
                dest_item = {
                    "code": dst,
                    "trip_type": req.trip_type,
                    "min_stay_days": req.min_stay_days,
                    "max_stay_days": req.max_stay_days,
                }
                ranked = self.smart_router._rank_promising_months_18m(
                    orig, dest_item, destinations, eff_cfg, sr_cfg
                )
                if req.fetch_live:
                    ranked.sort(key=lambda w: (-float(w["potential_gap"]), float(w["direct_min"] or 999999.0)))
                    picked = ranked[: max(4, min(10, req.max_live_combinations // max(1, len(tasks_list))))]
                else:
                    picked = ranked
                return [(w["dep_date"], w["ret_date"], w["baseline_flight"]) for w in picked]

            # Janela definida pelo formulário (pode cobrir 1 mês ou vários meses!)
            direct_db = self._query_db_matches([orig], [dst], req, limit=40)
            direct_enriched = self._enrich_and_score_list(direct_db, req, fx_rates)
            if (not direct_enriched or req.fetch_live) and self._is_active(search_id, ev):
                dep_dt = parse_date(req.dep_start)
                ret_s = (
                    None
                    if req.trip_type == "one-way"
                    else (
                        req.exact_return_date
                        if (req.exact_return_date and req.exact_return_date >= req.dep_start)
                        else format_iso_date(dep_dt + timedelta(days=mid_stay))
                    )
                )
                live_dir = self._search_target_live(orig, dst, req.dep_start, ret_s, req, cancel_ev=ev)
                if live_dir:
                    direct_enriched = self._enrich_and_score_list(
                        direct_db + [self._offer_to_dict(o) for o in live_dir], req, fx_rates
                    )

            baseline_offers_all.extend(direct_enriched[:6])
            if direct_enriched:
                # Agrupa pelo melhor voo direto de cada mês coberto pela janela (até 6 meses)
                by_ym: dict[str, dict[str, Any]] = {}
                for f in direct_enriched:
                    ym = (f.get("departure_date") or "")[:7]
                    if ym and (ym not in by_ym or float(f["price"]) < float(by_ym[ym]["price"])):
                        by_ym[ym] = f
                out_w = []
                for ym in sorted(by_ym.keys())[:6]:
                    bf = by_ym[ym]
                    # baseline em BRL para o motor interno comparar na mesma moeda
                    bf_brl = dict(bf)
                    if bf_brl.get("price_brl"):
                        bf_brl["price"] = float(bf_brl["price_brl"])
                        bf_brl["currency"] = "BRL"
                    out_w.append((bf["departure_date"], bf.get("return_date"), bf_brl))
                return out_w

            dep_dt = parse_date(req.dep_start)
            ret_s = (
                None
                if req.trip_type == "one-way"
                else (
                    req.exact_return_date
                    if (req.exact_return_date and req.exact_return_date >= req.dep_start)
                    else format_iso_date(dep_dt + timedelta(days=mid_stay))
                )
            )
            return [(req.dep_start, ret_s, None)]

        total_pairs = len(tasks_list)
        live_budget = [max(10, req.max_live_combinations * sr_cfg["max_jumps"])] if req.fetch_live else [0]

        for p_idx, (orig, final_dst) in enumerate(tasks_list, start=1):
            if not self._is_active(search_id, ev):
                break

            windows = _build_windows_for_pair(orig, final_dst)
            for w_idx, (dep_s, ret_s, base_f) in enumerate(windows, start=1):
                if not self._is_active(search_id, ev):
                    break
                with self._lock:
                    if search_id == self._search_seq:
                        frac = ((p_idx - 1) + (w_idx / max(1, len(windows)))) / max(1, total_pairs)
                        self.state["completed"] = p_idx
                        self.state["total"] = total_pairs
                        self.state["progress"] = min(0.95, frac)
                        self.state["status_text"] = (
                            f"Estratégias {orig} ➔ {final_dst} ({dep_s[:7]}) · até {sr_cfg['max_jumps']} salto(s)..."
                        )

                if base_f and base_f.get("price"):
                    baseline_offers_all.append(base_f)

                found = self.smart_router.discover_strategies_for_window(
                    origin=orig,
                    destination=final_dst,
                    dep_date=dep_s,
                    ret_date=ret_s,
                    trip_type=req.trip_type,
                    search_cfg=eff_cfg,
                    sr_cfg=sr_cfg,
                    configured_dests=destinations,
                    baseline_flight=base_f,
                    leg_cache=leg_cache,
                    live_budget=live_budget,
                    fetch_live=req.fetch_live,
                    currency=curr,
                    fx_rate=fx,
                    cancel_ev=ev,
                )
                combos.extend(found[:4])

        # Persiste estratégias encontradas (quando em BRL) para reaproveitamento no painel de Estratégias
        if combos and curr == "BRL":
            try:
                self.history_engine.save_smart_strategies(combos)
            except Exception as exc:
                logger.debug(f"[AdvancedSearch] Aviso ao salvar combos estratégicos: {exc}")

        combos.sort(
            key=lambda c: (
                0 if c.get("is_cheaper_than_direct") else 1,
                -float(c.get("net_savings") or 0.0),
                float(c.get("combo_total_price") or 999999.0),
                int(c.get("jumps") or 1),
            )
        )
        return combos[:80], baseline_offers_all

    def _run_open_jaw_mode(
        self,
        origins: list[str],
        arrive_cities: list[str],
        return_cities: list[str],
        req: AdvancedSearchRequest,
        fx_rates: dict[str, float],
        search_id: int = 0,
        cancel_ev: threading.Event | None = None,
    ) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        """Executa busca Open-Jaw Multi-Cidades (Chegar por A e Voltar por B)."""
        ev = cancel_ev or self._cancel_event
        eff_cfg = self._effective_search_cfg(req)
        dep_str = req.dep_start
        mid_stay = (req.min_stay_days + req.max_stay_days) // 2
        ret_str = req.exact_return_date if (req.exact_return_date and req.exact_return_date >= dep_str) else format_iso_date(parse_date(dep_str) + timedelta(days=mid_stay))

        pairs = [
            (orig, city_in, city_out)
            for orig in origins[:2]
            for city_in in arrive_cities[:4]
            for city_out in return_cities[:4]
            if orig != city_in and orig != city_out and city_in != city_out
        ][:12]
        total_steps = max(1, len(pairs))

        combos: list[dict[str, Any]] = []
        collected_legs: list[dict[str, Any]] = []

        # Cache de trechos só-ida para não repetir consultas idênticas
        out_cache: dict[tuple[str, str], list[dict[str, Any]]] = {}
        in_cache: dict[tuple[str, str], list[dict[str, Any]]] = {}

        for idx, (orig, city_in, city_out) in enumerate(pairs, start=1):
            if not self._is_active(search_id, ev):
                break

            with self._lock:
                if search_id == self._search_seq:
                    self.state["completed"] = idx
                    self.state["total"] = total_steps
                    self.state["progress"] = min(0.95, idx / total_steps)
                    self.state["status_text"] = f"Open-Jaw: {orig} ➔ {city_in} / volta {city_out} ➔ {orig}..."

            k_out = (orig, city_in)
            if k_out not in out_cache:
                pool = self._query_db_matches(
                    [orig], [city_in], req, trip_type_override="one-way",
                    dep_start_override=dep_str, dep_end_override=dep_str,
                    ignore_weekdays=True, ignore_stay=True, limit=10,
                )
                if (req.fetch_live or not pool) and self._is_active(search_id, ev):
                    live_out = self._search_target_live(orig, city_in, dep_str, None, req, cancel_ev=ev)
                    pool = pool + [self._offer_to_dict(o) for o in live_out]
                out_cache[k_out] = self._enrich_and_score_list(pool, req, fx_rates)

            k_in = (city_out, orig)
            if k_in not in in_cache:
                pool_in = self._query_db_matches(
                    [city_out], [orig], req, trip_type_override="one-way",
                    dep_start_override=ret_str, dep_end_override=ret_str,
                    ignore_weekdays=True, ignore_stay=True, limit=10,
                )
                if (req.fetch_live or not pool_in) and self._is_active(search_id, ev):
                    live_in = self._search_target_live(city_out, orig, ret_str, None, req, cancel_ev=ev)
                    pool_in = pool_in + [self._offer_to_dict(o) for o in live_in]
                in_cache[k_in] = self._enrich_and_score_list(pool_in, req, fx_rates)

            out_list = out_cache[k_out]
            in_list = in_cache[k_in]
            if not out_list or not in_list:
                continue

            best_out = min(out_list, key=lambda x: float(x["price"]))
            best_in = min(in_list, key=lambda x: float(x["price"]))
            collected_legs.extend([best_out, best_in])

            total_price = round(float(best_out["price"]) + float(best_in["price"]), 2)
            # Referência: menor ida-e-volta tradicional para city_in
            rt_ref = self.history_engine.get_route_stats(orig, city_in, adults=req.adults, children=req.children)
            rt_min = rt_ref.get("min_price")
            fx = float(fx_rates.get(eff_cfg["currency"], 1.0))
            rt_scaled = round(float(rt_min) / fx, 2) if (rt_min and eff_cfg["currency"] != "BRL") else (round(float(rt_min), 2) if rt_min else None)
            savings = round(rt_scaled - total_price, 2) if rt_scaled else 0.0

            legs_tuple = [(orig, city_in, dep_str), (city_out, orig, ret_str)]
            g_multi = FlightUrlBuilder.google_multicity(
                legs_tuple,
                adults=eff_cfg["adults"],
                children=eff_cfg["children"],
                infants_on_lap=eff_cfg["infants_on_lap"],
                carry_on_bags=eff_cfg["carry_on_bags"],
                checked_bags=eff_cfg["checked_bags"],
                seat_type=eff_cfg["seat_type"],
                currency=eff_cfg["currency"],
                max_stops=eff_cfg.get("max_stops"),
            )
            k_multi = FlightUrlBuilder.kayak_multicity(
                legs_tuple,
                adults=eff_cfg["adults"],
                children=eff_cfg["children"],
                infants_on_lap=eff_cfg["infants_on_lap"],
                carry_on_bags=eff_cfg["carry_on_bags"],
                checked_bags=eff_cfg["checked_bags"],
                seat_type=eff_cfg["seat_type"],
                max_stops=eff_cfg.get("max_stops"),
            )

            g_ok = g_multi.startswith("https://") and "//2" not in g_multi
            k_ok = k_multi.startswith("https://") and "//" not in k_multi.split("://", 1)[1] and "-/" not in k_multi
            combos.append({
                "origin": orig,
                "city_in": city_in,
                "city_out": city_out,
                "departure_date": dep_str,
                "return_date": ret_str,
                "currency": eff_cfg["currency"],
                "total_price": total_price,
                "roundtrip_reference_price": rt_scaled,
                "savings_vs_roundtrip": savings,
                "outbound": best_out,
                "inbound": best_in,
                "google_multicity_link": g_multi,
                "kayak_multicity_link": k_multi,
                "links_validated": bool(g_ok and k_ok and best_out.get("data_validated") and best_in.get("data_validated")),
            })

        combos.sort(key=lambda c: float(c["total_price"]))
        return combos, collected_legs

    @staticmethod
    def _unique_flight_dicts(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
        seen: set[tuple[Any, ...]] = set()
        out: list[dict[str, Any]] = []
        for f in items:
            key = (
                f.get("origin"),
                f.get("destination"),
                f.get("departure_date"),
                f.get("return_date"),
                f.get("airlines"),
                round(float(f.get("price") or 0.0)),
                f.get("provider"),
            )
            if key not in seen:
                seen.add(key)
                out.append(f)
        return out

    def _run_worker(
        self,
        req: AdvancedSearchRequest,
        initial_db_rows: list[dict[str, Any]],
        fx_rates: dict[str, float],
        search_id: int,
        cancel_ev: threading.Event,
    ):
        """Worker assíncrono em background para buscar ao vivo e atualizar resultados progressivamente."""
        try:
            origins = req.origins
            destinations = req.destinations
            eff_cfg = self._effective_search_cfg(req)

            if req.mode == "hub_combo":
                combos, base_rows = self._run_hub_combo_mode(
                    origins, destinations, req, fx_rates, search_id=search_id, cancel_ev=cancel_ev
                )
                unique_base = self._unique_flight_dicts(base_rows)
                all_legs = [lg for c in combos for lg in (c.get("legs") or []) if isinstance(lg, dict)]
                unique_all = self._unique_flight_dicts([*unique_base, *all_legs])
                with self._lock:
                    if search_id == self._search_seq:
                        self.state["hub_combos"] = combos
                        self.state["results"] = unique_base
                        self.state["matrix"] = self._build_heatmap_matrix(unique_base)
                        self.state["validation"] = audit_payload_batch(unique_all[:80], eff_cfg)
                        self.state["summary"] = self._build_summary(unique_base, combos, [], req)
            elif req.mode == "open_jaw":
                ret_cities = self._clean_iata_list(req.open_jaw_return_origins, ["FCO", "CDG"])
                combos, leg_rows = self._run_open_jaw_mode(
                    origins, destinations, ret_cities, req, fx_rates, search_id=search_id, cancel_ev=cancel_ev
                )
                unique_legs = self._unique_flight_dicts(leg_rows)
                with self._lock:
                    if search_id == self._search_seq:
                        self.state["open_jaw_combos"] = combos
                        self.state["results"] = unique_legs
                        self.state["matrix"] = []
                        self.state["validation"] = audit_payload_batch(unique_legs, eff_cfg)
                        self.state["summary"] = self._build_summary(unique_legs, [], combos, req)
            else:
                # Modo "flexible" com busca ao vivo nas combinações priorizadas
                targets = self._build_live_targets(origins, destinations, req)
                total_t = max(1, len(targets))
                live_rows: list[dict[str, Any]] = []

                for idx, (orig, dst, d_str, r_str) in enumerate(targets, start=1):
                    if not self._is_active(search_id, cancel_ev):
                        break
                    with self._lock:
                        if search_id == self._search_seq:
                            self.state["completed"] = idx
                            self.state["total"] = total_t
                            self.state["progress"] = min(0.96, idx / total_t)
                            self.state["status_text"] = f"Buscando ao vivo {orig} ➔ {dst} ({d_str})..."

                    offers = self._search_target_live(orig, dst, d_str, r_str, req, cancel_ev=cancel_ev)
                    for o in offers:
                        live_rows.append(self._offer_to_dict(o))

                    # Atualiza resultados progressivamente a cada 2 consultas para feedback instantâneo
                    if (idx % 2 == 0 or idx == total_t) and search_id == self._search_seq:
                        combined_pool = initial_db_rows + live_rows
                        scored = self._enrich_and_score_list(combined_pool, req, fx_rates)
                        with self._lock:
                            if search_id == self._search_seq:
                                self.state["results"] = scored[:120]
                                self.state["matrix"] = self._build_heatmap_matrix(scored)
                                self.state["validation"] = audit_payload_batch(scored[:60], eff_cfg)
                                self.state["summary"] = self._build_summary(scored, [], [], req)

        except Exception as exc:
            logger.error(f"[AdvancedSearch] Erro no worker: {exc}", exc_info=True)
            with self._lock:
                if search_id == self._search_seq:
                    self.state["error"] = str(exc)
        finally:
            was_cancelled = cancel_ev.is_set()
            with self._lock:
                if search_id == self._search_seq:
                    self.state["is_running"] = False
                    self.state["progress"] = 1.0 if not was_cancelled else self.state.get("progress", 0.0)
                    self.state["status_text"] = "Busca interrompida pelo usuário." if was_cancelled else "Busca avançada concluída!"
                    self.state["last_run"] = datetime.now().strftime("%d/%m/%Y %H:%M:%S") + (" (Interrompida)" if was_cancelled else "")

    def start_search(self, raw_req: AdvancedSearchRequest) -> dict[str, Any]:
        """
        Inicia uma busca avançada:
        - Normaliza parâmetros e calcula câmbio.
        - No modo flexible sem fetch_live (em qualquer moeda), resolve sincronamente em <100ms.
        - Quando precisa de rede (fetch_live=True, hub_combo ou open_jaw), entrega seed imediato + inicia worker isolado por search_id.
        """
        cancel_ev = threading.Event()
        with self._lock:
            self._cancel_event.set()
            self._cancel_event = cancel_ev
            self._search_seq += 1
            search_id = self._search_seq

        req = raw_req.model_copy()
        req.mode = (req.mode or "flexible").strip().lower()
        if req.mode not in ("flexible", "hub_combo", "open_jaw"):
            req.mode = "flexible"

        req.origins = self._clean_iata_list(req.origins, ["GRU", "VCP"])
        req.destinations = self._clean_iata_list(req.destinations, ["LIS", "MAD", "FCO"])
        req.open_jaw_return_origins = self._clean_iata_list(req.open_jaw_return_origins, ["FCO", "CDG"])
        req.quote_currency = (req.quote_currency or "BRL").strip().upper()
        if req.quote_currency not in ("BRL", "USD", "EUR"):
            req.quote_currency = "BRL"

        if req.dep_end < req.dep_start:
            req.dep_end = req.dep_start
        if req.max_stay_days < req.min_stay_days:
            req.max_stay_days = req.min_stay_days

        fx_rates = self._get_fx_rates()
        eff_cfg = self._effective_search_cfg(req)

        # Seed instantâneo do histórico local (já convertido e deduplicado para BRL/USD/EUR)
        db_rows = self._query_db_matches(req.origins, req.destinations, req, limit=200)
        scored_seed = self._enrich_and_score_list(db_rows, req, fx_rates) if db_rows else []
        matrix_seed = self._build_heatmap_matrix(scored_seed) if scored_seed else []
        validation_seed = audit_payload_batch(scored_seed[:60], eff_cfg)
        summary_seed = self._build_summary(scored_seed, [], [], req)

        needs_background = (
            req.mode in ("hub_combo", "open_jaw")
            or req.fetch_live
        )

        with self._lock:
            if search_id != self._search_seq:
                return dict(self.state)
            self.state = {
                "is_running": needs_background,
                "mode": req.mode,
                "quote_currency": req.quote_currency,
                "fx_rates": fx_rates,
                "progress": 0.05 if needs_background else 1.0,
                "completed": 0,
                "total": 1 if needs_background else len(scored_seed),
                "status_text": (
                    "Iniciando garimpo avançado em tempo real..."
                    if needs_background
                    else f"Consulta instantânea concluída ({len(scored_seed)} voos validados)."
                ),
                "error": None,
                "results": scored_seed[:120],
                "matrix": matrix_seed,
                "hub_combos": [],
                "open_jaw_combos": [],
                "summary": summary_seed,
                "validation": validation_seed,
                "last_run": None if needs_background else datetime.now().strftime("%d/%m/%Y %H:%M:%S"),
            }
            snapshot = dict(self.state)

        if needs_background:
            threading.Thread(
                target=self._run_worker,
                args=(req, db_rows, fx_rates, search_id, cancel_ev),
                daemon=True,
            ).start()

        return snapshot
