"""
Motor Inteligente de Estratégias de Roteamento, Meios e Jumps Multi-Salto (SmartRoutingEngine).

Descobre rotas com 1 ou mais saltos (ex.: GRU ⇄ MAD + MAD ⇄ OPO, ou cadeias de 2–3 saltos)
que saem mais baratas do que voar direto para os destinos configurados, com suporte completo à
janela de 18 meses, poda geográfica + financeira (branch-and-bound), reaproveitamento de pernas
no SQLite e links validados para cada bilhete.
"""
import concurrent.futures
from datetime import datetime, timedelta
import logging
import math
import re
import threading
from typing import Any

from providers.base import FlightOffer
from providers.url_builder import FlightUrlBuilder
from utils import format_iso_date, generate_monthly_sample_dates, parse_date
from validators import (
    METROPOLITAN_AIRPORTS,
    compute_smart_score,
    expand_destination_airports,
    sanitize_offer,
    validate_and_enrich_flight,
)

logger = logging.getLogger("FlyDealSmartRouting")
IATA_RE = re.compile(r"^[A-Z]{3}$")

DEFAULT_SMART_ROUTING_CONFIG: dict[str, Any] = {
    "enabled": True,
    "max_jumps": 1,  # Padrão: 1 salto (2 bilhetes). Configurável de 1 a 3 saltos.
    "include_in_18m_scan": True,
    "min_savings_amount": 150.0,
    "min_savings_pct": 5.0,
    "transfer_buffer_days": 1,  # Folga padrão de 1 dia (24h seguro) entre bilhetes separados
    "max_hubs_per_hop": 4,
    "max_months_live": 12,  # Cobre por padrão os 12 meses publicáveis (configurável até 18 meses completos)
    "preferred_hubs": [],
    "include_ground_tips": True,
    "include_positioning": True,
}

# Coordenadas (lat, lon), região e papel de hub para inteligência geográfica e anti-desvio
AIRPORT_GEO: dict[str, tuple[float, float, str]] = {
    # Brasil
    "GRU": (-23.4356, -46.4731, "BR"),
    "CGH": (-23.6261, -46.6564, "BR"),
    "VCP": (-23.0074, -47.1345, "BR"),
    "GIG": (-22.8099, -43.2506, "BR"),
    "SDU": (-22.9105, -43.1631, "BR"),
    "BSB": (-15.8711, -47.9186, "BR"),
    "CNF": (-19.6244, -43.9719, "BR"),
    "REC": (-8.1265, -34.9236, "BR"),
    "SSA": (-12.9086, -38.3225, "BR"),
    "FOR": (-3.7763, -38.5326, "BR"),
    "POA": (-29.9944, -51.1714, "BR"),
    "CWB": (-25.5285, -49.1758, "BR"),
    "FLN": (-27.6703, -48.5525, "BR"),
    "BEL": (-1.3793, -48.4763, "BR"),
    "MAO": (-3.0386, -60.0497, "BR"),
    "NAT": (-5.7681, -35.3761, "BR"),
    "MCZ": (-9.5108, -35.7917, "BR"),
    "GYN": (-16.6320, -49.2207, "BR"),
    "VIX": (-20.2581, -40.2864, "BR"),
    # Europa Ibérica
    "LIS": (38.7742, -9.1342, "EU_IBERIA"),
    "OPO": (41.2481, -8.6814, "EU_IBERIA"),
    "FAO": (37.0144, -7.9659, "EU_IBERIA"),
    "MAD": (40.4983, -3.5676, "EU_IBERIA"),
    "BCN": (41.2974, 2.0833, "EU_IBERIA"),
    "SVQ": (37.4180, -5.8931, "EU_IBERIA"),
    "AGP": (36.6749, -4.4991, "EU_IBERIA"),
    "VLC": (39.4893, -0.4816, "EU_IBERIA"),
    "PMI": (39.5517, 2.7388, "EU_IBERIA"),
    # Europa Sul / Oeste / Central
    "FCO": (41.8003, 12.2389, "EU_SOUTH"),
    "CIA": (41.7994, 12.5949, "EU_SOUTH"),
    "MXP": (45.6306, 8.7281, "EU_SOUTH"),
    "LIN": (45.4451, 9.2767, "EU_SOUTH"),
    "BGY": (45.6739, 9.7042, "EU_SOUTH"),
    "VCE": (45.5053, 12.3519, "EU_SOUTH"),
    "NAP": (40.8860, 14.2908, "EU_SOUTH"),
    "ATH": (37.9364, 23.9445, "EU_SOUTH"),
    "CDG": (49.0097, 2.5479, "EU_WEST"),
    "ORY": (48.7262, 2.3652, "EU_WEST"),
    "LHR": (51.4700, -0.4543, "EU_WEST"),
    "LGW": (51.1537, -0.1821, "EU_WEST"),
    "STN": (51.8850, 0.2350, "EU_WEST"),
    "DUB": (53.4213, -6.2701, "EU_WEST"),
    "AMS": (52.3105, 4.7683, "EU_WEST"),
    "BRU": (50.9010, 4.4844, "EU_WEST"),
    "FRA": (50.0379, 8.5622, "EU_CENTRAL"),
    "MUC": (48.3537, 11.7750, "EU_CENTRAL"),
    "BER": (52.3667, 13.5033, "EU_CENTRAL"),
    "ZRH": (47.4647, 8.5492, "EU_CENTRAL"),
    "GVA": (46.2381, 6.1089, "EU_CENTRAL"),
    "VIE": (48.1103, 16.5697, "EU_CENTRAL"),
    "PRG": (50.1008, 14.2600, "EU_CENTRAL"),
    "IST": (41.2753, 28.7519, "EU_SOUTH"),
    # América do Norte & Caribe
    "MIA": (25.7959, -80.2870, "NA"),
    "FLL": (26.0742, -80.1506, "NA"),
    "MCO": (28.4312, -81.3081, "NA"),
    "JFK": (40.6413, -73.7781, "NA"),
    "EWR": (40.6895, -74.1745, "NA"),
    "BOS": (42.3656, -71.0096, "NA"),
    "ORD": (41.9742, -87.9073, "NA"),
    "LAX": (33.9416, -118.4085, "NA"),
    "LAS": (36.0840, -115.1537, "NA"),
    "SFO": (37.6213, -122.3790, "NA"),
    "YYZ": (43.6777, -79.6248, "NA"),
    "CUN": (21.0365, -86.8771, "NA"),
    "MEX": (19.4361, -99.0719, "NA"),
    "PTY": (9.0714, -79.3835, "NA"),
    # América do Sul
    "EZE": (-34.8222, -58.5358, "SA"),
    "AEP": (-34.5592, -58.4156, "SA"),
    "SCL": (-33.3930, -70.7858, "SA"),
    "MVD": (-34.8384, -56.0308, "SA"),
    "LIM": (-12.0219, -77.1143, "SA"),
    "BOG": (4.7016, -74.1469, "SA"),
    # Oriente Médio & Ásia
    "DXB": (25.2532, 55.3657, "ME"),
    "DOH": (25.2731, 51.6081, "ME"),
    "NRT": (35.7720, 140.3929, "ASIA"),
    "HND": (35.5494, 139.7798, "ASIA"),
}

# Gateways estratégicos por região de destino (ordenados por histórico de tarifa competitiva + malha low-cost)
REGIONAL_GATEWAY_HUBS: dict[str, list[str]] = {
    "EU_IBERIA": ["MAD", "LIS", "BCN", "OPO", "ORY", "CDG", "FCO", "MXP", "LHR", "SVQ", "FAO"],
    "EU_SOUTH": ["MAD", "LIS", "BCN", "MXP", "FCO", "CDG", "ORY", "OPO", "LHR", "FRA", "AMS"],
    "EU_WEST": ["MAD", "LIS", "ORY", "CDG", "BCN", "LHR", "AMS", "MXP", "FCO", "BRU", "DUB"],
    "EU_CENTRAL": ["MAD", "LIS", "BCN", "MXP", "FCO", "CDG", "FRA", "AMS", "LHR", "ZRH", "MUC"],
    "NA": ["MIA", "FLL", "MCO", "BOG", "PTY", "LIM", "CUN", "JFK", "EWR", "MEX"],
    "SA": ["EZE", "SCL", "MVD", "LIM", "BOG", "POA", "GIG"],
    "BR": ["GRU", "VCP", "GIG", "BSB", "CNF", "REC", "FOR", "SSA"],
    "ME": ["MAD", "FCO", "IST", "DXB", "DOH", "CDG", "LHR", "FRA"],
    "ASIA": ["DXB", "DOH", "IST", "MAD", "CDG", "LHR", "FRA", "LAX", "JFK"],
}

# Hubs de posicionamento no Brasil (usados em 2+ saltos quando sair de outra capital reduz a tarifa internacional)
BR_POSITIONING_HUBS: list[str] = ["VCP", "GRU", "GIG", "FOR", "REC", "BSB"]

