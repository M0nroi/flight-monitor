"""
Provedor de voos do Google Flights com suporte a múltiplos baldes (Cheapest e Best Flights).
Utiliza a biblioteca fast-flights e extração otimizada de payload para consultar tanto
as melhores ofertas quanto os voos mais baratos em 'Outros voos mais baratos' (payload[2][0] e payload[3][0]).
Suporta passageiros múltiplos (adultos, crianças, bebês), bagagens (mão e despachada),
classes de assento e retentativas automáticas.
"""
import json
import logging
import random
import time
from typing import Any
from fast_flights import FlightQuery, FlightsNotFound, Passengers, create_query, fetch_flights_html, get_flights
from selectolax.lexbor import LexborHTMLParser
from .base import BaseFlightProvider, FlightOffer
from .url_builder import FlightUrlBuilder

logger = logging.getLogger(__name__)


def _format_time(time_tuple: tuple[int, int] | None) -> str:
    if not time_tuple or len(time_tuple) < 2:
        return "--:--"
    return f"{time_tuple[0]:02d}:{time_tuple[1]:02d}"


def _parse_time(value: list[int | None] | None) -> tuple[int, int]:
    """Expande par de horário que omite zeros no JS."""
    padded = [*(value or []), None, None]
    return (padded[0] or 0, padded[1] or 0)


def _extract_offers_from_html(
    html: str,
    origin: str,
    destination: str,
    departure_date: str,
    return_date: str | None,
    adults: int,
    children: int,
    infants_on_lap: int,
    carry_on_bags: int,
    checked_bags: int,
    currency: str,
    seat_type: str,
    deep_link: str,
) -> list[FlightOffer]:
    """
    Extrai voos de múltiplos baldes do Google Flights (incluindo 'Melhores voos'
    e 'Outros voos mais baratos' / Cheapest em payload[2][0] e payload[3][0]).
    """
    parser = LexborHTMLParser(html)
    script = parser.css_first(r"script.ds\:1")
    if script is None or not script.text():
        for s in parser.css("script"):
            t = s.text() or ""
            if "data:" in t and ("errorHasStatus" in t or "sb.f" in t or "sb.r" in t):
                script = s
                break

    if script is None or not script.text():
        return []

    text = script.text()
    if "data:" not in text:
        return []

    try:
        data = text.split("data:", 1)[1].rsplit(",", 1)[0]
        if "errorHasStatus: true" in data:
            return []
        payload = json.loads(data)
    except Exception as exc:
        logger.debug(f"[GoogleFlights] Erro ao carregar JSON do script: {exc}")
        return []

    if not isinstance(payload, list):
        return []

    candidate_buckets: list[list[Any]] = []

    # Índices primários onde o Google Flights armazena Melhores Voos e Outros Mais Baratos
    for idx in (2, 3):
        if len(payload) > idx and isinstance(payload[idx], list) and payload[idx] and isinstance(payload[idx][0], list):
            candidate_buckets.append(payload[idx][0])

    # Varre outros baldes para garantir captura de 100% dos voos
    for idx, item in enumerate(payload):
        if idx in (2, 3):
            continue
        if isinstance(item, list) and item and isinstance(item[0], list):
            first = item[0]
            if isinstance(first, list) and first and isinstance(first[0], list):
                elem = first[0]
                if len(elem) >= 2 and isinstance(elem[0], list) and isinstance(elem[1], list):
                    candidate_buckets.append(item[0])

    offers: list[FlightOffer] = []
    seen_signatures = set()

    for bucket in candidate_buckets:
        for k in bucket:
            try:
                if not (isinstance(k, list) and len(k) >= 2 and isinstance(k[0], list) and isinstance(k[1], list)):
                    continue
                if not (len(k[1]) > 0 and isinstance(k[1][0], list) and len(k[1][0]) > 1):
                    continue

                price_raw = k[1][0][1]
                if price_raw is None or not isinstance(price_raw, (int, float)) or price_raw <= 0:
                    continue
                price = float(price_raw)

                flight_data = k[0]
                airlines = list(flight_data[1]) if len(flight_data) > 1 and isinstance(flight_data[1], list) else []
                segments = flight_data[2] if len(flight_data) > 2 and isinstance(flight_data[2], list) else []

                stops = max(0, len(segments) - 1)
                total_duration = sum(
                    s[11] for s in segments
                    if isinstance(s, list) and len(s) > 11 and isinstance(s[11], (int, float))
                )

                dep_time = "--:--"
                arr_time = "--:--"
                connecting_airports = []
                plane_types = []

                if segments:
                    first_seg = segments[0]
                    last_seg = segments[-1]
                    if isinstance(first_seg, list) and len(first_seg) > 8:
                        dep_t = _parse_time(first_seg[8])
                        dep_time = f"{dep_t[0]:02d}:{dep_t[1]:02d}"
                    if isinstance(last_seg, list) and len(last_seg) > 10:
                        arr_t = _parse_time(last_seg[10])
                        arr_time = f"{arr_t[0]:02d}:{arr_t[1]:02d}"

                    if len(segments) > 1:
                        connecting_airports = [
                            s[6] for s in segments[:-1]
                            if isinstance(s, list) and len(s) > 6 and isinstance(s[6], str)
                        ]

                    plane_types = [
                        s[17] for s in segments
                        if isinstance(s, list) and len(s) > 17 and s[17]
                    ]

                # Evita duplicatas entre baldes mantendo identificação unívoca do itinerário
                sig = (departure_date, return_date, dep_time, arr_time, tuple(sorted(airlines)), price, stops)
                if sig in seen_signatures:
                    continue
                seen_signatures.add(sig)

                offer = FlightOffer(
                    provider="Google Flights",
                    origin=origin.upper(),
                    destination=destination.upper(),
                    departure_date=departure_date,
                    return_date=return_date,
                    price=price,
                    currency=currency,
                    airlines=airlines,
                    stops=stops,
                    duration_minutes=int(total_duration),
                    departure_time=dep_time,
                    arrival_time=arr_time,
                    deep_link=deep_link,
                    adults=adults,
                    children=children,
                    infants_on_lap=infants_on_lap,
                    carry_on_bags=carry_on_bags,
                    checked_bags=checked_bags,
                    seat_type=seat_type,
                    details={
                        "connecting_airports": connecting_airports,
                        "plane_types": plane_types,
                    },
                )
                offers.append(offer)
            except Exception as e:
                logger.debug(f"[GoogleFlights] Erro ao analisar item: {e}")
                continue

    return offers


