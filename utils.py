"""
Utilitários para geração de ranges de datas flexíveis, validações e manipulação de voos.
"""
from datetime import datetime, timedelta
import re


def parse_date(date_str: str) -> datetime:
    """Valida e converte string para datetime (aceita YYYY-MM-DD ou DD/MM/YYYY)."""
    date_str = date_str.strip()
    if "/" in date_str:
        return datetime.strptime(date_str, "%d/%m/%Y")
    return datetime.strptime(date_str, "%Y-%m-%d")


def format_iso_date(dt: datetime) -> str:
    """Formata datetime para 'YYYY-MM-DD'."""
    return dt.strftime("%Y-%m-%d")


def generate_date_range(start_date: str, end_date: str, step_days: int = 1) -> list[str]:
    """
    Gera todos os dias entre start_date e end_date (inclusivo).
    Modo livre: permite pesquisar qualquer dia dentro do range.
    """
    start = parse_date(start_date)
    end = parse_date(end_date)

    if start > end:
        raise ValueError(f"Data inicial ({start_date}) não pode ser maior que a data final ({end_date}).")

    dates: list[str] = []
    curr = start
    while curr <= end:
        dates.append(format_iso_date(curr))
        curr += timedelta(days=step_days)

    return dates


def generate_round_trip_combinations(
    dep_start: str,
    dep_end: str,
    min_stay_days: int = 5,
    max_stay_days: int = 10,
    ret_start: str | None = None,
    ret_end: str | None = None,
) -> list[tuple[str, str]]:
    """
    Gera combinações de (data_ida, data_volta) dentro do período selecionado.
    Permite busca no estilo 'modo livre':
      - Se especificado min_stay e max_stay, calcula as voltas para cada dia de ida.
      - Se especificado ret_start e ret_end, filtra apenas as voltas dentro dessa janela.
    """
    dep_dates = generate_date_range(dep_start, dep_end)
    combinations: list[tuple[str, str]] = []

    ret_start_dt = parse_date(ret_start) if ret_start else None
    ret_end_dt = parse_date(ret_end) if ret_end else None

    for dep_str in dep_dates:
        dep_dt = parse_date(dep_str)
        # Se range de volta explícito foi definido
        if ret_start_dt and ret_end_dt:
            curr_ret = ret_start_dt
            while curr_ret <= ret_end_dt:
                stay = (curr_ret - dep_dt).days
                if stay >= min_stay_days and (max_stay_days is None or stay <= max_stay_days):
                    combinations.append((dep_str, format_iso_date(curr_ret)))
                curr_ret += timedelta(days=1)
        else:
            # Baseado em duração mínima e máxima de estadia
            for stay in range(min_stay_days, max_stay_days + 1):
                ret_dt = dep_dt + timedelta(days=stay)
                combinations.append((dep_str, format_iso_date(ret_dt)))

    return combinations


def _nearest_midweek_in_month(year: int, month: int, anchor_day: int, last_day: int) -> datetime:
    """Ajusta um dia âncora para a terça (1) ou quarta-feira (2) mais próxima dentro do mesmo mês."""
    anchor = datetime(year, month, min(anchor_day, last_day))
    if anchor.weekday() in (1, 2):
        return anchor

    best_dt = anchor
    best_dist = 99
    for delta in range(-3, 4):
        cand_day = anchor.day + delta
        if 1 <= cand_day <= last_day:
            cand = datetime(year, month, cand_day)
            if cand.weekday() in (1, 2) and abs(delta) < best_dist:
                best_dist = abs(delta)
                best_dt = cand
    return best_dt


def generate_monthly_sample_dates(
    months_ahead: int = 18,
    samples_per_month: int = 3,
) -> list[str]:
    """
    Gera datas de amostra distribuídas ao longo dos próximos N meses.
    Para cada mês futuro, pega 'samples_per_month' datas priorizando terças e quartas-feiras
    (estatisticamente mais baratas para voos internacionais).
    """
    from calendar import monthrange

    today = datetime.now()
    dates: list[str] = []
    seen: set[str] = set()

    for offset in range(months_ahead):
        month = today.month + offset
        year = today.year + (month - 1) // 12
        month = ((month - 1) % 12) + 1

        _, last_day = monthrange(year, month)

        if samples_per_month == 1:
            day_positions = [10]
        elif samples_per_month == 2:
            day_positions = [7, 21]
        else:
            day_positions = [5, 15, 25]

        for day in day_positions:
            candidate = _nearest_midweek_in_month(year, month, day, last_day)
            if candidate > today + timedelta(days=1):
                iso = format_iso_date(candidate)
                if iso not in seen:
                    seen.add(iso)
                    dates.append(iso)

    return dates


def generate_zoom_in_dates(center_date: str, radius_days: int = 2) -> list[str]:
    """Gera datas vizinhas ao redor de uma data campeã para refinar o menor preço exato da semana."""
    center = parse_date(center_date)
    min_allowed = datetime.now() + timedelta(days=1)
    dates: list[str] = []
    for delta in range(-radius_days, radius_days + 1):
        if delta == 0:
            continue
        cand = center + timedelta(days=delta)
        if cand > min_allowed:
            dates.append(format_iso_date(cand))
    return dates


def clean_iata(code: str) -> str:
    """Limpa e valida código de aeroporto IATA (ex: GRU, MIA, LIS)."""
    cleaned = re.sub(r"[^A-Za-z]", "", code).upper()
    if len(cleaned) != 3:
        raise ValueError(f"Código IATA inválido: '{code}'. Deve conter exatamente 3 letras (ex: GRU, REC, MIA).")
    return cleaned
