"""
Motor de busca e varredura concorrente com modo flexível (range de datas).
Inclui controle de taxa (rate-limiting) para evitar bloqueios ou respostas vazias.
"""
import concurrent.futures
import logging
import random
import threading
import time
from typing import Any
from rich.progress import BarColumn, MofNCompleteColumn, Progress, SpinnerColumn, TextColumn, TimeRemainingColumn
from providers.base import BaseFlightProvider, FlightOffer
from utils import (
    generate_date_range,
    generate_monthly_sample_dates,
    generate_round_trip_combinations,
    generate_zoom_in_dates,
    parse_date,
    format_iso_date,
)
from validators import expand_destination_airports

logger = logging.getLogger(__name__)


class FlightScanner:
    """Orquestrador da varredura de voos em ranges de datas."""

    def __init__(
        self,
        providers: list[BaseFlightProvider],
        history_engine: Any = None,
        max_workers: int = 3,
        request_delay: float = 0.5,
    ):
        self.providers = providers
        self.history_engine = history_engine
        self.max_workers = max_workers
        self.request_delay = request_delay
        self._rate_lock = threading.Lock()
        self._last_request_time = 0.0

    def _wait_for_rate_limit(self):
        """Garante espaçamento mínimo e orgânico entre requisições entre todas as threads."""
        with self._rate_lock:
            now = time.time()
            elapsed = now - self._last_request_time
            needed = self.request_delay + random.uniform(0.1, 0.4)
            if elapsed < needed:
                time.sleep(needed - elapsed)
            self._last_request_time = time.time()

    def _search_single_target(
        self,
        origin: str,
        dest: str,
        dep_date: str,
        ret_date: str | None,
        adults: int = 1,
        children: int = 0,
        infants_on_lap: int = 0,
        carry_on_bags: int = 0,
        checked_bags: int = 0,
        currency: str = "BRL",
        seat_type: str = "economy",
        max_stops: int | None = None,
        cancel_event: threading.Event | None = None,
    ) -> list[FlightOffer]:
        if cancel_event and cancel_event.is_set():
            return []
        results: list[FlightOffer] = []
        if not self.providers:
            return results

        if len(self.providers) == 1 or self.max_workers <= 1:
            for provider in self.providers:
                if cancel_event and cancel_event.is_set():
                    break
                try:
                    self._wait_for_rate_limit()
                    if cancel_event and cancel_event.is_set():
                        break
                    res = provider.search(
                        origin=origin,
                        destination=dest,
                        departure_date=dep_date,
                        return_date=ret_date,
                        adults=adults,
                        children=children,
                        infants_on_lap=infants_on_lap,
                        carry_on_bags=carry_on_bags,
                        checked_bags=checked_bags,
                        currency=currency,
                        seat_type=seat_type,
                        max_stops=max_stops,
                    )
                    if res:
                        results.extend(res)
                except Exception as e:
                    logger.debug(f"Aviso no provedor {provider.name} ({dep_date} - {ret_date}): {e}")
            return results

        # Disparo concorrente paralelo entre todos os provedores ativos (ex: Google Flights + Kiwi)
        def _fetch_from_provider(p: BaseFlightProvider) -> list[FlightOffer]:
            try:
                if cancel_event and cancel_event.is_set():
                    return []
                self._wait_for_rate_limit()
                if cancel_event and cancel_event.is_set():
                    return []
                return p.search(
                    origin=origin,
                    destination=dest,
                    departure_date=dep_date,
                    return_date=ret_date,
                    adults=adults,
                    children=children,
                    infants_on_lap=infants_on_lap,
                    carry_on_bags=carry_on_bags,
                    checked_bags=checked_bags,
                    currency=currency,
                    seat_type=seat_type,
                    max_stops=max_stops,
                )
            except Exception as e:
                logger.debug(f"Aviso no provedor {p.name} ({dep_date} - {ret_date}): {e}")
                return []

        with concurrent.futures.ThreadPoolExecutor(max_workers=len(self.providers)) as p_exec:
            future_to_prov = {p_exec.submit(_fetch_from_provider, prov): prov for prov in self.providers}
            for fut in concurrent.futures.as_completed(future_to_prov):
                try:
                    res = fut.result()
                    if res:
                        results.extend(res)
                except Exception as exc:
                    logger.debug(f"Erro na busca paralela do provedor: {exc}")

        return results

    def _execute_targets(
        self,
        origin: str,
        dest_targets: list[tuple[str, str, str | None]],
        adults: int,
        children: int,
        infants_on_lap: int,
        carry_on_bags: int,
        checked_bags: int,
        currency: str,
        seat_type: str,
        max_stops: int | None,
        progress_callback: Any = None,
        cancel_event: threading.Event | None = None,
        progress_offset: int = 0,
        progress_total: int | None = None,
    ) -> list[FlightOffer]:
        """Executa em paralelo uma lista de tuplas (dest_airport, dep_date, ret_date)."""
        offers: list[FlightOffer] = []
        if not dest_targets:
            return offers

        total_count = progress_total or len(dest_targets)
        completed = 0
        executor = concurrent.futures.ThreadPoolExecutor(max_workers=self.max_workers)
        try:
            future_to_target = {
                executor.submit(
                    self._search_single_target,
                    origin,
                    t[0],
                    t[1],
                    t[2],
                    adults,
                    children,
                    infants_on_lap,
                    carry_on_bags,
                    checked_bags,
                    currency,
                    seat_type,
                    max_stops,
                    cancel_event,
                ): t
                for t in dest_targets
            }
            for future in concurrent.futures.as_completed(future_to_target):
                if cancel_event and cancel_event.is_set():
                    logger.info("[Scanner] Varredura interrompida pelo usuário.")
                    for f in future_to_target:
                        f.cancel()
                    break
                completed += 1
                if progress_callback:
                    progress_callback(min(total_count, progress_offset + completed), total_count)
                try:
                    offers.extend(future.result())
                except Exception as exc:
                    logger.debug(f"Erro ao processar combinação: {exc}")
        finally:
            executor.shutdown(wait=False, cancel_futures=True)

        return offers

    def scan(
        self,
        origin: str,
        destination: str,
        trip_type: str,
        dep_start: str,
        dep_end: str,
        min_stay_days: int = 5,
        max_stay_days: int = 10,
        ret_start: str | None = None,
        ret_end: str | None = None,
        adults: int = 1,
        children: int = 0,
        infants_on_lap: int = 0,
        carry_on_bags: int = 0,
        checked_bags: int = 0,
        currency: str = "BRL",
        seat_type: str = "economy",
        max_stops: int | None = None,
        max_price: float | None = None,
        alert_price: float | None = None,
        min_discount_pct: float = 15.0,
        show_progress: bool = True,
        progress_callback: Any = None,
        cancel_event: threading.Event | None = None,
        alt_airports: list[str] | None = None,
    ) -> list[FlightOffer]:
        """
        Executa a varredura completa dentro do range de datas, incluindo aeroportos
        alternativos da mesma área metropolitana quando configurados.
        """
        if trip_type == "one-way":
            dates = generate_date_range(dep_start, dep_end)
            date_targets: list[tuple[str, str | None]] = [(d, None) for d in dates]
        else:
            date_targets = generate_round_trip_combinations(
                dep_start=dep_start,
                dep_end=dep_end,
                min_stay_days=min_stay_days,
                max_stay_days=max_stay_days,
                ret_start=ret_start,
                ret_end=ret_end,
            )

        if not date_targets:
            return []

        airports = expand_destination_airports(destination, alt_airports)
        dest_targets = [
            (airport, dt_pair[0], dt_pair[1])
            for airport in airports
            for dt_pair in date_targets
        ]
        total_targets = len(dest_targets)

        if show_progress:
            with Progress(
                SpinnerColumn(),
                TextColumn("[progress.description]{task.description}"),
                BarColumn(complete_style="green", finished_style="bold green"),
                MofNCompleteColumn(),
                TimeRemainingColumn(),
            ) as progress:
                task_id = progress.add_task(
                    f"[cyan]Varrendo {origin} -> {'/'.join(airports)} ({total_targets} combinações)...",
                    total=total_targets,
                )

                def _rich_cb(done: int, total: int):
                    progress.update(task_id, completed=done)
                    if progress_callback:
                        progress_callback(done, total)

                all_offers = self._execute_targets(
                    origin=origin,
                    dest_targets=dest_targets,
                    adults=adults,
                    children=children,
                    infants_on_lap=infants_on_lap,
                    carry_on_bags=carry_on_bags,
                    checked_bags=checked_bags,
                    currency=currency,
                    seat_type=seat_type,
                    max_stops=max_stops,
                    progress_callback=_rich_cb,
                    cancel_event=cancel_event,
                    progress_total=total_targets,
                )
        else:
            all_offers = self._execute_targets(
                origin=origin,
                dest_targets=dest_targets,
                adults=adults,
                children=children,
                infants_on_lap=infants_on_lap,
                carry_on_bags=carry_on_bags,
                checked_bags=checked_bags,
                currency=currency,
                seat_type=seat_type,
                max_stops=max_stops,
                progress_callback=progress_callback,
                cancel_event=cancel_event,
                progress_total=total_targets,
            )

        if max_price is not None:
            all_offers = [o for o in all_offers if o.price <= max_price]

        all_offers.sort(key=lambda o: o.price)

        deduped: dict[str, FlightOffer] = {}
        for offer in all_offers:
            key = f"{offer.destination}_{offer.departure_date}_{offer.return_date}_{offer.airlines_str}_{offer.price}"
            if key not in deduped:
                deduped[key] = offer

        final_offers = list(deduped.values())
        final_offers.sort(key=lambda o: o.price)

        if self.history_engine:
            final_offers = self.history_engine.save_offers(
                final_offers,
                alert_price=alert_price,
                min_discount_pct=min_discount_pct,
            )

        return final_offers

    def scan_best_months(
        self,
        origin: str,
        destination: str,
        trip_type: str,
        min_stay_days: int = 7,
        max_stay_days: int = 12,
        adults: int = 1,
        children: int = 0,
        infants_on_lap: int = 0,
        carry_on_bags: int = 0,
        checked_bags: int = 0,
        currency: str = "BRL",
        seat_type: str = "economy",
        max_stops: int | None = None,
        alert_price: float | None = None,
        min_discount_pct: float = 15.0,
        months_ahead: int = 18,
        samples_per_month: int = 3,
        progress_callback: Any = None,
        cancel_event: threading.Event | None = None,
        alt_airports: list[str] | None = None,
    ) -> list[FlightOffer]:
        """
        Varredura inteligente em 2 fases:
        Fase 1: Amostra terças/quartas ao longo dos próximos N meses (incluindo alt_airports).
        Fase 2 (Zoom-In): Refina os dias ao redor da melhor data encontrada para cravar o piso do mês.
        """
        from datetime import timedelta

        sample_dates = generate_monthly_sample_dates(
            months_ahead=months_ahead,
            samples_per_month=samples_per_month,
        )
        if not sample_dates:
            return []

        mid_stay = (min_stay_days + max_stay_days) // 2

        def _make_pair(dep_str: str) -> tuple[str, str | None]:
            if trip_type == "one-way":
                return (dep_str, None)
            dep_dt = parse_date(dep_str)
            return (dep_str, format_iso_date(dep_dt + timedelta(days=mid_stay)))

        airports = expand_destination_airports(destination, alt_airports)
        phase1_targets = [
            (airport, *_make_pair(dep_str))
            for airport in airports
            for dep_str in sample_dates
        ]

        # Reserva espaço estimado no progresso para possível zoom-in (4 dias * aeroportos)
        est_zoom_count = 4 * len(airports)
        total_est = len(phase1_targets) + est_zoom_count

        all_offers = self._execute_targets(
            origin=origin,
            dest_targets=phase1_targets,
            adults=adults,
            children=children,
            infants_on_lap=infants_on_lap,
            carry_on_bags=carry_on_bags,
            checked_bags=checked_bags,
            currency=currency,
            seat_type=seat_type,
            max_stops=max_stops,
            progress_callback=progress_callback,
            cancel_event=cancel_event,
            progress_offset=0,
            progress_total=total_est,
        )

        # Fase 2: Zoom-In na data campeã para cravar o dia mais barato daquele mês
        if all_offers and not (cancel_event and cancel_event.is_set()):
            best_offer = min(all_offers, key=lambda o: o.price)
            zoom_dates = generate_zoom_in_dates(best_offer.departure_date, radius_days=2)
            zoom_targets = [
                (airport, *_make_pair(dep_str))
                for airport in airports
                for dep_str in zoom_dates
                if dep_str not in sample_dates
            ]
            if zoom_targets:
                logger.info(
                    f"[Zoom-In] Refinando ao redor da menor tarifa encontrada "
                    f"({origin}->{best_offer.destination} em {best_offer.departure_date}: R$ {best_offer.price:.2f})..."
                )
                zoom_offers = self._execute_targets(
                    origin=origin,
                    dest_targets=zoom_targets,
                    adults=adults,
                    children=children,
                    infants_on_lap=infants_on_lap,
                    carry_on_bags=carry_on_bags,
                    checked_bags=checked_bags,
                    currency=currency,
                    seat_type=seat_type,
                    max_stops=max_stops,
                    progress_callback=progress_callback,
                    cancel_event=cancel_event,
                    progress_offset=len(phase1_targets),
                    progress_total=len(phase1_targets) + len(zoom_targets),
                )
                all_offers.extend(zoom_offers)

        all_offers.sort(key=lambda o: o.price)

        deduped: dict[str, FlightOffer] = {}
        for offer in all_offers:
            key = f"{offer.destination}_{offer.departure_date}_{offer.return_date}_{offer.airlines_str}_{offer.price}"
            if key not in deduped:
                deduped[key] = offer

        final_offers = list(deduped.values())
        final_offers.sort(key=lambda o: o.price)

        if self.history_engine:
            final_offers = self.history_engine.save_offers(
                final_offers,
                alert_price=alert_price,
                min_discount_pct=min_discount_pct,
            )

        return final_offers
