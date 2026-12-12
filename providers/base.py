"""
Modelos de dados e classe base para provedores de busca de voos.
"""
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any
from .url_builder import FlightUrlBuilder


@dataclass
class FlightOffer:
    """Representa uma oferta de voo encontrada."""
    provider: str
    origin: str
    destination: str
    departure_date: str
    return_date: str | None
    price: float
    currency: str
    airlines: list[str]
    stops: int
    duration_minutes: int
    departure_time: str
    arrival_time: str
    deep_link: str
    adults: int = 1
    children: int = 0
    infants_on_lap: int = 0
    carry_on_bags: int = 0
    checked_bags: int = 0
    seat_type: str = "economy"
    historical_discount: float | None = None
    is_deal: bool = False
    deal_type: str | None = None
    details: dict[str, Any] = field(default_factory=dict)
    found_at: str = field(default_factory=lambda: datetime.now().isoformat())

    @property
    def route_key(self) -> str:
        return f"{self.origin.upper()}-{self.destination.upper()}"

    @property
    def is_round_trip(self) -> bool:
        return self.return_date is not None

    @property
    def airlines_str(self) -> str:
        return ", ".join(self.airlines) if self.airlines else "N/A"

    @property
    def duration_formatted(self) -> str:
        hours = self.duration_minutes // 60
        mins = self.duration_minutes % 60
        return f"{hours}h {mins:02d}m"

    @property
    def stops_str(self) -> str:
        if self.stops == 0:
            return "Direto"
        return f"{self.stops} parada{'s' if self.stops > 1 else ''}"

    @property
    def passengers_str(self) -> str:
        total = self.adults + self.children + self.infants_on_lap
        details = [f"{self.adults} adt"]
        if self.children > 0:
            details.append(f"{self.children} chd")
        if self.infants_on_lap > 0:
            details.append(f"{self.infants_on_lap} inf")
        return f"{total} ({', '.join(details)})"

    @property
    def bags_str(self) -> str:
        parts = []
        if self.carry_on_bags > 0:
            parts.append(f"{self.carry_on_bags} mão")
        if self.checked_bags > 0:
            parts.append(f"{self.checked_bags} despachada{'s' if self.checked_bags > 1 else ''}")
        return ", ".join(parts) if parts else "Sem bagagem inclusa"

    def get_links(self) -> dict[str, str]:
        """Gera todos os links úteis de reserva/comparação."""
        links = FlightUrlBuilder.get_all_links(
            origin=self.origin,
            dest=self.destination,
            dep_date=self.departure_date,
            ret_date=self.return_date,
            adults=self.adults,
            children=self.children,
            infants_on_lap=self.infants_on_lap,
            carry_on_bags=self.carry_on_bags,
            checked_bags=self.checked_bags,
            seat_type=self.seat_type,
            currency=self.currency,
        )
        if self.deep_link:
            links["deep_link"] = self.deep_link
            if self.provider == "Kiwi":
                links["kiwi"] = self.deep_link
        return links


class BaseFlightProvider(ABC):
    """Interface padrão para motores de busca de passagens."""

    name: str = "BaseProvider"

    @abstractmethod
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
        """Executa a busca para uma data específica (ida ou ida e volta)."""
        pass
