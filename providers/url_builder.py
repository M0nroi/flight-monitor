"""
Gerador de links diretos de busca e compra para Google Flights, Skyscanner, Kiwi e Kayak.
Permite que o usuário clique direto no terminal ou no dashboard e abra a busca pronta
com o número exato de adultos, crianças, bebês, bagagens de mão e despachadas e classe de cabine.
"""
import logging
from urllib.parse import quote

logger = logging.getLogger(__name__)


def to_yymmdd(date_str: str) -> str:
    """Converte 'YYYY-MM-DD' para 'YYMMDD' exigido pelo Skyscanner."""
    parts = date_str.split("-")
    if len(parts) == 3:
        return f"{parts[0][-2:]}{parts[1]}{parts[2]}"
    return date_str.replace("-", "")


class FlightUrlBuilder:
    """Constrói links diretos para visualização e compra nas principais plataformas."""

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
    ) -> str:
        """
        Gera link direto de busca no Google Flights preservando estritamente passageiros múltiplos e malas.
        Utiliza o protocolo binário protobuf oficial 'tfs' para garantir que o Google Flights abra com
        a contagem exata de adultos (ex: 2 adultos), malas e cabine sem resetar para 1 adulto.
        """
        origin = origin.upper()
        dest = dest.upper()
        adults = max(1, adults)

        try:
            from fast_flights import FlightQuery, Passengers, create_query

            flights_req = [
                FlightQuery(
                    date=dep_date,
                    from_airport=origin,
                    to_airport=dest,
                )
            ]
            if ret_date:
                flights_req.append(
                    FlightQuery(
                        date=ret_date,
                        from_airport=dest,
                        to_airport=origin,
                    )
                )

            total_seats = max(1, adults + children)
            passengers = Passengers(
                adults=total_seats,
                infants_on_lap=infants_on_lap,
            )

            q = create_query(
                flights=flights_req,
                seat=seat_type or "economy",
                trip="round-trip" if ret_date else "one-way",
                passengers=passengers,
                currency=currency or "BRL",
                carry_on_bags=carry_on_bags,
                checked_bags=checked_bags,
            )
            url = q.url()
            # Assegura localização pt-BR e moeda para a interface brasileira do Google Flights
            if "hl=" in url:
                url = url.replace("hl=", "hl=pt-BR")
            else:
                url += "&hl=pt-BR"
            if "curr=" in url and f"curr={currency}" not in url:
                url = url.replace("curr=", f"curr={currency or 'BRL'}")
            return url
        except Exception as exc:
            logger.debug(f"[FlightUrlBuilder] Fallback texto no Google Flights: {exc}")

        # Fallback de busca textual caso a serialização protobuf falhe
        if ret_date:
            query = f"Flights to {dest} from {origin} on {dep_date} through {ret_date}"
        else:
            query = f"Flights to {dest} from {origin} on {dep_date}"

        parts = []
        if adults > 1:
            parts.append(f"{adults} adults")
        elif adults == 1 and (children > 0 or infants_on_lap > 0):
            parts.append("1 adult")
        if children > 0:
            parts.append(f"{children} child" if children == 1 else f"{children} children")
        if infants_on_lap > 0:
            parts.append(f"{infants_on_lap} infant" if infants_on_lap == 1 else f"{infants_on_lap} infants")

        if parts:
            query += f" for {' and '.join(parts)}"

        if seat_type and seat_type != "economy":
            query += f" in {seat_type}"

        return f"https://www.google.com/travel/flights?q={quote(query)}"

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
    ) -> str:
        """Gera link direto de busca no Skyscanner com múltiplos passageiros e cabine."""
        orig = origin.lower()
        dst = dest.lower()
        d_dep = to_yymmdd(dep_date)

        seat_map = {
            "economy": "economy",
            "premium-economy": "premiumeconomy",
            "business": "business",
            "first": "first",
        }
        cabin = seat_map.get(seat_type, "economy")
        adt = max(1, adults)

        query_params = f"adultsv2={adt}&cabinclass={cabin}"
        if children > 0:
            chd_str = "%7C".join(["11"] * children)
            query_params += f"&childrenv2={chd_str}"
        if infants_on_lap > 0:
            inf_str = "%7C".join(["1"] * infants_on_lap)
            query_params += f"&infants={inf_str}"

        if ret_date:
            d_ret = to_yymmdd(ret_date)
            return f"https://www.skyscanner.com.br/transport/flights/{orig}/{dst}/{d_dep}/{d_ret}/?{query_params}"
        return f"https://www.skyscanner.com.br/transport/flights/{orig}/{dst}/{d_dep}/?{query_params}"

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
    ) -> str:
        """Gera link direto de busca na Kiwi com passageiros, bagagens e moeda."""
        orig = origin.upper()
        dst = dest.upper()
        adt = max(1, adults)
        base = f"https://www.kiwi.com/br/search/results/{orig}/{dst}/{dep_date}"
        if ret_date:
            base += f"/{ret_date}"
        params = [f"passengers={adt}"]
        if children > 0:
            params.append(f"children={children}")
        if infants_on_lap > 0:
            params.append(f"infants={infants_on_lap}")
        if carry_on_bags > 0 or checked_bags > 0:
            params.append(f"bags={carry_on_bags},{checked_bags}")
        if currency:
            params.append(f"currency={currency.upper()}")
        return f"{base}?{'&'.join(params)}"

    @staticmethod
    def kayak(
        origin: str,
        dest: str,
        dep_date: str,
        ret_date: str | None = None,
        adults: int = 1,
        children: int = 0,
        seat_type: str = "economy",
    ) -> str:
        """Gera link direto de busca no Kayak."""
        orig = origin.upper()
        dst = dest.upper()
        adt = max(1, adults)
        adt_str = f"/{adt}adults" if adt > 1 else ""
        if ret_date:
            return f"https://www.kayak.com.br/flights/{orig}-{dst}/{dep_date}/{ret_date}{adt_str}?sort=price_a"
        return f"https://www.kayak.com.br/flights/{orig}-{dst}/{dep_date}{adt_str}?sort=price_a"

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
    ) -> str:
        """Gera link direto Multi-Cidades (Open-Jaw) no Google Flights via protobuf tfs."""
        clean_legs = [
            (o.strip().upper(), d.strip().upper(), dt.strip())
            for o, d, dt in legs
            if o and d and dt
        ]
        if not clean_legs:
            return "https://www.google.com/travel/flights"

        curr = (currency or "BRL").strip().upper()
        adt = max(1, adults)
        try:
            from fast_flights import FlightQuery, Passengers, create_query

            flights_req = [
                FlightQuery(date=dt, from_airport=o, to_airport=d)
                for o, d, dt in clean_legs
            ]
            total_seats = max(1, adt + max(0, children))
            passengers = Passengers(adults=total_seats, infants_on_lap=max(0, infants_on_lap))
            q = create_query(
                flights=flights_req,
                seat=seat_type or "economy",
                trip="multi-city",
                passengers=passengers,
                currency=curr,
                carry_on_bags=max(0, carry_on_bags),
                checked_bags=max(0, checked_bags),
            )
            url = q.url()
            if "hl=" in url:
                url = url.replace("hl=", "hl=pt-BR")
            else:
                url += "&hl=pt-BR"
            if "curr=" in url and f"curr={curr}" not in url:
                url = url.replace("curr=", f"curr={curr}")
            return url
        except Exception as exc:
            logger.debug(f"[FlightUrlBuilder] Fallback texto Google Multi-City: {exc}")

        legs_text = " and ".join(f"{o} to {d} on {dt}" for o, d, dt in clean_legs)
        return f"https://www.google.com/travel/flights?q={quote(f'Flights {legs_text} for {adt} adults')}"

    @staticmethod
    def kayak_multicity(
        legs: list[tuple[str, str, str]],
        adults: int = 1,
        children: int = 0,
        seat_type: str = "economy",
    ) -> str:
        """Gera link direto Multi-Cidades (Open-Jaw) no Kayak sem segmentos vazios."""
        segments = [
            f"{o.strip().upper()}-{d.strip().upper()}/{dt.strip()}"
            for o, d, dt in legs
            if o and d and dt
        ]
        if not segments:
            return "https://www.kayak.com.br/flights"
        adt = max(1, adults)
        adt_str = f"/{adt}adults" if adt > 1 else ""
        return f"https://www.kayak.com.br/flights/{'/'.join(segments)}{adt_str}?sort=price_a"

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
    ) -> dict[str, str]:
        """Retorna links para todas as plataformas suportadas com passageiros e bagagens."""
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
            ),
            "kayak": cls.kayak(
                origin,
                dest,
                dep_date,
                ret_date,
                adults=adults,
                children=children,
                seat_type=seat_type,
            ),
        }
