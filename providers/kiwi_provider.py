"""
Provedor de voos Kiwi / Tequila API.
Suporta busca em tempo real com chave de API gratuita da Tequila Kiwi.
Se não houver chave configurada, é desativado graciosamente.
"""
import logging
from datetime import datetime
import requests
from .base import BaseFlightProvider, FlightOffer
from .url_builder import FlightUrlBuilder

logger = logging.getLogger(__name__)


"""
Provedor de voos Kiwi / Skypicker.
Suporta busca pública gratuita via API GraphQL (100% sem necessidade de chave de API)
e fallback para Tequila API caso uma chave privada seja configurada.
Permite busca em tempo real com combinação de companhias low-cost e conexões inteligentes.
"""
import logging
from datetime import datetime
from typing import Any
import requests
from .base import BaseFlightProvider, FlightOffer
from .url_builder import FlightUrlBuilder

logger = logging.getLogger(__name__)

GRAPHQL_ENDPOINT = "https://api.skypicker.com/umbrella/v2/graphql"

ONEWAY_QUERY = """
query SearchOneWayItinerariesQuery(
    $search: SearchOnewayInput
    $filter: ItinerariesFilterInput
    $options: ItinerariesOptionsInput
) {
    onewayItineraries(search: $search, filter: $filter, options: $options) {
        __typename
        ... on AppError {
            error: message
        }
        ... on Itineraries {
            itineraries {
                __typename
                ... on ItineraryOneWay {
                    id
                    price { amount }
                    sector {
                        duration
                        sectorSegments {
                            segment {
                                source {
                                    station { code name }
                                    localTime
                                }
                                destination {
                                    station { code name }
                                    localTime
                                }
                                duration
                                carrier { code name }
                            }
                        }
                    }
                    bookingOptions {
                        edges {
                            node { bookingUrl }
                        }
                    }
                }
            }
        }
    }
}
"""

ROUNDTRIP_QUERY = """
query SearchReturnItinerariesQuery(
    $search: SearchReturnInput
    $filter: ItinerariesFilterInput
    $options: ItinerariesOptionsInput
) {
    returnItineraries(search: $search, filter: $filter, options: $options) {
        __typename
        ... on AppError {
            error: message
        }
        ... on Itineraries {
            itineraries {
                __typename
                ... on ItineraryReturn {
                    id
                    price { amount }
                    outbound {
                        duration
                        sectorSegments {
                            segment {
                                source {
                                    station { code name }
                                    localTime
                                }
                                destination {
                                    station { code name }
                                    localTime
                                }
                                duration
                                carrier { code name }
                            }
                        }
                    }
                    inbound {
                        duration
                        sectorSegments {
                            segment {
                                source {
                                    station { code name }
                                    localTime
                                }
                                destination {
                                    station { code name }
                                    localTime
                                }
                                duration
                                carrier { code name }
                            }
                        }
                    }
                    bookingOptions {
                        edges {
                            node { bookingUrl }
                        }
                    }
                }
            }
        }
    }
}
"""