class GoogleFlightsProvider(BaseFlightProvider):
    """Provedor nativo para o Google Flights com suporte a todos os baldes de preços."""

    name = "Google Flights"

    def __init__(self, proxy: str | None = None, max_retries: int = 3):
        self.proxy = proxy
        self.max_retries = max_retries

    def _convert_fast_flights_results(
        self,
        results: Any,
        origin: str,
        destination: str,
        departure_date: str,
        return_date: str | None,
        currency: str,
        deep_link: str,
        adults: int,
        children: int,
        infants_on_lap: int,
        carry_on_bags: int,
        checked_bags: int,
        seat_type: str,
    ) -> list[FlightOffer]:
        offers: list[FlightOffer] = []
        for item in results:
            price = getattr(item, "price", None)
            if price is None:
                continue

            airlines = getattr(item, "airlines", [])
            segments = getattr(item, "flights", [])

            stops = max(0, len(segments) - 1)
            total_duration = sum(getattr(s, "duration", 0) for s in segments)

            dep_time = "--:--"
            arr_time = "--:--"
            connecting_airports = []

            if segments:
                first_seg = segments[0]
                last_seg = segments[-1]
                if hasattr(first_seg, "departure") and hasattr(first_seg.departure, "time"):
                    dep_time = _format_time(first_seg.departure.time)
                if hasattr(last_seg, "arrival") and hasattr(last_seg.arrival, "time"):
                    arr_time = _format_time(last_seg.arrival.time)

                if len(segments) > 1:
                    connecting_airports = [
                        s.to_airport.code for s in segments[:-1]
                        if hasattr(s, "to_airport") and hasattr(s.to_airport, "code")
                    ]

            offer = FlightOffer(
                provider=self.name,
                origin=origin.upper(),
                destination=destination.upper(),
                departure_date=departure_date,
                return_date=return_date,
                price=float(price),
                currency=currency,
                airlines=list(airlines),
                stops=stops,
                duration_minutes=total_duration,
                departure_time=dep_time,
                arrival_time=arr_time,
                deep_link=deep_link,
                adults=adults,
                children=children,
                infants_on_lap=infants_on_lap,
                carry_on_bags=carry_on_bags,
                checked_bags=checked_bags,
                seat_type=seat_type,
                details={
                    "connecting_airports": connecting_airports,
                    "plane_types": [getattr(s, "plane_type", "") for s in segments if getattr(s, "plane_type", None)],
                },
            )
            offers.append(offer)
        return offers

    def search(
        self,
        origin: str,
        destination: str,
        departure_date: str,
        return_date: str | None = None,
        adults: int = 1,
        children: int = 0,
        infants_on_lap: int = 0,
        carry_on_bags: int = 0,
        checked_bags: int = 0,
        currency: str = "BRL",
        seat_type: str = "economy",
        max_stops: int | None = None,
    ) -> list[FlightOffer]:
        """
        Executa a busca no Google Flights para ida ou ida e volta.
        Extrai de ambos os baldes (cheapest e best), garantindo o menor preço real.
        """
        is_round_trip = return_date is not None
        trip_type = "round-trip" if is_round_trip else "one-way"

        flights_req = [
            FlightQuery(
                date=departure_date,
                from_airport=origin.upper(),
                to_airport=destination.upper(),
                max_stops=max_stops,
            )
        ]

        if is_round_trip and return_date:
            flights_req.append(
                FlightQuery(
                    date=return_date,
                    from_airport=destination.upper(),
                    to_airport=origin.upper(),
                    max_stops=max_stops,
                )
            )

        # Para consulta de assentos no Google Flights: soma adultos e crianças
        # garantindo que o backend não descarte a consulta por causa da limitação de enum CHILD
        total_seats = max(1, adults + children)
        passengers = Passengers(
            adults=total_seats,
            infants_on_lap=infants_on_lap,
        )

        deep_link = FlightUrlBuilder.google_flights(
            origin=origin,
            dest=destination,
            dep_date=departure_date,
            ret_date=return_date,
            adults=adults,
            children=children,
            infants_on_lap=infants_on_lap,
            carry_on_bags=carry_on_bags,
            checked_bags=checked_bags,
            seat_type=seat_type,
            currency=currency,
        )
        offers: list[FlightOffer] = []

        for attempt in range(1, self.max_retries + 1):
            try:
                query = create_query(
                    flights=flights_req,
                    seat=seat_type,
                    trip=trip_type,
                    passengers=passengers,
                    currency=currency,
                    max_stops=max_stops,
                    carry_on_bags=carry_on_bags,
                    checked_bags=checked_bags,
                )
                try:
                    tfs_url = query.url()
                    if "hl=" in tfs_url:
                        tfs_url = tfs_url.replace("hl=", "hl=pt-BR")
                    else:
                        tfs_url += "&hl=pt-BR"
                    if "curr=" in tfs_url and f"curr={currency}" not in tfs_url:
                        tfs_url = tfs_url.replace("curr=", f"curr={currency}")
                    deep_link = tfs_url
                except Exception:
                    pass

                html = fetch_flights_html(query, proxy=self.proxy)
                offers = _extract_offers_from_html(
                    html=html,
                    origin=origin,
                    destination=destination,
                    departure_date=departure_date,
                    return_date=return_date,
                    adults=adults,
                    children=children,
                    infants_on_lap=infants_on_lap,
                    carry_on_bags=carry_on_bags,
                    checked_bags=checked_bags,
                    currency=currency,
                    seat_type=seat_type,
                    deep_link=deep_link,
                )
                del html
                if offers:
                    break

                # Fallback para o parser padrão se a extração customizada estiver vazia
                results = get_flights(query, proxy=self.proxy)
                if results is not None:
                    offers = self._convert_fast_flights_results(
                        results, origin, destination, departure_date, return_date,
                        currency, deep_link, adults, children, infants_on_lap,
                        carry_on_bags, checked_bags, seat_type
                    )
                    if offers:
                        break
            except FlightsNotFound:
                return []
            except Exception as exc:
                if attempt < self.max_retries:
                    wait_time = (0.8 * attempt) + random.uniform(0.2, 0.6)
                    time.sleep(wait_time)
                else:
                    logger.debug(
                        f"[GoogleFlights] Erro após {self.max_retries} tentativas "
                        f"{origin}->{destination} ({departure_date}): {exc}"
                    )
                    return []

        offers.sort(key=lambda o: o.price)
        return offers