# Pares com alternativa terrestre rápida/econômica (informação complementar às cotações aéreas reais)
GROUND_TIPS: dict[frozenset[str], dict[str, Any]] = {
    frozenset({"MAD", "OPO"}): {"mode": "Ônibus / Trem", "duration_hint": "6h30 – 8h", "est_cost_brl": 180, "note": "Alternativa terrestre direta Madri ⇄ Porto (ALSA / FlixBus)"},
    frozenset({"LIS", "OPO"}): {"mode": "Trem Alfa Pendular / Ônibus", "duration_hint": "2h50 – 3h30", "est_cost_brl": 120, "note": "Trem rápido CP ou Rede Expressos Lisboa ⇄ Porto"},
    frozenset({"LIS", "FAO"}): {"mode": "Trem / Ônibus", "duration_hint": "3h00 – 3h40", "est_cost_brl": 110, "note": "Trem Intercidades ou ônibus Lisboa ⇄ Algarve"},
    frozenset({"MAD", "BCN"}): {"mode": "Trem Alta Velocidade (AVE/Ouigo/Iryo)", "duration_hint": "2h30 – 3h00", "est_cost_brl": 150, "note": "Trem-bala frequente entre Madri e Barcelona"},
    frozenset({"MAD", "SVQ"}): {"mode": "Trem Alta Velocidade (AVE/Iryo)", "duration_hint": "2h30", "est_cost_brl": 140, "note": "Trem-bala direto Madri ⇄ Sevilha"},
    frozenset({"MAD", "AGP"}): {"mode": "Trem Alta Velocidade (AVE/Iryo)", "duration_hint": "2h45", "est_cost_brl": 150, "note": "Trem-bala direto Madri ⇄ Málaga"},
    frozenset({"MAD", "LIS"}): {"mode": "Ônibus Executivo", "duration_hint": "7h00 – 8h00", "est_cost_brl": 170, "note": "ALSA / FlixBus noturno Madri ⇄ Lisboa"},
    frozenset({"SVQ", "FAO"}): {"mode": "Ônibus Regional", "duration_hint": "2h30", "est_cost_brl": 90, "note": "Conexão rodoviária curta Sevilha ⇄ Faro"},
    frozenset({"FCO", "MXP"}): {"mode": "Trem Alta Velocidade (Frecciarossa/Italo)", "duration_hint": "3h00 – 3h30", "est_cost_brl": 190, "note": "Trem-bala Roma ⇄ Milão"},
    frozenset({"FCO", "NAP"}): {"mode": "Trem Alta Velocidade", "duration_hint": "1h10", "est_cost_brl": 95, "note": "Trem-bala Roma ⇄ Nápoles"},
    frozenset({"MXP", "VCE"}): {"mode": "Trem Alta Velocidade", "duration_hint": "2h30", "est_cost_brl": 130, "note": "Trem direto Milão ⇄ Veneza"},
    frozenset({"CDG", "BRU"}): {"mode": "Trem Eurostar / Thalys", "duration_hint": "1h25", "est_cost_brl": 210, "note": "Trem de alta velocidade Paris ⇄ Bruxelas"},
    frozenset({"CDG", "LHR"}): {"mode": "Trem Eurostar", "duration_hint": "2h15", "est_cost_brl": 380, "note": "Eurostar Paris ⇄ Londres"},
    frozenset({"MIA", "MCO"}): {"mode": "Trem Brightline / Carro", "duration_hint": "3h25", "est_cost_brl": 220, "note": "Trem rápido Brightline Miami ⇄ Orlando"},
    frozenset({"MIA", "FLL"}): {"mode": "Trem Brightline / Uber", "duration_hint": "0h40", "est_cost_brl": 90, "note": "Deslocamento metropolitano Miami ⇄ Fort Lauderdale"},
    frozenset({"JFK", "BOS"}): {"mode": "Trem Amtrak / Ônibus", "duration_hint": "3h45 – 4h30", "est_cost_brl": 200, "note": "Corredor Nordeste Nova York ⇄ Boston"},
    frozenset({"GRU", "VCP"}): {"mode": "Ônibus Executivo / Transfer", "duration_hint": "1h30 – 2h00", "est_cost_brl": 75, "note": "Deslocamento rodoviário São Paulo ⇄ Viracopos"},
}

MONTH_NAMES_PT = {
    "01": "Janeiro", "02": "Fevereiro", "03": "Março", "04": "Abril",
    "05": "Maio", "06": "Junho", "07": "Julho", "08": "Agosto",
    "09": "Setembro", "10": "Outubro", "11": "Novembro", "12": "Dezembro",
}

METRO_GROUPS: list[set[str]] = [
    {"GRU", "CGH"},
    {"GIG", "SDU"},
    {"CDG", "ORY"},
    {"JFK", "EWR"},
    {"MXP", "LIN", "BGY"},
    {"FCO", "CIA"},
    {"LHR", "LGW", "STN"},
    {"EZE", "AEP"},
    {"NRT", "HND"},
]


def normalize_smart_routing_config(raw: dict[str, Any] | None) -> dict[str, Any]:
    """Mescla configuração do usuário com defaults seguros (padrão = 1 salto)."""
    merged = dict(DEFAULT_SMART_ROUTING_CONFIG)
    if isinstance(raw, dict):
        for k in DEFAULT_SMART_ROUTING_CONFIG:
            if k in raw and raw[k] is not None:
                merged[k] = raw[k]

    merged["enabled"] = bool(merged.get("enabled", True))
    merged["max_jumps"] = max(1, min(3, int(merged.get("max_jumps", 1) or 1)))
    merged["include_in_18m_scan"] = bool(merged.get("include_in_18m_scan", True))
    merged["min_savings_amount"] = max(0.0, float(merged.get("min_savings_amount", 150.0) or 0.0))
    merged["min_savings_pct"] = max(0.0, float(merged.get("min_savings_pct", 5.0) or 0.0))
    merged["transfer_buffer_days"] = max(0, min(4, int(merged.get("transfer_buffer_days", 1) if merged.get("transfer_buffer_days") is not None else 1)))
    merged["max_hubs_per_hop"] = max(2, min(8, int(merged.get("max_hubs_per_hop", 4) or 4)))
    merged["max_months_live"] = max(1, min(18, int(merged.get("max_months_live", 12) or 12)))
    merged["include_ground_tips"] = bool(merged.get("include_ground_tips", True))
    merged["include_positioning"] = bool(merged.get("include_positioning", True))

    pref_raw = merged.get("preferred_hubs") or []
    if isinstance(pref_raw, str):
        pref_raw = [x.strip() for x in pref_raw.split(",")]
    cleaned_pref: list[str] = []
    for item in pref_raw:
        c = str(item or "").strip().upper()
        if IATA_RE.match(c) and c not in cleaned_pref:
            cleaned_pref.append(c)
    merged["preferred_hubs"] = cleaned_pref
    return merged


def haversine_km(code_a: str, code_b: str) -> float | None:
    """Distância geodésica aproximada em km entre dois aeroportos catalogados."""
    a = AIRPORT_GEO.get(code_a.upper())
    b = AIRPORT_GEO.get(code_b.upper())
    if not a or not b:
        return None
    lat1, lon1 = math.radians(a[0]), math.radians(a[1])
    lat2, lon2 = math.radians(b[0]), math.radians(b[1])
    dlat = lat2 - lat1
    dlon = lon2 - lon1
    h = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 6371.0 * 2.0 * math.asin(min(1.0, math.sqrt(h)))


def same_metro_area(code_a: str, code_b: str) -> bool:
    """Impede saltos aéreos sem sentido entre aeroportos da mesma metrópole (ex: CDG->ORY)."""
    a = code_a.upper()
    b = code_b.upper()
    if a == b:
        return True
    for group in METRO_GROUPS:
        if a in group and b in group:
            return True
    if a in METROPOLITAN_AIRPORTS and b in METROPOLITAN_AIRPORTS[a]:
        return True
    return False


def get_region(code: str) -> str:
    geo = AIRPORT_GEO.get(code.upper())
    return geo[2] if geo else "EU_WEST"


def get_ground_tip(orig: str, dest: str) -> dict[str, Any] | None:
    return GROUND_TIPS.get(frozenset({orig.upper(), dest.upper()}))


def generate_18_month_keys(months_ahead: int = 18) -> list[str]:
    """Retorna exatamente `months_ahead` chaves YYYY-MM consecutivas a partir do mês atual."""
    today = datetime.now()
    out: list[str] = []
    for offset in range(max(1, min(18, months_ahead))):
        m = today.month + offset
        y = today.year + (m - 1) // 12
        m = ((m - 1) % 12) + 1
        out.append(f"{y:04d}-{m:02d}")
    return out


def format_month_name(ym: str) -> str:
    parts = (ym or "").split("-")
    if len(parts) != 2:
        return ym
    return f"{MONTH_NAMES_PT.get(parts[1], parts[1])} {parts[0]}"


