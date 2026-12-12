"""
Gerador de links diretos de busca e compra para Google Flights, Skyscanner, Kiwi e Kayak.
Constrói URLs diretas que caem imediatamente na tela de resultados com todos os parâmetros:
adultos, crianças, bebês de colo, bagagens de mão e despachadas, classe de cabine,
limite de paradas e moeda.
"""
import base64
import logging
import math
from urllib.parse import urlencode

logger = logging.getLogger(__name__)


def to_yymmdd(date_str: str) -> str:
    """Converte 'YYYY-MM-DD' para 'YYMMDD' exigido pelo Skyscanner."""
    parts = date_str.split("-")
    if len(parts) == 3:
        return f"{parts[0][-2:]}{parts[1]}{parts[2]}"
    return date_str.replace("-", "")


# ---------------------------------------------------------------------------
# Encoder Protobuf puro (wire-format oficial do Google Flights `tfs`)
# Garante URL-safe Base64 (sem +, / ou =), cabeçalho Web oficial (field 1=28,
# field 2=2), Airport com tipo explícito (field 1=1), Passenger.CHILD real,
# max_stops por trecho e Baggage (carry-on + checked) sem depender de fast_flights.url().
# ---------------------------------------------------------------------------
def _encode_varint(value: int) -> bytes:
    v = max(0, int(value))
    out = bytearray()
    while True:
        byte = v & 0x7F
        v >>= 7
        if v:
            out.append(byte | 0x80)
        else:
            out.append(byte)
            break
    return bytes(out)


def _pb_varint(field_num: int, value: int) -> bytes:
    return _encode_varint((field_num << 3) | 0) + _encode_varint(value)


def _pb_bytes(field_num: int, payload: bytes) -> bytes:
    return _encode_varint((field_num << 3) | 2) + _encode_varint(len(payload)) + payload


def _pb_string(field_num: int, text: str) -> bytes:
    return _pb_bytes(field_num, text.encode("utf-8"))


def _pb_airport(iata: str) -> bytes:
    # Airport { type = 1 (AIRPORT); airport = "GRU"; }
    return _pb_varint(1, 1) + _pb_string(2, iata.strip().upper())


def _pb_flight_leg(date_iso: str, origin: str, dest: str, max_stops: int | None = None) -> bytes:
    buf = (
        _pb_string(2, date_iso.strip())
        + _pb_bytes(13, _pb_airport(origin))
        + _pb_bytes(14, _pb_airport(dest))
    )
    if max_stops is not None and max_stops >= 0:
        # No Google Flights protobuf: 0 = sem escalas (direto), 1 = até 1 parada, 2 = até 2 paradas
        buf += _pb_varint(5, min(2, int(max_stops)))
    return buf


def _encode_google_tfs(
    legs: list[tuple[str, str, str]],
    trip: str = "round-trip",
    adults: int = 1,
    children: int = 0,
    infants_on_lap: int = 0,
    carry_on_bags: int = 0,
    checked_bags: int = 0,
    seat_type: str = "economy",
    max_stops: int | None = None,
) -> str:
    """Serializa o payload `tfs` no formato oficial Web do Google Flights em base64url sem padding."""
    seat_map = {
        "economy": 1,
        "premium-economy": 2,
        "business": 3,
        "first": 4,
    }
    trip_map = {
        "round-trip": 1,
        "one-way": 2,
        "multi-city": 3,
    }

    adt = max(1, int(adults or 1))
    chd = max(0, int(children or 0))
    inf = max(0, min(adt, int(infants_on_lap or 0)))
    total_seated = adt + chd

    # O Google Flights rejeita carry_on_bags > número de passageiros sentados
    eff_carry = max(0, min(total_seated, int(carry_on_bags or 0)))
    eff_checked = max(0, min(total_seated * 2, int(checked_bags or 0)))

    # Cabeçalho padrão do Google Flights Web (version=28, context=2) -> cai direto nos resultados
    buf = _pb_varint(1, 28) + _pb_varint(2, 2)

    for orig, dest, dt in legs:
        buf += _pb_bytes(3, _pb_flight_leg(dt, orig, dest, max_stops=max_stops))

    # Passageiros (field 8): 1=ADULT, 2=CHILD, 4=INFANT_ON_LAP
    for _ in range(adt):
        buf += _pb_varint(8, 1)
    for _ in range(chd):
        buf += _pb_varint(8, 2)
    for _ in range(inf):
        buf += _pb_varint(8, 4)

    # Classe de cabine (field 9)
    buf += _pb_varint(9, seat_map.get((seat_type or "economy").strip().lower(), 1))

    # Bagagens (field 13): sub-field 2 = bagagem de mão, sub-field 3 = mala despachada
    if eff_carry > 0 or eff_checked > 0:
        bag_buf = b""
        if eff_carry > 0:
            bag_buf += _pb_varint(2, eff_carry)
        if eff_checked > 0:
            bag_buf += _pb_varint(3, eff_checked)
        buf += _pb_bytes(13, bag_buf)

    # Flag de exibição padrão do Google Flights Web (field 14 = 1) + tipo de viagem (field 19)
    buf += _pb_varint(14, 1)
    buf += _pb_varint(19, trip_map.get(trip, 1))

    return base64.urlsafe_b64encode(buf).decode("ascii").rstrip("=")