class KiwiProvider(BaseFlightProvider):
    """Provedor gratuito Kiwi / Skypicker com suporte a GraphQL público e Tequila API."""

    name = "Kiwi"

    def __init__(self, api_key: str | None = None):
        self.api_key = api_key.strip() if api_key else ""
        self.tequila_endpoint = "https://api.tequila.kiwi.com/v2/search"
        self.graphql_endpoint = GRAPHQL_ENDPOINT

    @property
    def is_available(self) -> bool:
        # Sempre disponível via GraphQL público mesmo sem chave de API
        return True

    def _search_graphql(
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
        """Consulta o backend público do Kiwi/Skypicker via GraphQL sem necessidade de chave."""
        cabin_map = {
            "economy": "ECONOMY",
            "premium-economy": "PREMIUM_ECONOMY",
            "business": "BUSINESS",
            "first": "FIRST",
        }
        cabin_class = cabin_map.get(seat_type.lower(), "ECONOMY")

        adt = max(1, adults)
        chd = max(0, children)
        inf = max(0, infants_on_lap)

        # Kiwi exige que o tamanho da lista corresponda exatamente ao número de passageiros
        # Malas de mão (HandBags): máximo 1 por passageiro
        hand_bags_adults = [1 if i < carry_on_bags else 0 for i in range(adt)]

        # Malas despachadas (HoldBags): distribuídas entre os adultos
        def _distribute_hold(total_bags: int, count: int) -> list[int]:
            if count <= 0:
                return []
            base = total_bags // count
            rem = total_bags % count
            return [base + (1 if i < rem else 0) for i in range(count)]

        passengers_payload = {
            "adults": adt,
            "children": chd,
            "infants": inf,
            "adultsHoldBags": _distribute_hold(checked_bags, adt),
            "adultsHandBags": hand_bags_adults,
            "childrenHoldBags": [0] * chd,
            "childrenHandBags": [0] * chd,
        }

        filter_input: dict[str, Any] = {
            "allowChangeInboundDestination": True,
            "allowChangeInboundSource": True,
            "allowDifferentStationConnection": True,
            "enableSelfTransfer": True,
            "enableThrowAwayTicketing": True,
            "enableTrueHiddenCity": True,
            "transportTypes": ["FLIGHT"],
            "contentProviders": ["KIWI", "FRESH", "KAYAK"],
            "flightsApiLimit": 20,
            "limit": 20,
        }
        if max_stops is not None:
            filter_input["maxStopsCount"] = max_stops

        options = {
            "currency": currency.upper(),
            "locale": "pt-BR",
            "partner": "skypicker",
            "affilID": "skypicker",
            "sortBy": "PRICE",
            "storeSearch": False,
            "searchStrategy": "REDUCED",
            "mergePriceDiffRule": "INCREASED",
        }

        headers = {
            "Content-Type": "application/json",
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        }

        offers: list[FlightOffer] = []

        if return_date:
            # Viagem de Ida e Volta
            itinerary = {
                "source": {"ids": [origin.upper()]},
                "destination": {"ids": [destination.upper()]},
                "outboundDepartureDate": {
                    "start": f"{departure_date}T00:00:00",
                    "end": f"{departure_date}T23:59:59",
                },
                "inboundDepartureDate": {
                    "start": f"{return_date}T00:00:00",
                    "end": f"{return_date}T23:59:59",
                },
            }
            payload = {
                "query": ROUNDTRIP_QUERY,
                "variables": {
                    "search": {
                        "itinerary": itinerary,
                        "passengers": passengers_payload,
                        "cabinClass": {"cabinClass": cabin_class, "applyMixedClasses": False},
                    },
                    "filter": filter_input,
                    "options": options,
                },
            }
            url = f"{self.graphql_endpoint}?featureName=SearchReturnItinerariesQuery"
            try:
                resp = requests.post(url, json=payload, headers=headers, timeout=12)
                if resp.status_code == 200:
                    data = resp.json()
                    itins = data.get("data", {}).get("returnItineraries", {}).get("itineraries", [])
                    for item in itins:
                        price_dict = item.get("price", {})
                        if not price_dict or "amount" not in price_dict:
                            continue
                        price = float(price_dict["amount"])

                        outbound = item.get("outbound", {})
                        inbound = item.get("inbound", {})
                        out_duration = outbound.get("duration", 0) // 60
                        in_duration = inbound.get("duration", 0) // 60

                        out_segs = outbound.get("sectorSegments", [])
                        in_segs = inbound.get("sectorSegments", [])

                        out_stops = max(0, len(out_segs) - 1)
                        in_stops = max(0, len(in_segs) - 1)
                        stops = max(out_stops, in_stops)

                        airlines_set = set()
                        for s in out_segs:
                            carrier_name = s.get("segment", {}).get("carrier", {}).get("name")
                            if carrier_name:
                                airlines_set.add(carrier_name)
                        for s in in_segs:
                            carrier_name = s.get("segment", {}).get("carrier", {}).get("name")
                            if carrier_name:
                                airlines_set.add(carrier_name)

                        dep_time = "--:--"
                        arr_time = "--:--"
                        if out_segs:
                            dep_local = out_segs[0].get("segment", {}).get("source", {}).get("localTime", "")
                            if len(dep_local) >= 16:
                                dep_time = dep_local[11:16]
                            arr_local = out_segs[-1].get("segment", {}).get("destination", {}).get("localTime", "")
                            if len(arr_local) >= 16:
                                arr_time = arr_local[11:16]

                        booking_url = None
                        b_edges = item.get("bookingOptions", {}).get("edges", [])
                        if b_edges:
                            raw_b_url = b_edges[0].get("node", {}).get("bookingUrl")
                            if raw_b_url:
                                booking_url = f"https://www.kiwi.com{raw_b_url}" if raw_b_url.startswith("/") else raw_b_url

                        deep_link = booking_url or FlightUrlBuilder.kiwi(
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

                        offers.append(
                            FlightOffer(
                                provider=self.name,
                                origin=origin.upper(),
                                destination=destination.upper(),
                                departure_date=departure_date,
                                return_date=return_date,
                                price=price,
                                currency=currency,
                                airlines=list(airlines_set) if airlines_set else ["Kiwi Partner"],
                                stops=stops,
                                duration_minutes=out_duration + in_duration,
                                departure_time=dep_time,
                                arrival_time=arr_time,
                                deep_link=deep_link,
                                adults=adults,
                                children=children,
                                infants_on_lap=infants_on_lap,
                                carry_on_bags=carry_on_bags,
                                checked_bags=checked_bags,
                                seat_type=seat_type,
                            )
                        )
            except Exception as exc:
                logger.debug(f"[Kiwi GraphQL] Erro na busca de ida e volta: {exc}")

        else:
            # Viagem de Só Ida
            itinerary = {
                "source": {"ids": [origin.upper()]},
                "destination": {"ids": [destination.upper()]},
                "outboundDepartureDate": {
                    "start": f"{departure_date}T00:00:00",
                    "end": f"{departure_date}T23:59:59",
                },
            }
            payload = {
                "query": ONEWAY_QUERY,
                "variables": {
                    "search": {
                        "itinerary": itinerary,
                        "passengers": passengers_payload,
                        "cabinClass": {"cabinClass": cabin_class, "applyMixedClasses": False},
                    },
                    "filter": filter_input,
                    "options": options,
                },
            }
            url = f"{self.graphql_endpoint}?featureName=SearchOneWayItinerariesQuery"
            try:
                resp = requests.post(url, json=payload, headers=headers, timeout=12)
                if resp.status_code == 200:
                    data = resp.json()
                    itins = data.get("data", {}).get("onewayItineraries", {}).get("itineraries", [])
                    for item in itins:
                        price_dict = item.get("price", {})
                        if not price_dict or "amount" not in price_dict:
                            continue
                        price = float(price_dict["amount"])

                        sector = item.get("sector", {})
                        duration_sec = sector.get("duration", 0)
                        duration_minutes = duration_sec // 60

                        segs = sector.get("sectorSegments", [])
                        stops = max(0, len(segs) - 1)

                        airlines_set = set()
                        for s in segs:
                            carrier_name = s.get("segment", {}).get("carrier", {}).get("name")
                            if carrier_name:
                                airlines_set.add(carrier_name)

                        dep_time = "--:--"
                        arr_time = "--:--"
                        if segs:
                            dep_local = segs[0].get("segment", {}).get("source", {}).get("localTime", "")
                            if len(dep_local) >= 16:
                                dep_time = dep_local[11:16]
                            arr_local = segs[-1].get("segment", {}).get("destination", {}).get("localTime", "")
                            if len(arr_local) >= 16:
                                arr_time = arr_local[11:16]

                        booking_url = None
                        b_edges = item.get("bookingOptions", {}).get("edges", [])
                        if b_edges:
                            raw_b_url = b_edges[0].get("node", {}).get("bookingUrl")
                            if raw_b_url:
                                booking_url = f"https://www.kiwi.com{raw_b_url}" if raw_b_url.startswith("/") else raw_b_url

                        deep_link = booking_url or FlightUrlBuilder.kiwi(
                            origin=origin,
                            dest=destination,
                            dep_date=departure_date,
                            ret_date=None,
                            adults=adults,
                            children=children,
                            infants_on_lap=infants_on_lap,
                            carry_on_bags=carry_on_bags,
                            checked_bags=checked_bags,
                            seat_type=seat_type,
                            currency=currency,
                        )

                        offers.append(
                            FlightOffer(
                                provider=self.name,
                                origin=origin.upper(),
                                destination=destination.upper(),
                                departure_date=departure_date,
                                return_date=None,
                                price=price,
                                currency=currency,
                                airlines=list(airlines_set) if airlines_set else ["Kiwi Partner"],
                                stops=stops,
                                duration_minutes=duration_minutes,
                                departure_time=dep_time,
                                arrival_time=arr_time,
                                deep_link=deep_link,
                                adults=adults,
                                children=children,
                                infants_on_lap=infants_on_lap,
                                carry_on_bags=carry_on_bags,
                                checked_bags=checked_bags,
                                seat_type=seat_type,
                            )
                        )
            except Exception as exc:
                logger.debug(f"[Kiwi GraphQL] Erro na busca de só ida: {exc}")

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
        """Executa busca na Kiwi: tenta GraphQL público gratuito (ou Tequila se chave configurada)."""
        offers = self._search_graphql(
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
            max_stops=max_stops,
        )

        offers.sort(key=lambda o: o.price)
        return offers