def select_candidate_hubs(
    current: str,
    final_dest: str,
    visited: set[str],
    configured_dests: list[str],
    preferred_hubs: list[str],
    hop_depth: int,
    max_jumps: int,
    include_positioning: bool = True,
    max_candidates: int = 8,
) -> list[str]:
    """
    Seleciona hubs intermediários inteligentes combinando:
      1. Hubs preferidos pelo usuário;
      2. Destinos já monitorados (que já possuem histórico de 18 meses no SQLite!);
      3. Gateways regionais low-cost do corredor geográfico;
      4. Posicionamento doméstico BR (apenas quando max_jumps >= 2 no 1º salto).
    Filtra desvios geográficos absurdos via distância Haversine e garante progresso até o destino.
    """
    cur = current.upper()
    dst = final_dest.upper()
    cur_reg = get_region(cur)
    dst_reg = get_region(dst)
    direct_km = haversine_km(cur, dst)

    raw_pool: list[str] = []

    def _push(code: str):
        c = code.upper()
        if not IATA_RE.match(c):
            return
        if c in visited or same_metro_area(c, cur) or same_metro_area(c, dst):
            return
        if c not in raw_pool:
            raw_pool.append(c)

    # 1. Preferidos pelo usuário sempre no topo
    for h in preferred_hubs:
        _push(h)

    # 2. Outros destinos configurados na mesma região ou corredor (já têm coleta de 18M no SQLite!)
    for d in configured_dests:
        d_reg = get_region(d)
        if d_reg == dst_reg or (dst_reg.startswith("EU_") and d_reg.startswith("EU_")):
            _push(d)

    # 3. Gateways estratégicos da região do destino
    for h in REGIONAL_GATEWAY_HUBS.get(dst_reg, REGIONAL_GATEWAY_HUBS["EU_IBERIA"]):
        _push(h)

    # 4. Posicionamento em hub brasileiro barato se max_jumps >= 2 e primeiro salto saindo do Brasil
    if hop_depth == 0 and max_jumps >= 2 and include_positioning and cur_reg == "BR" and dst_reg != "BR":
        for br_hub in BR_POSITIONING_HUBS:
            _push(br_hub)

    # 5. Scoring e filtro anti-desvio geográfico
    scored: list[tuple[float, str]] = []
    for h in raw_pool:
        h_reg = get_region(h)
        is_pref = h in preferred_hubs
        is_cfg = h in configured_dests

        # Evita atravessar o oceano de volta em saltos internos (ex: EU -> BR -> EU)
        if cur_reg.startswith("EU_") and dst_reg.startswith("EU_") and not h_reg.startswith("EU_"):
            continue
        if cur_reg == "NA" and dst_reg == "NA" and h_reg != "NA":
            continue

        d1 = haversine_km(cur, h)
        d2 = haversine_km(h, dst)

        if direct_km and d1 and d2 and direct_km > 250:
            detour_ratio = (d1 + d2) / direct_km
            # Em rotas curtas (<800km, ex: LIS->SVQ onde não há voo direto), limita pela distância total (<=2200km)
            if direct_km < 800:
                max_km = 2400.0 if is_pref else 2000.0
                if (d1 + d2) > max_km:
                    continue
            else:
                max_detour = 1.75 if direct_km < 1500 else 1.40
                if is_pref:
                    max_detour += 0.25
                if detour_ratio > max_detour:
                    continue

            # Em saltos longos (intercontinentais / >1000km), exige progresso geográfico claro até o destino
            if hop_depth >= 1 and direct_km >= 1000 and d2 >= direct_km * 0.95 and not is_pref:
                continue
        else:
            detour_ratio = 1.10

        # Score menor = maior prioridade
        priority = detour_ratio
        if is_pref:
            priority -= 0.45
        if is_cfg:
            priority -= 0.25
        # Prioriza gateways que já estão na região do destino (para o salto final ser low-cost curto)
        if h_reg == dst_reg or (dst_reg.startswith("EU_") and h_reg.startswith("EU_")):
            priority -= 0.12
        scored.append((priority, h))

    scored.sort(key=lambda x: x[0])
    return [code for _, code in scored[:max_candidates]]