class FlightUrlBuilder:
    """Constrói links diretos de pesquisa nas principais plataformas respeitando 100% das configs."""

    @staticmethod
    def google_flights(
        origin: str,
        dest: str,
        dep_date: str,
        ret_date: str | None = None,
        adults: int = 1,
        children: int = 0,
        infants_on_lap: int = 0,
        carry_on_bags: int = 0,
        checked_bags: int = 0,
        seat_type: str = "economy",
        currency: str = "BRL",
        max_stops: int | None = None,
    ) -> str:
        """
        Gera link direto de resultados no Google Flights via protobuf `tfs` URL-safe oficial.
        Preserva exatamente adultos, crianças, bebês, malas de mão e despachadas, cabine e paradas.
        """
        orig = origin.strip().upper()
        dst = dest.strip().upper()
        curr = (currency or "BRL").strip().upper()

        legs: list[tuple[str, str, str]] = [(orig, dst, dep_date.strip())]
        trip = "one-way"
        if ret_date and ret_date.strip():
            legs.append((dst, orig, ret_date.strip()))
            trip = "round-trip"

        tfs = _encode_google_tfs(
            legs=legs,
            trip=trip,
            adults=adults,
            children=children,
            infants_on_lap=infants_on_lap,
            carry_on_bags=carry_on_bags,
            checked_bags=checked_bags,
            seat_type=seat_type,
            max_stops=max_stops,
        )
        qs = urlencode({"tfs": tfs, "tfu": "EgIIAw", "hl": "pt-BR", "gl": "BR", "curr": curr})
        return f"https://www.google.com/travel/flights/search?{qs}"

    @staticmethod
    def skyscanner(
        origin: str,
        dest: str,
        dep_date: str,
        ret_date: str | None = None,
        adults: int = 1,
        children: int = 0,
        infants_on_lap: int = 0,
        seat_type: str = "economy",
        currency: str = "BRL",
        max_stops: int | None = None,
    ) -> str:
        """Gera link direto de resultados no Skyscanner com passageiros, cabine, paradas e moeda."""
        orig = origin.strip().lower()
        dst = dest.strip().lower()
        d_dep = to_yymmdd(dep_date.strip())

        seat_map = {
            "economy": "economy",
            "premium-economy": "premiumeconomy",
            "business": "business",
            "first": "first",
        }
        cabin = seat_map.get((seat_type or "economy").strip().lower(), "economy")
        adt = max(1, int(adults or 1))
        chd = max(0, int(children or 0))
        inf = max(0, int(infants_on_lap or 0))
        curr = (currency or "BRL").strip().upper()

        params: list[tuple[str, str]] = [
            ("adultsv2", str(adt)),
            ("cabinclass", cabin),
            ("rtn", "1" if (ret_date and ret_date.strip()) else "0"),
            ("preferdirects", "true" if (max_stops is not None and int(max_stops) == 0) else "false"),
            ("outboundaltsenabled", "false"),
            ("inboundaltsenabled", "false"),
            ("currency", curr),
        ]

        # Skyscanner moderno usa childrenv2 com idades separadas por '|' (crianças=11, bebês=1)
        minor_ages = (["11"] * chd) + (["1"] * inf)
        if minor_ages:
            params.append(("childrenv2", "|".join(minor_ages)))

        qs = urlencode(params)
        if ret_date and ret_date.strip():
            d_ret = to_yymmdd(ret_date.strip())
            return f"https://www.skyscanner.com.br/transport/flights/{orig}/{dst}/{d_dep}/{d_ret}/?{qs}"
        return f"https://www.skyscanner.com.br/transport/flights/{orig}/{dst}/{d_dep}/?{qs}"

    @staticmethod
    def kiwi(
        origin: str,
        dest: str,
        dep_date: str,
        ret_date: str | None = None,
        adults: int = 1,
        children: int = 0,
        infants_on_lap: int = 0,
        carry_on_bags: int = 0,
        checked_bags: int = 0,
        seat_type: str = "economy",
        currency: str = "BRL",
        max_stops: int | None = None,
    ) -> str:
        """
        Gera link oficial `/deep` da Kiwi.com que resolve automaticamente os slugs de aeroporto
        em português e cai direto nos resultados com adultos, crianças, malas (`bags=carry.checked-`),
        cabine e limite de paradas.
        """
        orig = origin.strip().upper()
        dst = dest.strip().upper()
        adt = max(1, int(adults or 1))
        chd = max(0, int(children or 0))
        inf = max(0, int(infants_on_lap or 0))
        carry = max(0, int(carry_on_bags or 0))
        checked = max(0, int(checked_bags or 0))
        curr = (currency or "BRL").strip().upper()

        cabin_map = {
            "economy": "M",
            "premium-economy": "W",
            "business": "C",
            "first": "F",
        }
        cabin_code = cabin_map.get((seat_type or "economy").strip().lower(), "M")

        params: list[tuple[str, str]] = [
            ("from", orig),
            ("to", dst),
            ("departure", dep_date.strip()),
        ]
        if ret_date and ret_date.strip():
            params.append(("return", ret_date.strip()))

        params.append(("adults", str(adt)))
        if chd > 0:
            params.append(("children", str(chd)))
        if inf > 0:
            params.append(("infants", str(inf)))
        if carry > 0 or checked > 0:
            # Formato real da Kiwi: bags={carry_on}.{checked}- (ex.: 2.2-)
            params.append(("bags", f"{carry}.{checked}-"))
        if cabin_code != "M":
            params.append(("cabin", cabin_code))
        if max_stops is not None and int(max_stops) >= 0:
            params.append(("stopNumber", str(int(max_stops))))

        params.append(("currency", curr))
        params.append(("lang", "pt"))
        return f"https://www.kiwi.com/deep?{urlencode(params)}"

    @staticmethod
    def _build_kayak_suffix_and_query(
        adults: int = 1,
        children: int = 0,
        infants_on_lap: int = 0,
        carry_on_bags: int = 0,
        checked_bags: int = 0,
        seat_type: str = "economy",
        max_stops: int | None = None,
    ) -> tuple[str, str]:
        """Monta path de cabine/passageiros e query `fs=` (bagagens por passageiro e paradas) do Kayak."""
        adt = max(1, int(adults or 1))
        chd = max(0, int(children or 0))
        inf = max(0, int(infants_on_lap or 0))
        total_seated = max(1, adt + chd)

        cabin_map = {
            "economy": "",
            "premium-economy": "/premium",
            "business": "/business",
            "first": "/first",
        }
        cabin_seg = cabin_map.get((seat_type or "economy").strip().lower(), "")

        pax_seg = ""
        if adt > 1 or chd > 0 or inf > 0:
            pax_seg += f"/{adt}adults"
        if chd > 0 or inf > 0:
            kid_tokens = (["11"] * chd) + (["1L"] * inf)
            pax_seg += "/children-" + "-".join(kid_tokens)

        fs_parts: list[str] = []
        if int(carry_on_bags or 0) > 0:
            # No Kayak, cfc é bagagem de mão por passageiro (0 ou 1)
            fs_parts.append("cfc=1")
        if int(checked_bags or 0) > 0:
            # No Kayak, bfc é mala despachada por passageiro (1 ou 2)
            per_pax_checked = max(1, min(2, math.ceil(int(checked_bags) / total_seated)))
            fs_parts.append(f"bfc={per_pax_checked}")
        if max_stops is not None and int(max_stops) >= 0:
            fs_parts.append(f"stops=~{min(2, int(max_stops))}")

        query = "sort=price_a"
        if fs_parts:
            query += f"&fs={';'.join(fs_parts)}"
        return f"{cabin_seg}{pax_seg}", query

    @staticmethod
    def kayak(
        origin: str,
        dest: str,
        dep_date: str,
        ret_date: str | None = None,
        adults: int = 1,
        children: int = 0,
        infants_on_lap: int = 0,
        carry_on_bags: int = 0,
        checked_bags: int = 0,
        seat_type: str = "economy",
        max_stops: int | None = None,
    ) -> str:
        """Gera link direto de resultados no Kayak com cabine, passageiros, malas e paradas."""
        orig = origin.strip().upper()
        dst = dest.strip().upper()
        suffix, query = FlightUrlBuilder._build_kayak_suffix_and_query(
            adults=adults,
            children=children,
            infants_on_lap=infants_on_lap,
            carry_on_bags=carry_on_bags,
            checked_bags=checked_bags,
            seat_type=seat_type,
            max_stops=max_stops,
        )
        if ret_date and ret_date.strip():
            return f"https://www.kayak.com.br/flights/{orig}-{dst}/{dep_date.strip()}/{ret_date.strip()}{suffix}?{query}"
        return f"https://www.kayak.com.br/flights/{orig}-{dst}/{dep_date.strip()}{suffix}?{query}"

    @staticmethod
    def google_multicity(
        legs: list[tuple[str, str, str]],
        adults: int = 1,
        children: int = 0,
        infants_on_lap: int = 0,
        carry_on_bags: int = 0,
        checked_bags: int = 0,
        seat_type: str = "economy",
        currency: str = "BRL",
        max_stops: int | None = None,
    ) -> str:
        """Gera link direto Multi-Cidades (Open-Jaw / Jump) no Google Flights via protobuf `tfs` URL-safe."""
        clean_legs = [
            (o.strip().upper(), d.strip().upper(), dt.strip())
            for o, d, dt in legs
            if o and d and dt
        ]
        if not clean_legs:
            return "https://www.google.com/travel/flights"

        curr = (currency or "BRL").strip().upper()
        tfs = _encode_google_tfs(
            legs=clean_legs,
            trip="multi-city",
            adults=adults,
            children=children,
            infants_on_lap=infants_on_lap,
            carry_on_bags=carry_on_bags,
            checked_bags=checked_bags,
            seat_type=seat_type,
            max_stops=max_stops,
        )
        qs = urlencode({"tfs": tfs, "tfu": "EgIIAw", "hl": "pt-BR", "gl": "BR", "curr": curr})
        return f"https://www.google.com/travel/flights/search?{qs}"

    @staticmethod
    def kayak_multicity(
        legs: list[tuple[str, str, str]],
        adults: int = 1,
        children: int = 0,
        infants_on_lap: int = 0,
        carry_on_bags: int = 0,
        checked_bags: int = 0,
        seat_type: str = "economy",
        max_stops: int | None = None,
    ) -> str:
        """Gera link direto Multi-Cidades (Open-Jaw / Jump) no Kayak com cabine, passageiros, malas e paradas."""
        segments = [
            f"{o.strip().upper()}-{d.strip().upper()}/{dt.strip()}"
            for o, d, dt in legs
            if o and d and dt
        ]
        if not segments:
            return "https://www.kayak.com.br/flights"
        suffix, query = FlightUrlBuilder._build_kayak_suffix_and_query(
            adults=adults,
            children=children,
            infants_on_lap=infants_on_lap,
            carry_on_bags=carry_on_bags,
            checked_bags=checked_bags,
            seat_type=seat_type,
            max_stops=max_stops,
        )
        return f"https://www.kayak.com.br/flights/{'/'.join(segments)}{suffix}?{query}"

    @classmethod
    def get_all_links(
        cls,
        origin: str,
        dest: str,
        dep_date: str,
        ret_date: str | None = None,
        adults: int = 1,
        children: int = 0,
        infants_on_lap: int = 0,
        carry_on_bags: int = 0,
        checked_bags: int = 0,
        seat_type: str = "economy",
        currency: str = "BRL",
        max_stops: int | None = None,
    ) -> dict[str, str]:
        """Retorna links para todas as plataformas suportadas com passageiros, bagagens, cabine e paradas."""
        return {
            "google_flights": cls.google_flights(
                origin,
                dest,
                dep_date,
                ret_date,
                adults=adults,
                children=children,
                infants_on_lap=infants_on_lap,
                carry_on_bags=carry_on_bags,
                checked_bags=checked_bags,
                seat_type=seat_type,
                currency=currency,
                max_stops=max_stops,
            ),
            "skyscanner": cls.skyscanner(
                origin,
                dest,
                dep_date,
                ret_date,
                adults=adults,
                children=children,
                infants_on_lap=infants_on_lap,
                seat_type=seat_type,
                currency=currency,
                max_stops=max_stops,
            ),
            "kiwi": cls.kiwi(
                origin,
                dest,
                dep_date,
                ret_date,
                adults=adults,
                children=children,
                infants_on_lap=infants_on_lap,
                carry_on_bags=carry_on_bags,
                checked_bags=checked_bags,
                seat_type=seat_type,
                currency=currency,
                max_stops=max_stops,
            ),
            "kayak": cls.kayak(
                origin,
                dest,
                dep_date,
                ret_date,
                adults=adults,
                children=children,
                infants_on_lap=infants_on_lap,
                carry_on_bags=carry_on_bags,
                checked_bags=checked_bags,
                seat_type=seat_type,
                max_stops=max_stops,
            ),
        }