class SmartRoutingEngine:
    """
    Motor de estratégias inteligentes e jumps multi-salto (1..3 saltos, padrão 1).
    Integra-se ao banco SQLite (18 meses + histórico), provedores ao vivo (Google Flights + Kiwi)
    e persistência de estratégias descobertas.
    """

    def __init__(self, flight_provider: Any, kiwi_provider: Any, history_engine: Any):
        self.flight_provider = flight_provider
        self.kiwi_provider = kiwi_provider
        self.history_engine = history_engine
        self._lock = threading.Lock()
        self._cancel_event = threading.Event()
        self._run_seq = 0
        self.state: dict[str, Any] = {
            "is_running": False,
            "mode": "idle",
            "max_jumps": 1,
            "current_task": "",
            "completed": 0,
            "total": 0,
            "progress": 0.0,
            "strategies_found": 0,
            "cheaper_count": 0,
            "best_savings": 0.0,
            "last_run": None,
            "error": None,
        }

    def get_status(self) -> dict[str, Any]:
        with self._lock:
            return dict(self.state)

    def stop(self) -> dict[str, Any]:
        with self._lock:
            self._cancel_event.set()
            if self.state["is_running"]:
                self.state["current_task"] = "Interrompendo análise de estratégias..."
                return {"status": "stopping", "message": "Solicitação de parada enviada."}
            return {"status": "idle", "message": "Nenhuma análise de estratégias em andamento."}

    # ------------------------------------------------------------------
    # Helpers rápidos de consulta SQLite (sempre indexados via route / origin+dest)
    # ------------------------------------------------------------------
    @staticmethod
    def _has_db_jump_path(
        origin: str,
        dest_airports: list[str],
        existing_routes: set[str],
        max_jumps: int,
    ) -> bool:
        """Verifica em <0.1ms (BFS no grafo de rotas existentes) se há ao menos 1 caminho com 1..max_jumps saltos no banco."""
        orig = origin.upper()
        targets = {a.upper() for a in dest_airports}
        adj: dict[str, set[str]] = {}
        for r in existing_routes:
            parts = r.split("-")
            if len(parts) == 2 and parts[0] != parts[1]:
                adj.setdefault(parts[0], set()).add(parts[1])

        frontier: list[tuple[str, int]] = [(orig, 0)]
        visited_depth: dict[str, int] = {orig: 0}
        while frontier:
            node, depth = frontier.pop(0)
            if depth >= max_jumps + 1:
                continue
            for nxt in adj.get(node, ()):
                if same_metro_area(node, nxt):
                    continue
                next_depth = depth + 1
                # Precisa de pelo menos 1 salto (depth >= 1 antes de chegar ao destino -> next_depth >= 2)
                if nxt in targets and next_depth >= 2:
                    return True
                if next_depth <= max_jumps and nxt not in targets:
                    if nxt not in visited_depth or next_depth < visited_depth[nxt]:
                        visited_depth[nxt] = next_depth
                        frontier.append((nxt, next_depth))
        return False

    def _get_existing_routes(self) -> set[str]:
        """Retorna em poucos milissegundos (via idx_route) todas as rotas 'ORIG-DEST' presentes no SQLite."""
        try:
            with self.history_engine._get_connection() as conn:
                rows = conn.execute("SELECT DISTINCT route FROM flight_records").fetchall()
                return {str(r[0]).upper() for r in rows if r and r[0]}
        except Exception:
            return set()

    def _query_leg_db(
        self,
        origin: str,
        dest: str,
        trip_type: str,
        search_cfg: dict[str, Any],
        target_ym: str | None = None,
        target_dep_date: str | None = None,
        date_window_days: int = 4,
        min_stay: int | None = None,
        max_stay: int | None = None,
        limit: int = 12,
        existing_routes: set[str] | None = None,
    ) -> list[dict[str, Any]]:
        """Busca rápida e indexada (via idx_orig_dest_trip_pax_price) de uma perna no SQLite."""
        orig = origin.upper()
        dest_airports = expand_destination_airports(dest)
        if not dest_airports:
            return []

        if existing_routes is not None:
            dest_airports = [d for d in dest_airports if f"{orig}-{d}" in existing_routes]
            if not dest_airports:
                return []

        adults = max(1, int(search_cfg.get("adults", 1) or 1))
        children = max(0, int(search_cfg.get("children", 0) or 0))
        max_stops = search_cfg.get("max_stops")

        dest_ph = ", ".join(["?"] * len(dest_airports))
        base_where = ["origin = ?", f"destination IN ({dest_ph})", "trip_type = ?", "price > 0"]
        base_params: list[Any] = [orig, *dest_airports, trip_type]

        if target_dep_date:
            try:
                dt = parse_date(target_dep_date)
                d_lo = format_iso_date(dt - timedelta(days=date_window_days))
                d_hi = format_iso_date(dt + timedelta(days=date_window_days))
                base_where.append("departure_date >= ?")
                base_where.append("departure_date <= ?")
                base_params.extend([d_lo, d_hi])
            except Exception:
                pass
        elif target_ym:
            base_where.append("departure_date >= ?")
            base_where.append("departure_date <= ?")
            base_params.extend([f"{target_ym}-01", f"{target_ym}-31"])

        if max_stops is not None:
            base_where.append("stops <= ?")
            base_params.append(int(max_stops))

        with self.history_engine._get_connection() as conn:
            cursor = conn.cursor()
            tiers = [
                ([*base_where, "adults = ?", "children = ?"], [*base_params, adults, children]),
                ([*base_where, "adults = ?"], [*base_params, adults]),
            ]
            rows = []
            for t_where, t_params in tiers:
                cursor.execute(
                    f"""
                    SELECT * FROM flight_records
                    WHERE {' AND '.join(t_where)}
                    ORDER BY price ASC
                    LIMIT ?
                    """,
                    [*t_params, max(20, limit * 3)],
                )
                rows = cursor.fetchall()
                if rows:
                    break

        out: list[dict[str, Any]] = []
        seen: set[tuple[Any, ...]] = set()
        for r in rows:
            item = dict(r)
            dep = item.get("departure_date") or ""
            ret = item.get("return_date")
            if trip_type == "round-trip" and ret and min_stay is not None and max_stay is not None:
                try:
                    stay = (parse_date(ret) - parse_date(dep)).days
                    if stay < max(1, min_stay - 3) or stay > max_stay + 4:
                        continue
                except Exception:
                    pass
            key = (item.get("origin"), item.get("destination"), dep, ret or "", round(float(item.get("price") or 0)), item.get("provider"))
            if key in seen:
                continue
            seen.add(key)
            out.append(item)
            if len(out) >= limit:
                break
        return out

    def _search_leg_live(
        self,
        origin: str,
        dest: str,
        dep_date: str,
        ret_date: str | None,
        search_cfg: dict[str, Any],
        cancel_ev: threading.Event | None = None,
    ) -> list[dict[str, Any]]:
        """Consulta uma perna ao vivo nos provedores ativos (Google Flights + Kiwi), sanitiza e salva no SQLite."""
        ev = cancel_ev or self._cancel_event
        if ev.is_set() or origin.upper() == dest.upper():
            return []

        provs = [self.flight_provider, self.kiwi_provider]
        adults = max(1, int(search_cfg.get("adults", 1) or 1))
        children = max(0, int(search_cfg.get("children", 0) or 0))
        infants = max(0, int(search_cfg.get("infants_on_lap", 0) or 0))
        carry_on = max(0, int(search_cfg.get("carry_on_bags", 0) or 0))
        checked = max(0, int(search_cfg.get("checked_bags", 0) or 0))
        currency = (search_cfg.get("currency") or "BRL").upper()
        seat_type = search_cfg.get("seat_type") or "economy"
        max_stops = search_cfg.get("max_stops")

        collected: list[FlightOffer] = []

        def _call(p: Any) -> list[FlightOffer]:
            if ev.is_set():
                return []
            try:
                return p.search(
                    origin=origin.upper(),
                    destination=dest.upper(),
                    departure_date=dep_date,
                    return_date=ret_date,
                    adults=adults,
                    children=children,
                    infants_on_lap=infants,
                    carry_on_bags=carry_on,
                    checked_bags=checked,
                    currency=currency,
                    seat_type=seat_type,
                    max_stops=max_stops,
                )
            except Exception as exc:
                logger.debug(f"[SmartRoutingLive] {p.name} {origin}->{dest} {dep_date}: {exc}")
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

        if valid and currency == "BRL":
            try:
                self.history_engine.save_offers(valid, min_discount_pct=15.0)
            except Exception as exc:
                logger.debug(f"[SmartRoutingLive] Aviso ao gravar perna: {exc}")

        dicts: list[dict[str, Any]] = []
        for o in valid:
            dicts.append({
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
                "found_at": o.found_at,
            })
        dicts.sort(key=lambda x: float(x["price"]))
        return dicts

    def _get_best_leg(
        self,
        origin: str,
        dest: str,
        trip_type: str,
        search_cfg: dict[str, Any],
        leg_cache: dict[tuple[Any, ...], dict[str, Any] | None],
        live_budget: list[int],
        fetch_live: bool,
        target_ym: str | None = None,
        target_dep_date: str | None = None,
        target_ret_date: str | None = None,
        date_window_days: int = 4,
        min_stay: int | None = None,
        max_stay: int | None = None,
        cancel_ev: threading.Event | None = None,
        existing_routes: set[str] | None = None,
    ) -> dict[str, Any] | None:
        """Retorna a melhor oferta validada para a perna, usando cache em memória -> SQLite -> Live."""
        cache_key = (origin.upper(), dest.upper(), trip_type, target_dep_date or target_ym or "", target_ret_date or "")
        if cache_key in leg_cache:
            cached = leg_cache[cache_key]
            return dict(cached) if cached else None

        pool = self._query_leg_db(
            origin=origin,
            dest=dest,
            trip_type=trip_type,
            search_cfg=search_cfg,
            target_ym=target_ym,
            target_dep_date=target_dep_date,
            date_window_days=date_window_days,
            min_stay=min_stay,
            max_stay=max_stay,
            limit=10,
            existing_routes=existing_routes,
        )

        # Fallback: se janela estreita (±4d) veio vazia no SQLite, tenta o mês inteiro antes de ir à rede
        if not pool and target_dep_date and len(target_dep_date) >= 7:
            pool = self._query_leg_db(
                origin=origin,
                dest=dest,
                trip_type=trip_type,
                search_cfg=search_cfg,
                target_ym=target_dep_date[:7],
                min_stay=min_stay,
                max_stay=max_stay,
                limit=8,
                existing_routes=existing_routes,
            )

        if not pool and fetch_live and live_budget[0] > 0 and target_dep_date:
            live_budget[0] -= 1
            live_res = self._search_leg_live(
                origin=origin,
                dest=dest,
                dep_date=target_dep_date,
                ret_date=target_ret_date if trip_type == "round-trip" else None,
                search_cfg=search_cfg,
                cancel_ev=cancel_ev,
            )
            pool.extend(live_res)

        if not pool:
            leg_cache[cache_key] = None
            return None

        validated_pool: list[dict[str, Any]] = []
        for raw in pool:
            item = dict(raw)
            validate_and_enrich_flight(item, search_cfg, fallback_origin=origin.upper(), fallback_dest=dest.upper())
            if item.get("data_validated") and float(item.get("price") or 0) > 0:
                score, ppp = compute_smart_score(item)
                item["smart_score"] = score
                item["price_per_person"] = ppp
                validated_pool.append(item)

        if not validated_pool:
            leg_cache[cache_key] = None
            return None

        best = min(validated_pool, key=lambda x: (float(x["price"]), int(x.get("duration_minutes") or 9999)))
        leg_cache[cache_key] = best
        return dict(best)

    @staticmethod
    def _next_leg_dates(
        prev_dep: str,
        prev_ret: str | None,
        trip_type: str,
        buffer_days: int,
    ) -> tuple[str, str | None]:
        """Calcula datas seguras da perna seguinte mantendo a ida depois e a volta antes do bilhete anterior."""
        dep_dt = parse_date(prev_dep)
        if trip_type == "one-way" or not prev_ret:
            return format_iso_date(dep_dt + timedelta(days=buffer_days)), None

        ret_dt = parse_date(prev_ret)
        total_span = (ret_dt - dep_dt).days
        eff_buf = buffer_days
        # Se a estadia for curta demais para o buffer (ex: 2º ou 3º salto), reduz automaticamente para manter janela válida
        while eff_buf > 0 and total_span - (2 * eff_buf) < 1:
            eff_buf -= 1

        next_dep = dep_dt + timedelta(days=eff_buf)
        next_ret = ret_dt - timedelta(days=eff_buf)
        if next_ret <= next_dep:
            next_ret = next_dep + timedelta(days=1)
        return format_iso_date(next_dep), format_iso_date(next_ret)

    @staticmethod
    def _compute_strategy_score(
        savings_pct: float,
        jumps: int,
        total_duration_min: int,
        buffer_days: int,
        is_cheaper: bool,
    ) -> int:
        """Nota 0..100 ponderando economia real, praticidade (menos saltos), tempo total e folga."""
        if is_cheaper:
            savings_pts = min(100.0, 45.0 + max(0.0, savings_pct) * 1.65)
        else:
            savings_pts = max(10.0, 35.0 + savings_pct * 1.2)

        jump_pts = {1: 95.0, 2: 72.0, 3: 50.0}.get(jumps, 45.0)
        buffer_pts = 95.0 if buffer_days >= 1 else 68.0

        if total_duration_min <= 0:
            dur_pts = 65.0
        elif total_duration_min <= 900:
            dur_pts = 95.0
        elif total_duration_min >= 2400:
            dur_pts = 30.0
        else:
            dur_pts = 95.0 - ((total_duration_min - 900) / (2400 - 900)) * 65.0

        score = round(savings_pts * 0.58 + jump_pts * 0.22 + dur_pts * 0.12 + buffer_pts * 0.08)
        return max(1, min(100, int(score)))

    def _build_strategy_payload(
        self,
        origin: str,
        destination: str,
        year_month: str,
        trip_type: str,
        legs: list[dict[str, Any]],
        baseline_flight: dict[str, Any] | None,
        search_cfg: dict[str, Any],
        sr_cfg: dict[str, Any],
        currency: str = "BRL",
        fx_rate: float = 1.0,
    ) -> dict[str, Any]:
        """Monta o objeto padronizado de uma estratégia com N saltos (legs[0..k]), links e dicas."""
        jumps = max(1, len(legs) - 1)
        hubs = [leg["destination"] for leg in legs[:-1]]
        path_nodes = [legs[0]["origin"], *hubs, legs[-1]["destination"]]
        path_label = " ➔ ".join(path_nodes)

        # Converte preços se currency != BRL
        scaled_legs: list[dict[str, Any]] = []
        total_price_brl = 0.0
        total_price = 0.0
        total_duration = 0
        total_air_stops = 0
        ground_tips: list[dict[str, Any]] = []

        for idx, raw_leg in enumerate(legs):
            leg = dict(raw_leg)
            p_raw = float(leg.get("price") or 0.0)
            orig_curr = (leg.get("currency") or "BRL").upper()
            if orig_curr == "BRL" and currency != "BRL" and fx_rate > 0:
                leg_brl = round(p_raw, 2)
                leg_shown = round(p_raw / fx_rate, 2)
                leg["price"] = leg_shown
                leg["price_brl"] = leg_brl
                leg["currency"] = currency
            elif orig_curr != "BRL" and fx_rate > 0:
                leg_shown = round(p_raw, 2)
                leg_brl = round(p_raw * fx_rate, 2)
                leg["price"] = leg_shown
                leg["price_brl"] = leg_brl
            else:
                leg_shown = round(p_raw, 2)
                leg_brl = leg_shown
                leg["price"] = leg_shown
                leg["price_brl"] = leg_brl

            total_price_brl += leg_brl
            total_price += leg_shown
            total_duration += int(leg.get("duration_minutes") or 0)
            total_air_stops += int(leg.get("stops") or 0)

            tip = get_ground_tip(leg["origin"], leg["destination"]) if sr_cfg.get("include_ground_tips", True) else None
            if tip:
                leg["ground_alternative"] = tip
                ground_tips.append({
                    "leg_index": idx + 1,
                    "from": leg["origin"],
                    "to": leg["destination"],
                    **tip,
                })
            scaled_legs.append(leg)

        total_price = round(total_price, 2)
        total_price_brl = round(total_price_brl, 2)

        baseline_price: float | None = None
        baseline_price_brl: float | None = None
        baseline_out: dict[str, Any] | None = None
        if baseline_flight and float(baseline_flight.get("price") or 0) > 0:
            baseline_out = dict(baseline_flight)
            bp_raw = float(baseline_out["price"])
            b_curr = (baseline_out.get("currency") or "BRL").upper()
            if b_curr == "BRL" and currency != "BRL" and fx_rate > 0:
                baseline_price_brl = round(bp_raw, 2)
                baseline_price = round(bp_raw / fx_rate, 2)
                baseline_out["price"] = baseline_price
                baseline_out["price_brl"] = baseline_price_brl
                baseline_out["currency"] = currency
            else:
                baseline_price = round(bp_raw, 2)
                baseline_price_brl = round(bp_raw * fx_rate, 2) if b_curr != "BRL" else baseline_price
                baseline_out["price_brl"] = baseline_price_brl

        net_savings = round(baseline_price - total_price, 2) if baseline_price is not None else 0.0
        net_savings_brl = round(baseline_price_brl - total_price_brl, 2) if baseline_price_brl is not None else 0.0
        savings_pct = (
            round((net_savings / baseline_price) * 100.0, 1)
            if baseline_price and baseline_price > 0
            else 0.0
        )
        is_cheaper = bool(baseline_price is not None and total_price < baseline_price)
        meets_threshold = bool(
            is_cheaper
            and net_savings_brl >= float(sr_cfg.get("min_savings_amount", 150.0))
            and savings_pct >= float(sr_cfg.get("min_savings_pct", 5.0))
        )

        # Classifica o tipo inteligente da estratégia
        orig_reg = get_region(origin)
        first_hub_reg = get_region(hubs[0]) if hubs else ""
        if jumps == 1:
            strategy_type = "positioning_jump" if (first_hub_reg == orig_reg and orig_reg == "BR") else "hub_jump"
        else:
            strategy_type = "positioning_multi_jump" if (first_hub_reg == orig_reg and orig_reg == "BR") else "multi_jump"

        strategy_labels = {
            "hub_jump": "Salto via Hub (1 Salto)",
            "positioning_jump": "Posicionamento + Voo (1 Salto)",
            "multi_jump": f"Cadeia Inteligente ({jumps} Saltos)",
            "positioning_multi_jump": f"Posicionamento + Hubs ({jumps} Saltos)",
        }

        # Constrói links Multi-City cobrindo a ida completa (e volta para referência)
        multicity_legs: list[tuple[str, str, str]] = [
            (lg["origin"], lg["destination"], lg["departure_date"]) for lg in scaled_legs
        ]
        if trip_type == "round-trip":
            for lg in reversed(scaled_legs):
                if lg.get("return_date"):
                    multicity_legs.append((lg["destination"], lg["origin"], lg["return_date"]))

        adults = max(1, int(search_cfg.get("adults", 1) or 1))
        children = max(0, int(search_cfg.get("children", 0) or 0))
        infants = max(0, int(search_cfg.get("infants_on_lap", 0) or 0))
        carry = max(0, int(search_cfg.get("carry_on_bags", 0) or 0))
        checked = max(0, int(search_cfg.get("checked_bags", 0) or 0))
        seat = search_cfg.get("seat_type", "economy")
        max_stops = search_cfg.get("max_stops")

        google_mc = FlightUrlBuilder.google_multicity(
            multicity_legs[:6],
            adults=adults, children=children, infants_on_lap=infants,
            carry_on_bags=carry, checked_bags=checked, seat_type=seat,
            currency=currency, max_stops=max_stops,
        )
        kayak_mc = FlightUrlBuilder.kayak_multicity(
            multicity_legs[:6],
            adults=adults, children=children, infants_on_lap=infants,
            carry_on_bags=carry, checked_bags=checked, seat_type=seat,
            max_stops=max_stops,
        )

        buf_days = int(sr_cfg.get("transfer_buffer_days", 1))
        score = self._compute_strategy_score(savings_pct, jumps, total_duration, buf_days, is_cheaper)
        total_pax = max(1, adults + children)

        return {
            "id": f"{origin}-{'-'.join(hubs)}-{destination}-{year_month}-{jumps}",
            "origin": origin.upper(),
            "destination": destination.upper(),
            "hub": hubs[0] if hubs else "",
            "hubs": hubs,
            "path_nodes": path_nodes,
            "path_label": path_label,
            "jumps": jumps,
            "tickets_count": len(scaled_legs),
            "strategy_type": strategy_type,
            "strategy_label": strategy_labels.get(strategy_type, f"{jumps} Salto(s)"),
            "year_month": year_month,
            "month_name": format_month_name(year_month),
            "trip_type": trip_type,
            "departure_date": scaled_legs[0].get("departure_date"),
            "return_date": scaled_legs[0].get("return_date"),
            "transfer_buffer_days": buf_days,
            "currency": currency,
            "combo_total_price": total_price,
            "total_price": total_price,
            "total_price_brl": total_price_brl,
            "price_per_person": round(total_price / total_pax, 2),
            "baseline_price": baseline_price,
            "baseline_price_brl": baseline_price_brl,
            "baseline_flight": baseline_out,
            "net_savings": net_savings,
            "net_savings_brl": net_savings_brl,
            "savings_pct": savings_pct,
            "is_cheaper_than_direct": is_cheaper,
            "meets_savings_threshold": meets_threshold,
            "total_duration_minutes": total_duration,
            "total_stops": total_air_stops + jumps,
            "smart_score": score,
            "adults": adults,
            "children": children,
            "legs": scaled_legs,
            # Compatibilidade retroativa com componentes que esperam leg1 / leg2
            "leg1": scaled_legs[0] if len(scaled_legs) >= 1 else None,
            "leg2": scaled_legs[1] if len(scaled_legs) >= 2 else None,
            "ground_tips": ground_tips,
            "google_multicity_link": google_mc,
            "kayak_multicity_link": kayak_mc,
            "found_at": datetime.now().isoformat(),
        }

    # ------------------------------------------------------------------
    # Motor Recursivo Multi-Salto (1..max_jumps) para uma janela (origin, dest, month)
    # ------------------------------------------------------------------
    def discover_strategies_for_window(
        self,
        origin: str,
        destination: str,
        dep_date: str,
        ret_date: str | None,
        trip_type: str,
        search_cfg: dict[str, Any],
        sr_cfg: dict[str, Any],
        configured_dests: list[str],
        baseline_flight: dict[str, Any] | None,
        leg_cache: dict[tuple[Any, ...], dict[str, Any] | None],
        live_budget: list[int],
        fetch_live: bool = False,
        currency: str = "BRL",
        fx_rate: float = 1.0,
        cancel_ev: threading.Event | None = None,
        existing_routes: set[str] | None = None,
    ) -> list[dict[str, Any]]:
        """
        Executa busca em profundidade com poda (branch-and-bound) de 1 até max_jumps saltos
        para uma rota e janela específica.
        """
        ev = cancel_ev or self._cancel_event
        orig = origin.upper()
        dst = destination.upper()
        if orig == dst or ev.is_set():
            return []

        max_jumps = int(sr_cfg.get("max_jumps", 1))
        buf_days = int(sr_cfg.get("transfer_buffer_days", 1))
        max_hubs = int(sr_cfg.get("max_hubs_per_hop", 4))
        pref_hubs = list(sr_cfg.get("preferred_hubs") or [])
        include_pos = bool(sr_cfg.get("include_positioning", True))

        ym = dep_date[:7] if dep_date and len(dep_date) >= 7 else datetime.now().strftime("%Y-%m")
        baseline_price_brl = float(baseline_flight["price"]) if (baseline_flight and baseline_flight.get("price")) else None

        # Piso móvel para poda: começa com pequena tolerância acima do direto (permite exibir também quase-empates quando útil)
        prune_cap_brl = (baseline_price_brl * 1.12) if baseline_price_brl else None
        best_found_brl = baseline_price_brl

        # Calcula estadia aproximada para ajudar queries no SQLite
        stay_days: int | None = None
        if trip_type == "round-trip" and dep_date and ret_date:
            try:
                stay_days = max(1, (parse_date(ret_date) - parse_date(dep_date)).days)
            except Exception:
                stay_days = None

        discovered: list[dict[str, Any]] = []
        seen_paths: set[tuple[str, ...]] = set()

        def _dfs(
            curr_node: str,
            curr_dep: str,
            curr_ret: str | None,
            legs_so_far: list[dict[str, Any]],
            cost_so_far_brl: float,
            visited: set[str],
            depth: int,
        ):
            nonlocal best_found_brl, prune_cap_brl
            if ev.is_set() or depth >= max_jumps:
                return

            # Seleciona candidatos inteligentes para este salto
            # No 2º/3º salto reduz largura de ramificação para manter performance excelente
            branch_limit = max_hubs if depth == 0 else max(2, min(3, max_hubs - 1))
            candidates = select_candidate_hubs(
                current=curr_node,
                final_dest=dst,
                visited=visited,
                configured_dests=configured_dests,
                preferred_hubs=pref_hubs,
                hop_depth=depth,
                max_jumps=max_jumps,
                include_positioning=include_pos,
                max_candidates=branch_limit * 2,
            )

            # Pré-ordena candidatos pelo menor preço já existente no SQLite naquele mês (inteligência data-driven!)
            hub_legs: list[tuple[float, str, dict[str, Any]]] = []
            unseen_hubs: list[str] = []

            for hub in candidates:
                if ev.is_set():
                    break
                # Checa primeiro apenas no banco (sem gastar budget live)
                db_leg = self._get_best_leg(
                    origin=curr_node,
                    dest=hub,
                    trip_type=trip_type,
                    search_cfg=search_cfg,
                    leg_cache=leg_cache,
                    live_budget=[0],  # somente DB nesta pré-triagem
                    fetch_live=False,
                    target_ym=curr_dep[:7],
                    target_dep_date=curr_dep,
                    target_ret_date=curr_ret,
                    date_window_days=5 if depth == 0 else 3,
                    min_stay=max(1, (stay_days or 7) - 3) if trip_type == "round-trip" else None,
                    max_stay=((stay_days or 12) + 3) if trip_type == "round-trip" else None,
                    cancel_ev=ev,
                    existing_routes=existing_routes,
                )
                if db_leg:
                    hub_legs.append((float(db_leg["price"]), hub, db_leg))
                else:
                    unseen_hubs.append(hub)

            hub_legs.sort(key=lambda x: x[0])
            selected_hubs: list[tuple[str, dict[str, Any] | None]] = [(h, lg) for _, h, lg in hub_legs[:branch_limit]]

            # Se fetch_live=True e ainda faltam hubs para atingir branch_limit, busca os melhores candidatos sem histórico
            if fetch_live and len(selected_hubs) < branch_limit and live_budget[0] > 0:
                needed = branch_limit - len(selected_hubs)
                for uh in unseen_hubs[:needed]:
                    if ev.is_set() or live_budget[0] <= 0:
                        break
                    # Remove entrada None colocada na pré-triagem apenas-DB
                    ck = (curr_node.upper(), uh.upper(), trip_type, curr_dep, curr_ret or "")
                    leg_cache.pop(ck, None)
                    live_leg = self._get_best_leg(
                        origin=curr_node,
                        dest=uh,
                        trip_type=trip_type,
                        search_cfg=search_cfg,
                        leg_cache=leg_cache,
                        live_budget=live_budget,
                        fetch_live=True,
                        target_ym=curr_dep[:7],
                        target_dep_date=curr_dep,
                        target_ret_date=curr_ret,
                        date_window_days=4,
                        cancel_ev=ev,
                        existing_routes=existing_routes,
                    )
                    if live_leg:
                        selected_hubs.append((uh, live_leg))

            for hub, leg_to_hub in selected_hubs:
                if ev.is_set() or not leg_to_hub:
                    continue

                leg_price = float(leg_to_hub["price"])
                new_cost = cost_so_far_brl + leg_price

                # Poda financeira: se já ultrapassou o teto útil sem nem incluir o trecho final, corta o ramo!
                if prune_cap_brl is not None and new_cost >= prune_cap_brl:
                    continue

                # Datas sincronizadas da próxima perna a partir da perna real escolhida
                eff_dep = leg_to_hub.get("departure_date") or curr_dep
                eff_ret = leg_to_hub.get("return_date") if trip_type == "round-trip" else None
                next_dep, next_ret = self._next_leg_dates(eff_dep, eff_ret, trip_type, buf_days)

                # 1) Tenta fechar o caminho direto do hub atual até o destino final (depth + 1 saltos!)
                final_leg = self._get_best_leg(
                    origin=hub,
                    dest=dst,
                    trip_type=trip_type,
                    search_cfg=search_cfg,
                    leg_cache=leg_cache,
                    live_budget=live_budget,
                    fetch_live=fetch_live,
                    target_ym=next_dep[:7],
                    target_dep_date=next_dep,
                    target_ret_date=next_ret,
                    date_window_days=3,
                    cancel_ev=ev,
                    existing_routes=existing_routes,
                )
                if final_leg:
                    full_legs = [*legs_so_far, leg_to_hub, final_leg]
                    path_key = tuple([lg["origin"] for lg in full_legs] + [full_legs[-1]["destination"]])
                    if path_key not in seen_paths:
                        seen_paths.add(path_key)
                        total_brl = new_cost + float(final_leg["price"])
                        strat = self._build_strategy_payload(
                            origin=orig,
                            destination=dst,
                            year_month=ym,
                            trip_type=trip_type,
                            legs=full_legs,
                            baseline_flight=baseline_flight,
                            search_cfg=search_cfg,
                            sr_cfg=sr_cfg,
                            currency=currency,
                            fx_rate=fx_rate,
                        )
                        discovered.append(strat)
                        if best_found_brl is None or total_brl < best_found_brl:
                            best_found_brl = total_brl
                            if baseline_price_brl:
                                prune_cap_brl = min(prune_cap_brl or total_brl * 1.12, max(total_brl * 1.15, baseline_price_brl * 1.05))

                # 2) Se max_jumps permitir mais saltos e o custo parcial ainda for promissor frente ao direto, aprofunda!
                if depth + 1 < max_jumps:
                    ref_cap = baseline_price_brl or best_found_brl
                    deeper_cap = (ref_cap * 0.96) if ref_cap else None
                    if deeper_cap is None or new_cost < deeper_cap:
                        _dfs(
                            curr_node=hub,
                            curr_dep=next_dep,
                            curr_ret=next_ret,
                            legs_so_far=[*legs_so_far, leg_to_hub],
                            cost_so_far_brl=new_cost,
                            visited=visited | {hub},
                            depth=depth + 1,
                        )

        _dfs(
            curr_node=orig,
            curr_dep=dep_date,
            curr_ret=ret_date,
            legs_so_far=[],
            cost_so_far_brl=0.0,
            visited={orig},
            depth=0,
        )

        # Ordena privilegiando maior economia real e menor preço total
        discovered.sort(
            key=lambda s: (
                0 if s["is_cheaper_than_direct"] else 1,
                -float(s["net_savings_brl"]),
                float(s["total_price_brl"]),
                int(s["jumps"]),
            )
        )
        return discovered

    # ------------------------------------------------------------------
    # Varredura Inteligente 18 Meses para Destinos Configurados
    # ------------------------------------------------------------------
    def _get_cached_monthly_stats(
        self,
        orig: str,
        dst: str,
        trip_type: str,
        adults: int,
        children: int,
        airports: list[str],
        monthly_cache: dict[tuple[Any, ...], dict[str, Any]],
        existing_routes: set[str] | None = None,
    ) -> dict[str, Any]:
        key = (orig.upper(), dst.upper(), trip_type, adults, children)
        if key in monthly_cache:
            return monthly_cache[key]
        if existing_routes is not None:
            if not any(f"{orig.upper()}-{a.upper()}" in existing_routes for a in airports):
                empty = {"best_month": None, "months": []}
                monthly_cache[key] = empty
                return empty
        res = self.history_engine.get_monthly_stats(
            orig, dst, trip_type=trip_type, adults=adults, children=children, destinations=airports
        )
        monthly_cache[key] = res
        return res

    def _rank_promising_months_18m(
        self,
        origin: str,
        dest_item: dict[str, Any],
        configured_dests: list[str],
        search_cfg: dict[str, Any],
        sr_cfg: dict[str, Any],
        monthly_cache: dict[tuple[Any, ...], dict[str, Any]] | None = None,
        existing_routes: set[str] | None = None,
        need_gap_ranking: bool = True,
        months_ahead: int = 18,
    ) -> list[dict[str, Any]]:
        """
        Constrói a grade COMPLETA dos próximos N meses (padrão 18 meses), mesclando dados reais do banco
        com janelas amostrais para todos os meses ainda descobertos (corrige o bug de trazer apenas 4 meses!).
        """
        orig = origin.upper()
        dst = (dest_item.get("code") or "").upper()
        trip_type = dest_item.get("trip_type") or search_cfg.get("default_trip_type", "round-trip")
        adults = max(1, int(search_cfg.get("adults", 1) or 1))
        children = max(0, int(search_cfg.get("children", 0) or 0))
        min_stay = int(dest_item.get("min_stay_days") or search_cfg.get("default_min_stay_days", 7))
        max_stay = int(dest_item.get("max_stay_days") or search_cfg.get("default_max_stay_days", 12))
        mid_stay = (min_stay + max_stay) // 2
        airports = expand_destination_airports(dst, dest_item.get("alt_airports"))
        m_cache = monthly_cache if monthly_cache is not None else {}

        monthly = self._get_cached_monthly_stats(
            orig, dst, trip_type, adults, children, airports, m_cache, existing_routes=existing_routes
        )
        db_months_by_ym = {
            m["year_month"]: m
            for m in (monthly.get("months") or [])
            if m.get("year_month")
        }

        # Sempre garante todos os meses do horizonte solicitado (padrão 18 meses!)
        horizon = max(1, min(18, int(months_ahead or 18)))
        sample_dates = generate_monthly_sample_dates(months_ahead=horizon, samples_per_month=1)
        sample_by_ym = {d[:7]: d for d in sample_dates}

        months: list[dict[str, Any]] = []
        for ym in generate_18_month_keys(horizon):
            if ym in db_months_by_ym:
                months.append(db_months_by_ym[ym])
            elif ym in sample_by_ym:
                d_str = sample_by_ym[ym]
                ret_str = format_iso_date(parse_date(d_str) + timedelta(days=mid_stay)) if trip_type == "round-trip" else None
                months.append({
                    "year_month": ym,
                    "month_name": format_month_name(ym),
                    "min_price": None,
                    "cheapest_date": d_str,
                    "cheapest_return_date": ret_str,
                })

        # Pré-carrega preços mensais dos hubs candidatos no SQLite (com cache compartilhado!) quando precisar rankear gap
        hub_month_min: dict[str, dict[str, float]] = {}
        if need_gap_ranking:
            cand_hubs = select_candidate_hubs(
                current=orig,
                final_dest=dst,
                visited={orig},
                configured_dests=configured_dests,
                preferred_hubs=list(sr_cfg.get("preferred_hubs") or []),
                hop_depth=0,
                max_jumps=int(sr_cfg.get("max_jumps", 1)),
                include_positioning=bool(sr_cfg.get("include_positioning", True)),
                max_candidates=6,
            )
            for h in cand_hubs:
                hm = self._get_cached_monthly_stats(
                    orig, h, trip_type, adults, children, expand_destination_airports(h), m_cache,
                    existing_routes=existing_routes,
                )
                hub_month_min[h] = {
                    m["year_month"]: float(m["min_price"])
                    for m in (hm.get("months") or [])
                    if m.get("min_price")
                }

        windows: list[dict[str, Any]] = []
        today_ym = datetime.now().strftime("%Y-%m")
        for m in months:
            ym = m.get("year_month") or ""
            if not ym or ym < today_ym:
                continue
            dep_str = m.get("cheapest_date") or f"{ym}-15"
            ret_str = m.get("cheapest_return_date")
            if trip_type == "round-trip" and not ret_str:
                try:
                    ret_str = format_iso_date(parse_date(dep_str) + timedelta(days=mid_stay))
                except Exception:
                    ret_str = None

            direct_min = float(m["min_price"]) if m.get("min_price") else None
            # Calcula maior folga financeira (direct_min - hub_min) nesse mês
            best_gap = 0.0
            best_gap_hub = None
            if direct_min:
                for h, m_map in hub_month_min.items():
                    hp = m_map.get(ym)
                    if hp and (direct_min - hp) > best_gap:
                        best_gap = direct_min - hp
                        best_gap_hub = h

            baseline_flight = None
            if direct_min and dep_str:
                baseline_flight = {
                    "origin": m.get("origin") or orig,
                    "destination": m.get("destination") or dst,
                    "departure_date": dep_str,
                    "return_date": ret_str,
                    "trip_type": trip_type,
                    "price": direct_min,
                    "currency": search_cfg.get("currency", "BRL"),
                    "airlines": m.get("cheapest_airline") or "N/A",
                    "stops": 1,
                    "duration_minutes": 0,
                    "adults": adults,
                    "children": children,
                    "carry_on_bags": search_cfg.get("carry_on_bags", 0),
                    "checked_bags": search_cfg.get("checked_bags", 0),
                    "seat_type": search_cfg.get("seat_type", "economy"),
                    "provider": m.get("cheapest_provider") or "Google Flights",
                    "deep_link": m.get("deep_link"),
                }
                validate_and_enrich_flight(baseline_flight, search_cfg, fallback_origin=orig, fallback_dest=dst)

            windows.append({
                "year_month": ym,
                "dep_date": dep_str,
                "ret_date": ret_str,
                "trip_type": trip_type,
                "direct_min": direct_min,
                "potential_gap": round(best_gap, 2),
                "best_gap_hub": best_gap_hub,
                "baseline_flight": baseline_flight,
            })

        return windows

    def run_configured_18m_scan(
        self,
        cfg: dict[str, Any],
        origins_override: list[str] | None = None,
        destinations_override: list[str] | None = None,
        max_jumps_override: int | None = None,
        transfer_buffer_override: int | None = None,
        preferred_hubs_override: list[str] | None = None,
        fetch_live: bool = False,
        progress_callback: Any = None,
        external_cancel_event: threading.Event | None = None,
        months_ahead: int = 18,
        search_overrides: dict[str, Any] | None = None,
        target_year_month: str | None = None,
    ) -> list[dict[str, Any]]:
        """
        Executa a análise inteligente de Estratégias & Jumps (1..N saltos, padrão 1)
        para os destinos configurados ao longo dos próximos N meses (padrão 18 meses),
        respeitando personalizações individuais de cada rota e persistindo no SQLite/Turso.
        """
        search_cfg = dict(cfg.get("search", {}))
        if isinstance(search_overrides, dict):
            for k, v in search_overrides.items():
                if v is not None:
                    search_cfg[k] = v

        sr_cfg = normalize_smart_routing_config(search_cfg.get("smart_routing"))
        if max_jumps_override is not None:
            sr_cfg["max_jumps"] = max(1, min(3, int(max_jumps_override)))
        if transfer_buffer_override is not None:
            sr_cfg["transfer_buffer_days"] = max(0, min(4, int(transfer_buffer_override)))
        if preferred_hubs_override is not None:
            sr_cfg["preferred_hubs"] = [
                c.strip().upper() for c in preferred_hubs_override if c and IATA_RE.match(c.strip().upper())
            ]
        horizon_months = max(1, min(18, int(months_ahead or 18)))
        clean_target_ym = (
            target_year_month.strip()
            if isinstance(target_year_month, str) and re.match(r"^\d{4}-\d{2}$", target_year_month.strip())
            else None
        )

        all_dest_items = list(search_cfg.get("destinations") or [])
        configured_codes = [str(d.get("code", "")).upper() for d in all_dest_items if d.get("code")]

        if destinations_override:
            wanted = [c.strip().upper() for c in destinations_override if c and IATA_RE.match(c.strip().upper())]
            wanted_set = set(wanted)
            target_dests = [d for d in all_dest_items if str(d.get("code", "")).upper() in wanted_set]
            present = {str(d.get("code", "")).upper() for d in target_dests}
            for code in wanted:
                if code not in present:
                    target_dests.append({
                        "code": code,
                        "name": code,
                        "trip_type": search_cfg.get("default_trip_type", "round-trip"),
                        "min_stay_days": search_cfg.get("default_min_stay_days", 7),
                        "max_stay_days": search_cfg.get("default_max_stay_days", 12),
                    })
        else:
            target_dests = all_dest_items

        default_origins = [
            o.strip().upper()
            for o in (origins_override or search_cfg.get("origins") or [search_cfg.get("origin", "GRU")])
            if o and o.strip() and o.strip().upper() != "ALL"
        ] or ["GRU"]

        cancel_ev = external_cancel_event or threading.Event()
        with self._lock:
            if external_cancel_event is None:
                self._cancel_event.set()
                self._cancel_event = cancel_ev
            self._run_seq += 1
            run_id = self._run_seq
            self.state.update({
                "is_running": True,
                "mode": "live_18m" if fetch_live else "db_18m",
                "max_jumps": sr_cfg["max_jumps"],
                "current_task": (
                    f"Analisando melhor estratégia para {format_month_name(clean_target_ym)}..."
                    if clean_target_ym
                    else f"Mapeando grade de {horizon_months} meses nos destinos selecionados..."
                ),
                "completed": 0,
                "total": max(1, len(default_origins) * len(target_dests)),
                "progress": 0.02,
                "strategies_found": 0,
                "cheaper_count": 0,
                "best_savings": 0.0,
                "error": None,
            })

        all_strategies: list[dict[str, Any]] = []
        leg_cache: dict[tuple[Any, ...], dict[str, Any] | None] = {}
        monthly_cache: dict[tuple[Any, ...], dict[str, Any]] = {}
        existing_routes = self._get_existing_routes()

        try:
            # Permite que cada rota monitorada tenha origens individuais se não houver override explícito
            pairs: list[tuple[str, dict[str, Any]]] = []
            for d in target_dests:
                d_code = str(d.get("code", "")).upper()
                route_origs = (
                    default_origins
                    if origins_override
                    else ([o.strip().upper() for o in (d.get("origins") or []) if o and o.strip()] or default_origins)
                )
                for o in route_origs:
                    if o != d_code:
                        pairs.append((o, d))

            total_pairs = max(1, len(pairs))
            # No modo live respeita o horizonte solicitado pelo usuário (até 18 meses!)
            max_months_live = min(horizon_months, max(int(sr_cfg.get("max_months_live", 12)), horizon_months if len(pairs) <= 3 else 12))

            for pair_idx, (orig, dest_item) in enumerate(pairs, start=1):
                if cancel_ev.is_set():
                    break

                dst_code = str(dest_item.get("code", "")).upper()
                dst_name = dest_item.get("name", dst_code)

                # Aplica overrides individuais da rota (ex.: max_jumps e preferred_hubs configurados para aquela rota!)
                route_sr_cfg = dict(sr_cfg)
                if max_jumps_override is None and dest_item.get("max_jumps"):
                    route_sr_cfg["max_jumps"] = max(1, min(3, int(dest_item["max_jumps"])))
                if preferred_hubs_override is None and dest_item.get("preferred_hubs"):
                    route_sr_cfg["preferred_hubs"] = [
                        c.strip().upper() for c in dest_item["preferred_hubs"] if c and IATA_RE.match(c.strip().upper())
                    ]

                # Otimização instantânea no modo banco: BFS no grafo de rotas existentes (<0.1ms)
                if not fetch_live:
                    dst_airports = expand_destination_airports(dst_code, dest_item.get("alt_airports"))
                    if not self._has_db_jump_path(orig, dst_airports, existing_routes, route_sr_cfg["max_jumps"]):
                        with self._lock:
                            if run_id == self._run_seq:
                                self.state["completed"] = pair_idx
                                self.state["progress"] = min(0.98, pair_idx / total_pairs)
                        continue

                windows = self._rank_promising_months_18m(
                    orig, dest_item, configured_codes, search_cfg, route_sr_cfg,
                    monthly_cache=monthly_cache,
                    existing_routes=existing_routes,
                    need_gap_ranking=fetch_live and not clean_target_ym,
                    months_ahead=max(horizon_months, 18) if clean_target_ym else horizon_months,
                )
                if clean_target_ym:
                    exact_w = [w for w in windows if w.get("year_month") == clean_target_ym]
                    if not exact_w:
                        # Monta janela sintética no meio do mês solicitado (ex.: quarta-feira dia 15)
                        y_num, m_num = map(int, clean_target_ym.split("-"))
                        sample_dt = datetime(y_num, m_num, 15)
                        min_stay = int(dest_item.get("min_stay_days") or search_cfg.get("default_min_stay_days", 7))
                        max_stay = int(dest_item.get("max_stay_days") or search_cfg.get("default_max_stay_days", 12))
                        stay = max(1, (min_stay + max_stay) // 2)
                        trip_t = dest_item.get("trip_type") or search_cfg.get("default_trip_type", "round-trip")
                        exact_w = [{
                            "year_month": clean_target_ym,
                            "departure_date": format_iso_date(sample_dt),
                            "return_date": format_iso_date(sample_dt + timedelta(days=stay)) if trip_t == "round-trip" else None,
                            "direct_min": None,
                            "potential_gap": 9999.0,
                        }]
                    windows = exact_w

                if not windows:
                    continue

                if clean_target_ym:
                    run_plan = [(w, fetch_live) for w in windows]
                elif fetch_live:
                    # Seleciona meses distribuídos ao longo de todo o horizonte (priorizando maior gap + cobertura mensal!)
                    by_priority = sorted(
                        windows,
                        key=lambda w: (
                            0 if w["direct_min"] is not None else 1,
                            -float(w["potential_gap"]),
                            w["year_month"],
                        ),
                    )
                    selected_w: list[dict[str, Any]] = []
                    seen_ym: set[str] = set()
                    for w in by_priority[:max_months_live]:
                        selected_w.append(w)
                        seen_ym.add(w["year_month"])
                    selected_w.sort(key=lambda w: w["year_month"])
                    db_only_w = [w for w in windows if w["year_month"] not in seen_ym]
                    run_plan = [(w, True) for w in selected_w] + [(w, False) for w in db_only_w]
                else:
                    run_plan = [(w, False) for w in windows]

                # Orçamento inteligente escalado ao horizonte escolhido (cobre 12–18 meses sem travar)
                dest_live_budget = [max(14, max_months_live * min(3, route_sr_cfg["max_hubs_per_hop"]) * route_sr_cfg["max_jumps"])] if fetch_live else [0]
                dest_strategies: list[dict[str, Any]] = []

                for w_idx, (win, allow_live_win) in enumerate(run_plan, start=1):
                    if cancel_ev.is_set():
                        break

                    with self._lock:
                        if run_id == self._run_seq:
                            frac = ((pair_idx - 1) + (w_idx / max(1, len(run_plan)))) / total_pairs
                            self.state["completed"] = pair_idx - 1
                            self.state["total"] = total_pairs
                            self.state["progress"] = min(0.98, frac)
                            self.state["current_task"] = (
                                f"{orig} ➔ {dst_code} ({dst_name}) · {format_month_name(win['year_month'])} "
                                f"[{w_idx}/{len(run_plan)} · até {route_sr_cfg['max_jumps']} salto(s)]"
                            )
                    if progress_callback:
                        progress_callback(pair_idx - 1, total_pairs)

                    # Se fetch_live e esse mês da grade 18M ainda não tem voo direto de referência, busca 1 referência direta!
                    baseline_f = win["baseline_flight"]
                    if baseline_f is None and allow_live_win and dest_live_budget[0] > 1:
                        baseline_f = self._get_best_leg(
                            origin=orig,
                            dest=dst_code,
                            trip_type=win["trip_type"],
                            search_cfg=search_cfg,
                            leg_cache=leg_cache,
                            live_budget=dest_live_budget,
                            fetch_live=True,
                            target_ym=win["year_month"],
                            target_dep_date=win["dep_date"],
                            target_ret_date=win["ret_date"],
                            date_window_days=5,
                            cancel_ev=cancel_ev,
                            existing_routes=existing_routes,
                        )

                    found = self.discover_strategies_for_window(
                        origin=orig,
                        destination=dst_code,
                        dep_date=win["dep_date"],
                        ret_date=win["ret_date"],
                        trip_type=win["trip_type"],
                        search_cfg=search_cfg,
                        sr_cfg=route_sr_cfg,
                        configured_dests=configured_codes,
                        baseline_flight=baseline_f,
                        leg_cache=leg_cache,
                        live_budget=dest_live_budget if allow_live_win else [0],
                        fetch_live=allow_live_win,
                        currency=(search_cfg.get("currency") or "BRL").upper(),
                        fx_rate=1.0,
                        cancel_ev=cancel_ev,
                        existing_routes=existing_routes,
                    )
                    if found:
                        # Mantém as top 4 estratégias por mês para manter foco e clareza
                        dest_strategies.extend(found[:4])

                if dest_strategies:
                    # Persiste no SQLite para acesso instantâneo no dashboard e detalhe do destino
                    try:
                        self.history_engine.save_smart_strategies(dest_strategies)
                    except Exception as exc:
                        logger.warning(f"[SmartRouting] Erro ao persistir estratégias de {orig}->{dst_code}: {exc}")
                    all_strategies.extend(dest_strategies)

                with self._lock:
                    if run_id == self._run_seq:
                        cheaper = [s for s in all_strategies if s.get("is_cheaper_than_direct")]
                        best_sav = max((float(s.get("net_savings_brl") or 0.0) for s in cheaper), default=0.0)
                        self.state["completed"] = pair_idx
                        self.state["strategies_found"] = len(all_strategies)
                        self.state["cheaper_count"] = len(cheaper)
                        self.state["best_savings"] = round(best_sav, 2)

        except Exception as exc:
            logger.error(f"[SmartRouting] Erro na análise 18M: {exc}", exc_info=True)
            with self._lock:
                if run_id == self._run_seq:
                    self.state["error"] = str(exc)
        finally:
            was_cancelled = cancel_ev.is_set()
            with self._lock:
                if run_id == self._run_seq:
                    self.state["is_running"] = False
                    self.state["progress"] = 1.0 if not was_cancelled else self.state.get("progress", 0.0)
                    self.state["current_task"] = (
                        "Análise de estratégias interrompida."
                        if was_cancelled
                        else f"Concluído! {self.state['strategies_found']} estratégias ({self.state['cheaper_count']} mais baratas que o direto)."
                    )
                    self.state["last_run"] = datetime.now().strftime("%d/%m/%Y %H:%M:%S") + (" (Interrompido)" if was_cancelled else "")

        all_strategies.sort(
            key=lambda s: (
                0 if s.get("is_cheaper_than_direct") else 1,
                -float(s.get("net_savings_brl") or 0.0),
                float(s.get("total_price_brl") or 999999.0),
            )
        )
        return all_strategies
