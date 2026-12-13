"""
Motor de Inteligência Consolidada para o Cliente (FlyDeal Intelligence v3.0).

Integra 5 camadas de otimização real do preço final da passagem:
1. Radar de Milhas & Arbitragem Dinheiro × Pontos (tabelas fixas + faixas de mercado + bônus de transferência + links diretos).
2. Custo Real "All-In" com Bagagem Despachada (corrige a pegadinha de tarifas Light / Low-Cost).
3. Detector de Stopover Oficial Gratuito ("2 cidades pelo preço de 1" sem self-transfer nem dupla bagagem).
4. Hacker Fares (combinação automática de 2 trechos Só Ida quando disponíveis no banco).
5. Arbitragem de Moeda / Ponto de Venda (BR/BRL × US/USD × EU/EUR ao vivo com câmbio + IOF/spread).
"""
from __future__ import annotations

from datetime import datetime
import logging
import math
from typing import Any
from urllib.parse import urlencode

from providers.url_builder import FlightUrlBuilder
from smart_routing import AIRPORT_GEO, get_region, haversine_km

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Defaults de Custo do Milheiro (R$ por 1.000 milhas/pontos) — mercado BR
# Totalmente personalizável pelo usuário em config.json -> intelligence.miles_cpm
# ---------------------------------------------------------------------------
DEFAULT_INTELLIGENCE_CONFIG: dict[str, Any] = {
    "miles_cpm": {
        "smiles": 17.5,
        "latam_pass": 26.0,
        "tudoazul": 18.5,
        "iberia_avios": 56.0,
        "tap_miles_go": 42.0,
        "aadvantage": 72.0,
    },
    "transfer_bonus_pct": 80.0,       # Ex.: bônus típico Livelo/Esfera/C6 -> programas BR
    "fx_spread_iof_pct": 2.2,         # Conta global (Wise/Nomad ~1.1% IOF + ~1.1% spread)
    "include_baggage_all_in": True,   # Somar taxa estimada de despachada quando checked_bags > 0
}

PROGRAM_META: dict[str, dict[str, str]] = {
    "iberia_avios": {
        "name": "Iberia Club (Avios)",
        "badge": "Tabela Fixa",
        "model_type": "tabela_fixa",
        "note": "Tabela fixa por distância (excelente em Off-Peak para Madri e Europa).",
    },
    "tap_miles_go": {
        "name": "TAP Miles&Go",
        "badge": "Tabela Fixa",
        "model_type": "tabela_fixa",
        "note": "Tabela fixa Brasil-Europa com opção de Stopover grátis em Lisboa/Porto.",
    },
    "aadvantage": {
        "name": "AAdvantage (American)",
        "badge": "Tabela Fixa",
        "model_type": "tabela_fixa",
        "note": "Tabela fixa muito competitiva para EUA e parceiros oneworld.",
    },
    "smiles": {
        "name": "Smiles (GOL + Parceiros)",
        "badge": "Mercado BR",
        "model_type": "estimativa_mercado",
        "note": "Emissões via GOL, Air France, KLM, Iberia, TAP e American Airlines.",
    },
    "latam_pass": {
        "name": "LATAM Pass",
        "badge": "Mercado BR",
        "model_type": "estimativa_mercado",
        "note": "Voos diretos LATAM + parceiros Delta, Iberia e British Airways.",
    },
    "tudoazul": {
        "name": "Azul Fidelidade",
        "badge": "Mercado BR",
        "model_type": "estimativa_mercado",
        "note": "Forte em saídas de VCP (Viracopos) para LIS, ORY, FLL e MCO.",
    },
}

# ---------------------------------------------------------------------------
# 1. Estimador de Bagagem Despachada ("Custo Real All-In")
# ---------------------------------------------------------------------------
ULTRA_LOW_COST_KEYWORDS = (
    "ryanair", "easyjet", "vueling", "wizz", "transavia", "volotea",
    "norwegian", "eurowings", "spirit", "frontier", "allegiant",
    "jetsmart", "sky airline", "flybondi", "level", "french bee",
)

# Custo estimado POR MALA DESPACHADA (23kg) por trecho (one-way) em BRL
BAGGAGE_FEE_PER_BAG_ONEWAY_BRL: dict[str, float] = {
    "ultra_low_cost_eu": 265.0,   # Ryanair / EasyJet / Vueling (20kg online ~€42)
    "ultra_low_cost_us": 240.0,   # Spirit / Frontier (~$45)
    "ultra_low_cost_sa": 180.0,   # JetSMART / SKY / Flybondi
    "long_haul_light": 395.0,     # TAP/Iberia/LATAM/Azul/Air Europa/AF/KLM tarifa Light (~$70 / €65)
    "regional_sa": 210.0,         # Brasil <-> Cone Sul tarifa Light
    "domestic_br": 135.0,         # Doméstico Brasil (GOL/LATAM/Azul)
    "regional_eu_full": 230.0,    # Intra-Europa cia tradicional (Iberia/TAP/ITA Light ~€35)
}

# Cias cuja tarifa econômica mais barata já costuma incluir 1 mala de 23kg saindo do Brasil
CARRIERS_WITH_1_BAG_INCLUDED_BR = (
    "emirates", "qatar", "turkish", "ethiopian", "royal air maroc", "swiss", "british airways",
)


def _macro_region(code: str) -> str:
    """Agrupa sub-regiões geográficas (EU_IBERIA, EU_SOUTH, EU_WEST, EU_CENTRAL) em macro-regiões."""
    r = get_region(code)
    if r.startswith("EU"):
        return "EU"
    return r


def normalize_intelligence_config(raw: dict[str, Any] | None) -> dict[str, Any]:
    """Normaliza e garante defaults seguros para inteligência de milhas, bagagens e câmbio."""
    cfg = raw if isinstance(raw, dict) else {}
    raw_cpm = cfg.get("miles_cpm") if isinstance(cfg.get("miles_cpm"), dict) else {}
    cpm: dict[str, float] = {}
    for k, default_v in DEFAULT_INTELLIGENCE_CONFIG["miles_cpm"].items():
        try:
            val = float(raw_cpm.get(k, default_v))
            cpm[k] = round(max(5.0, min(250.0, val)), 2)
        except (TypeError, ValueError):
            cpm[k] = default_v
    try:
        bonus = float(cfg.get("transfer_bonus_pct", DEFAULT_INTELLIGENCE_CONFIG["transfer_bonus_pct"]))
        bonus = round(max(0.0, min(150.0, bonus)), 1)
    except (TypeError, ValueError):
        bonus = 80.0
    try:
        spread = float(cfg.get("fx_spread_iof_pct", DEFAULT_INTELLIGENCE_CONFIG["fx_spread_iof_pct"]))
        spread = round(max(0.0, min(15.0, spread)), 2)
    except (TypeError, ValueError):
        spread = 2.2
    return {
        "miles_cpm": cpm,
        "transfer_bonus_pct": bonus,
        "fx_spread_iof_pct": spread,
        "include_baggage_all_in": bool(cfg.get("include_baggage_all_in", True)),
    }


def estimate_baggage_all_in(
    base_price_brl: float,
    origin: str,
    destination: str,
    airlines: str = "",
    is_round_trip: bool = True,
    checked_bags: int = 0,
    seat_type: str = "economy",
    adults: int = 1,
    children: int = 0,
    provider: str = "Google Flights",
) -> dict[str, Any]:
    """
    Calcula o Custo Real All-In (Tarifa Anunciada + Estimativa Real de Malas Despachadas).
    - Em Business/First, malas despachadas já são inclusas (taxa = R$ 0).
    - Em rotas intra-EUA onde o Google Flights já soma checked_bags, evita cobrança dupla.
    - Detecta 'armadilha low-cost' quando a taxa de bagagem supera 18% do valor base.
    """
    base = round(max(0.0, float(base_price_brl or 0.0)), 2)
    bags = max(0, int(checked_bags or 0))
    seat = (seat_type or "economy").strip().lower()
    orig_reg = _macro_region(origin)
    dest_reg = _macro_region(destination)
    air_low = (airlines or "").lower()

    if bags <= 0 or seat in ("business", "first") or base <= 0:
        return {
            "base_price_brl": base,
            "estimated_checked_bag_fee_brl": 0.0,
            "all_in_price_brl": base,
            "bag_fee_reason": "Malas inclusas na cabine" if seat in ("business", "first") and bags > 0 else "Sem mala despachada configurada",
            "is_ultra_low_cost": any(k in air_low for k in ULTRA_LOW_COST_KEYWORDS),
            "has_low_cost_bag_trap": False,
        }

    # No corredor doméstico EUA, o Google Flights já embute checked_bags no preço retornado
    if orig_reg == "NA" and dest_reg == "NA" and provider == "Google Flights":
        return {
            "base_price_brl": base,
            "estimated_checked_bag_fee_brl": 0.0,
            "all_in_price_brl": base,
            "bag_fee_reason": "Tarifa Google Flights (EUA) já considera bagagem",
            "is_ultra_low_cost": any(k in air_low for k in ULTRA_LOW_COST_KEYWORDS),
            "has_low_cost_bag_trap": False,
        }

    is_ulcc = any(k in air_low for k in ULTRA_LOW_COST_KEYWORDS)
    legs_mult = 2 if is_round_trip else 1

    # Classifica o perfil tarifário da rota
    if orig_reg == "BR" and dest_reg == "BR":
        per_bag_ow = BAGGAGE_FEE_PER_BAG_ONEWAY_BRL["domestic_br"]
        reason = f"Estimativa tarifa Light doméstica ({bags} mala(s) × {legs_mult} trecho(s))"
    elif orig_reg == "EU" and dest_reg == "EU":
        per_bag_ow = BAGGAGE_FEE_PER_BAG_ONEWAY_BRL["ultra_low_cost_eu"] if is_ulcc else BAGGAGE_FEE_PER_BAG_ONEWAY_BRL["regional_eu_full"]
        reason = (
            f"Low-cost europeia ({airlines or 'ULCC'}) cobra mala à parte (~R$ {int(per_bag_ow)}/trecho)"
            if is_ulcc
            else f"Tarifa Light intra-Europa (~R$ {int(per_bag_ow)}/mala/trecho)"
        )
    elif orig_reg == "BR" and dest_reg == "SA":
        per_bag_ow = BAGGAGE_FEE_PER_BAG_ONEWAY_BRL["ultra_low_cost_sa"] if is_ulcc else BAGGAGE_FEE_PER_BAG_ONEWAY_BRL["regional_sa"]
        reason = f"Tarifa Light América do Sul (~R$ {int(per_bag_ow)}/mala/trecho)"
    elif is_ulcc:
        per_bag_ow = BAGGAGE_FEE_PER_BAG_ONEWAY_BRL["ultra_low_cost_us"]
        reason = f"Companhia low-cost ({airlines}) cobra bagagem despachada à parte"
    else:
        # Longo curso BR <-> Europa / EUA / Ásia
        total_pax = max(1, int(adults or 1) + int(children or 0))
        if any(c in air_low for c in CARRIERS_WITH_1_BAG_INCLUDED_BR):
            extra_bags = max(0, bags - total_pax)
            per_bag_ow = BAGGAGE_FEE_PER_BAG_ONEWAY_BRL["long_haul_light"]
            fee = round(extra_bags * per_bag_ow * legs_mult, 2)
            return {
                "base_price_brl": base,
                "estimated_checked_bag_fee_brl": fee,
                "all_in_price_brl": round(base + fee, 2),
                "bag_fee_reason": (
                    f"{airlines} costuma incluir 1 mala/pax (estimando apenas {extra_bags} extra)"
                    if extra_bags > 0
                    else f"{airlines} costuma incluir 1 mala despachada por passageiro"
                ),
                "is_ultra_low_cost": False,
                "has_low_cost_bag_trap": False,
            }
        per_bag_ow = BAGGAGE_FEE_PER_BAG_ONEWAY_BRL["long_haul_light"]
        reason = f"Tarifa Light internacional (Google não soma despachada: ~R$ {int(per_bag_ow)}/mala/trecho)"

    fee = round(bags * per_bag_ow * legs_mult, 2)
    all_in = round(base + fee, 2)
    trap = bool(is_ulcc or (base > 0 and (fee / base) >= 0.22))
    return {
        "base_price_brl": base,
        "estimated_checked_bag_fee_brl": fee,
        "all_in_price_brl": all_in,
        "bag_fee_reason": reason,
        "is_ultra_low_cost": is_ulcc,
        "has_low_cost_bag_trap": trap,
    }


# ---------------------------------------------------------------------------
# 2. Radar de Milhas & Arbitragem Dinheiro × Pontos
# ---------------------------------------------------------------------------
def _build_miles_links(
    origin: str,
    destination: str,
    dep_date: str | None,
    ret_date: str | None,
    adults: int,
    children: int,
) -> dict[str, str]:
    orig = origin.strip().upper()
    dest = destination.strip().upper()
    dep = (dep_date or "").strip()
    ret = (ret_date or "").strip()

    seats_params: dict[str, str] = {"origins": orig, "destinations": dest}
    if dep:
        seats_params["date"] = dep
    seats_url = f"https://seats.aero/search?{urlencode(seats_params)}"

    smiles_params: dict[str, str] = {
        "originAirportCode": orig,
        "destinationAirportCode": dest,
        "adults": str(max(1, adults)),
        "children": str(max(0, children)),
        "infants": "0",
        "tripType": "1" if ret else "2",
    }
    if dep:
        smiles_params["departureDate"] = dep
    if ret:
        smiles_params["returnDate"] = ret
    smiles_url = f"https://www.smiles.com.br/mfe/emissao-passagem/?{urlencode(smiles_params)}"

    latam_params: dict[str, str] = {
        "origin": orig,
        "destination": dest,
        "adt": str(max(1, adults)),
        "chd": str(max(0, children)),
        "inf": "0",
        "trip": "RT" if ret else "OW",
        "cabin": "Economy",
        "redemption": "true",
    }
    if dep:
        latam_params["outbound"] = f"{dep}T12:00:00.000Z"
    if ret:
        latam_params["inbound"] = f"{ret}T12:00:00.000Z"
    latam_url = f"https://www.latamairlines.com/br/pt/oferta-voos?{urlencode(latam_params)}"

    return {
        "seats_aero": seats_url,
        "smiles": smiles_url,
        "latam_pass": latam_url,
        "iberia_avios": "https://www.iberia.com/br/avios/",
        "tap_miles_go": "https://www.flytap.com/pt-br/miles-and-go/usar-milhas",
        "tudoazul": "https://www.voeazul.com.br/br/pt/home",
        "aadvantage": "https://www.aa.com.br/booking/find-flights?redeemMiles=true",
    }


def _corridor_key(origin: str, destination: str) -> str:
    r1 = _macro_region(origin)
    r2 = _macro_region(destination)
    pair = {r1, r2}
    if r1 == "BR" and r2 == "BR":
        return "BR_DOM"
    if pair == {"BR", "EU"}:
        return "BR_EU"
    if pair == {"BR", "NA"}:
        return "BR_NA"
    if pair == {"BR", "SA"}:
        return "BR_SA"
    if r1 == "EU" and r2 == "EU":
        return "EU_EU"
    return "GLOBAL_LONG"


# Pontos médios POR PESSOA POR TRECHO (Economy, temporada regular) + taxas i/v em BRL por pessoa
# Valores conservadores e realistas baseados em tabelas oficiais 2025/2026
CORRIDOR_MILES_TABLES: dict[str, dict[str, dict[str, Any]]] = {
    "BR_EU": {
        "iberia_avios": {
            "ow_points_eco": 21250,   # Tabela fixa oficial Off-Peak GRU-MAD (Peak ~29.750); +6.5k conexão intra-EU
            "ow_points_biz": 42500,   # Sweet spot oficial executiva Iberia
            "taxes_rt_brl": 980.0,
            "bags_included": 1,
            "hub_bonus_dests": {"MAD"},
            "extra_conn_pts": 6500,
        },
        "tap_miles_go": {
            "ow_points_eco": 45000,   # Faixa realista TAP Europa (~90k i/v)
            "ow_points_biz": 100000,
            "taxes_rt_brl": 1050.0,
            "bags_included": 1,
            "hub_bonus_dests": {"LIS", "OPO", "FAO"},
            "extra_conn_pts": 8000,
        },
        "smiles": {
            "ow_points_eco": 122000,  # Média realista de mercado BR->Europa (~244k i/v)
            "ow_points_biz": 260000,
            "taxes_rt_brl": 890.0,
            "bags_included": 1,
            "hub_bonus_dests": {"MAD", "LIS", "CDG", "AMS", "FCO"},
            "extra_conn_pts": 12000,
        },
        "latam_pass": {
            "ow_points_eco": 82000,   # Média realista LATAM Pass BR->Europa (~164k i/v)
            "ow_points_biz": 185000,
            "taxes_rt_brl": 860.0,
            "bags_included": 1,
            "hub_bonus_dests": {"LIS", "MAD", "BCN", "FCO", "MXP", "CDG", "LHR"},
            "extra_conn_pts": 10000,
        },
        "tudoazul": {
            "ow_points_eco": 118000,  # Média realista Azul Fidelidade BR->Europa (~236k i/v)
            "ow_points_biz": 250000,
            "taxes_rt_brl": 920.0,
            "bags_included": 1,
            "hub_bonus_dests": {"LIS", "OPO", "ORY", "MAD"},
            "extra_conn_pts": 14000,
        },
    },
    "BR_NA": {
        "aadvantage": {
            "ow_points_eco": 27500,   # Tabela fixa / Web Special AA BR <-> MIA/JFK (~55k i/v)
            "ow_points_biz": 57500,
            "taxes_rt_brl": 640.0,
            "bags_included": 1,
            "hub_bonus_dests": {"MIA", "JFK", "DFW", "MCO"},
            "extra_conn_pts": 5000,
        },
        "smiles": {
            "ow_points_eco": 96000,   # Média realista Smiles BR->EUA (~192k i/v)
            "ow_points_biz": 210000,
            "taxes_rt_brl": 640.0,
            "bags_included": 1,
            "hub_bonus_dests": {"MIA", "MCO", "JFK", "EWR"},
            "extra_conn_pts": 10000,
        },
        "latam_pass": {
            "ow_points_eco": 64000,   # Média realista LATAM Pass BR->EUA (~128k i/v)
            "ow_points_biz": 145000,
            "taxes_rt_brl": 620.0,
            "bags_included": 1,
            "hub_bonus_dests": {"MIA", "MCO", "JFK", "LAX"},
            "extra_conn_pts": 8000,
        },
        "tudoazul": {
            "ow_points_eco": 92000,   # Média realista Azul BR->EUA (~184k i/v)
            "ow_points_biz": 195000,
            "taxes_rt_brl": 650.0,
            "bags_included": 1,
            "hub_bonus_dests": {"FLL", "MCO", "MIA"},
            "extra_conn_pts": 10000,
        },
    },
    "BR_SA": {
        "smiles": {
            "ow_points_eco": 36000,
            "ow_points_biz": 75000,
            "taxes_rt_brl": 430.0,
            "bags_included": 0,
            "hub_bonus_dests": {"SCL", "EZE", "MVD", "LIM", "BOG"},
            "extra_conn_pts": 5000,
        },
        "latam_pass": {
            "ow_points_eco": 24000,
            "ow_points_biz": 55000,
            "taxes_rt_brl": 420.0,
            "bags_included": 0,
            "hub_bonus_dests": {"SCL", "EZE", "MVD", "LIM", "BOG"},
            "extra_conn_pts": 4000,
        },
        "tudoazul": {
            "ow_points_eco": 38000,
            "ow_points_biz": 78000,
            "taxes_rt_brl": 430.0,
            "bags_included": 0,
            "hub_bonus_dests": {"MVD", "EZE", "SCL"},
            "extra_conn_pts": 5000,
        },
    },
    "BR_DOM": {
        "smiles": {"ow_points_eco": 15000, "ow_points_biz": 28000, "taxes_rt_brl": 120.0, "bags_included": 0, "hub_bonus_dests": set(), "extra_conn_pts": 0},
        "latam_pass": {"ow_points_eco": 12500, "ow_points_biz": 24000, "taxes_rt_brl": 120.0, "bags_included": 0, "hub_bonus_dests": set(), "extra_conn_pts": 0},
        "tudoazul": {"ow_points_eco": 16000, "ow_points_biz": 30000, "taxes_rt_brl": 120.0, "bags_included": 0, "hub_bonus_dests": set(), "extra_conn_pts": 0},
    },
    "GLOBAL_LONG": {
        "smiles": {"ow_points_eco": 125000, "ow_points_biz": 265000, "taxes_rt_brl": 950.0, "bags_included": 1, "hub_bonus_dests": set(), "extra_conn_pts": 0},
        "latam_pass": {"ow_points_eco": 92000, "ow_points_biz": 200000, "taxes_rt_brl": 920.0, "bags_included": 1, "hub_bonus_dests": set(), "extra_conn_pts": 0},
    },
}

PEAK_MONTHS = {"01", "07", "12"}
LOW_MONTHS = {"02", "03", "05", "10", "11"}


def evaluate_miles_options(
    origin: str,
    destination: str,
    cash_all_in_brl: float | None,
    dep_date: str | None = None,
    ret_date: str | None = None,
    year_month: str | None = None,
    adults: int = 1,
    children: int = 0,
    checked_bags: int = 0,
    seat_type: str = "economy",
    intel_cfg: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """
    Calcula opções de emissão em milhas (tabelas fixas + faixas de mercado) para todos os passageiros,
    comparando o custo real em R$ (milheiro padrão e com bônus de transferência) contra o custo em dinheiro.
    """
    cfg = normalize_intelligence_config(intel_cfg)
    cpm_map = cfg["miles_cpm"]
    bonus_pct = float(cfg["transfer_bonus_pct"])
    total_pax = max(1, int(adults or 1) + int(children or 0))
    is_rt = bool(ret_date) or (dep_date is None)
    legs_mult = 2 if is_rt else 1
    corridor = _corridor_key(origin, destination)
    table = CORRIDOR_MILES_TABLES.get(corridor) or CORRIDOR_MILES_TABLES["GLOBAL_LONG"]

    # Fator sazonal (alta temporada Jul/Dez/Jan vs baixa Fev/Mar/Mai/Out/Nov)
    ym = year_month or (dep_date[:7] if dep_date and len(dep_date) >= 7 else "")
    mm = ym.split("-")[1] if "-" in ym else ""
    season_label = "Regular"
    season_mult_market = 1.0
    season_mult_fixed = 1.0
    if mm in PEAK_MONTHS:
        season_label = "Alta Temporada"
        season_mult_market = 1.22
        season_mult_fixed = 1.25  # Ex.: Iberia Peak vs Off-Peak
    elif mm in LOW_MONTHS:
        season_label = "Baixa Temporada"
        season_mult_market = 0.90
        season_mult_fixed = 1.0

    seat = (seat_type or "economy").strip().lower()
    links = _build_miles_links(origin, destination, dep_date, ret_date, adults, children)
    dest_u = destination.strip().upper()

    options: list[dict[str, Any]] = []
    for prog_id, spec in table.items():
        meta = PROGRAM_META.get(prog_id, {"name": prog_id, "badge": "Milhas", "model_type": "estimativa_mercado", "note": ""})
        is_fixed = meta["model_type"] == "tabela_fixa"
        base_ow = float(spec["ow_points_biz"] if seat in ("business", "first") else spec["ow_points_eco"])
        if seat == "premium-economy":
            base_ow *= 1.45
        elif seat == "first":
            base_ow *= 1.38

        if dest_u not in spec.get("hub_bonus_dests", set()) and spec.get("extra_conn_pts", 0) > 0:
            base_ow += float(spec["extra_conn_pts"])

        s_mult = season_mult_fixed if is_fixed else season_mult_market
        pts_per_pax_total = int(round((base_ow * legs_mult * s_mult) / 500.0) * 500)
        total_points = pts_per_pax_total * total_pax

        taxes_per_pax = float(spec["taxes_rt_brl"]) * (1.0 if is_rt else 0.55)
        total_taxes_brl = round(taxes_per_pax * total_pax, 2)

        # Se o programa não inclui mala despachada e o cliente leva malas, soma a diferença
        included_bags_total = int(spec.get("bags_included", 0)) * total_pax
        extra_bags = max(0, int(checked_bags or 0) - included_bags_total)
        bag_per_ow = BAGGAGE_FEE_PER_BAG_ONEWAY_BRL["regional_sa"] if corridor == "BR_SA" else BAGGAGE_FEE_PER_BAG_ONEWAY_BRL["long_haul_light"]
        if corridor == "BR_DOM":
            bag_per_ow = BAGGAGE_FEE_PER_BAG_ONEWAY_BRL["domestic_br"]
        extra_bag_fee = round(extra_bags * bag_per_ow * legs_mult, 2) if seat not in ("business", "first") else 0.0

        cpm = float(cpm_map.get(prog_id, 25.0))
        points_cost_brl = round((total_points / 1000.0) * cpm, 2)
        total_brl = round(points_cost_brl + total_taxes_brl + extra_bag_fee, 2)

        # Custo aproveitando transferência bonificada (programas BR aceitam 80-100%; internacionais ~30%)
        eff_bonus = bonus_pct if prog_id in ("smiles", "latam_pass", "tudoazul") else min(30.0, bonus_pct * 0.35)
        cpm_with_bonus = round(cpm / (1.0 + eff_bonus / 100.0), 2) if eff_bonus > 0 else cpm
        total_brl_with_bonus = round(((total_points / 1000.0) * cpm_with_bonus) + total_taxes_brl + extra_bag_fee, 2)

        savings_brl = round(cash_all_in_brl - total_brl, 2) if (cash_all_in_brl and cash_all_in_brl > 0) else 0.0
        savings_pct = round((savings_brl / cash_all_in_brl) * 100.0, 1) if (cash_all_in_brl and cash_all_in_brl > 0) else 0.0
        savings_bonus_brl = round(cash_all_in_brl - total_brl_with_bonus, 2) if (cash_all_in_brl and cash_all_in_brl > 0) else 0.0
        savings_bonus_pct = round((savings_bonus_brl / cash_all_in_brl) * 100.0, 1) if (cash_all_in_brl and cash_all_in_brl > 0) else 0.0

        options.append({
            "program_id": prog_id,
            "program_name": meta["name"],
            "badge": meta["badge"],
            "model_type": meta["model_type"],
            "note": meta["note"],
            "corridor": corridor,
            "season_label": season_label,
            "points_per_pax": pts_per_pax_total,
            "total_points": total_points,
            "cpm_brl": cpm,
            "cpm_with_bonus_brl": cpm_with_bonus,
            "bonus_pct_applied": round(eff_bonus, 1),
            "taxes_brl": total_taxes_brl,
            "extra_bag_fee_brl": extra_bag_fee,
            "bags_included_per_pax": int(spec.get("bags_included", 0)),
            "total_brl": total_brl,
            "total_brl_with_bonus": total_brl_with_bonus,
            "savings_vs_cash_brl": savings_brl,
            "savings_vs_cash_pct": savings_pct,
            "savings_with_bonus_brl": savings_bonus_brl,
            "savings_with_bonus_pct": savings_bonus_pct,
            "is_cheaper_than_cash": bool(cash_all_in_brl and total_brl < cash_all_in_brl),
            "is_cheaper_with_bonus": bool(cash_all_in_brl and total_brl_with_bonus < cash_all_in_brl),
            "program_link": links.get(prog_id, links["seats_aero"]),
            "seats_aero_link": links["seats_aero"],
        })

    options.sort(key=lambda o: o["total_brl"])
    best = options[0] if options else None
    return {
        "corridor": corridor,
        "season_label": season_label,
        "best_option": best,
        "options": options,
        "links": links,
    }


# ---------------------------------------------------------------------------
# 3. Detector de Stopover Oficial Gratuito ("2 Destinos pelo Preço de 1")
# ---------------------------------------------------------------------------
STOPOVER_PROGRAMS: list[dict[str, Any]] = [
    {
        "airline": "TAP Air Portugal",
        "hubs": ["LIS", "OPO"],
        "regions_origin": {"BR"},
        "regions_dest": {"EU"},
        "max_days": 10,
        "title": "Portugal Stopover Grátis (até 10 dias)",
        "benefit": "Pare em Lisboa ou Porto na ida ou volta sem pagar outro bilhete + 25% OFF em voos internos e bagagem no mesmo bilhete.",
        "url": "https://www.flytap.com/pt-br/stopover",
    },
    {
        "airline": "Iberia",
        "hubs": ["MAD"],
        "regions_origin": {"BR"},
        "regions_dest": {"EU"},
        "max_days": 9,
        "title": "Stopover Hola Madrid Grátis (até 9 noites)",
        "benefit": "Pare em Madri sem custo extra na passagem para qualquer cidade da Europa — elimina risco de self-transfer e evita pagar mala 2x.",
        "url": "https://www.iberia.com/br/stopover-hola-madrid/",
    },
    {
        "airline": "ITA Airways",
        "hubs": ["FCO"],
        "regions_origin": {"BR"},
        "regions_dest": {"EU"},
        "max_days": 3,
        "title": "Stopover Roma (FCO) via ITA Airways",
        "benefit": "Ideal para combinar Roma + Milão, Espanha ou França em um único bilhete protegido.",
        "url": "https://www.ita-airways.com/pt_br",
    },
    {
        "airline": "Copa Airlines",
        "hubs": ["PTY"],
        "regions_origin": {"BR"},
        "regions_dest": {"NA"},
        "max_days": 7,
        "title": "Panamá Stopover Grátis (até 7 dias)",
        "benefit": "Conheça a Cidade do Panamá na ida ou volta para Miami/Nova York/Orlando sem acréscimo na tarifa aérea.",
        "url": "https://www.stopoverinpanama.com/pt/",
    },
]


def detect_stopover_opportunities(origin: str, destination: str) -> list[dict[str, Any]]:
    """Identifica programas oficiais de Stopover gratuito aplicáveis à rota (excluindo o próprio destino)."""
    orig_u = origin.strip().upper()
    dest_u = destination.strip().upper()
    o_reg = _macro_region(orig_u)
    d_reg = _macro_region(dest_u)

    opportunities: list[dict[str, Any]] = []
    for prog in STOPOVER_PROGRAMS:
        if o_reg not in prog["regions_origin"] or d_reg not in prog["regions_dest"]:
            continue
        valid_hubs = [h for h in prog["hubs"] if h != dest_u and h != orig_u]
        if not valid_hubs:
            continue
        # Verifica coerência geográfica (evita stopover absurdo)
        hub = valid_hubs[0]
        d_dir = haversine_km(orig_u, dest_u)
        d_via = (haversine_km(orig_u, hub) or 0) + (haversine_km(hub, dest_u) or 0)
        if d_dir and d_via > d_dir * 1.32:
            continue
        opportunities.append({
            "airline": prog["airline"],
            "hub": hub,
            "hubs": valid_hubs,
            "max_days": prog["max_days"],
            "title": prog["title"],
            "benefit": prog["benefit"],
            "url": prog["url"],
        })
    return opportunities


# ---------------------------------------------------------------------------
# 4. Consolidador Executivo por Rota (Normal × Jump × Milhas — All-In!)
# ---------------------------------------------------------------------------
def build_consolidated_route_intelligence(
    dest_code: str,
    dest_name: str,
    origin: str,
    overview_item: dict[str, Any],
    best_strategy: dict[str, Any] | None,
    search_cfg: dict[str, Any],
    intel_cfg: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """
    Consolida para um destino monitorado:
    - Tarifa Normal (Base + All-In com Bagagem)
    - Melhor Jump (Base + All-In com Bagagem por perna + detecção de armadilha low-cost)
    - Melhor Emissão em Milhas (Normal + Bônus de Transferência)
    - Stopovers Oficiais Gratuitos disponíveis
    - Veredito Campeão Global (`direct` | `jump` | `miles`) e texto pronto para proposta WhatsApp!
    """
    icfg = normalize_intelligence_config(intel_cfg)
    include_bags = bool(icfg.get("include_baggage_all_in", True))
    adults = max(1, int(search_cfg.get("adults", 1) or 1))
    children = max(0, int(search_cfg.get("children", 0) or 0))
    checked_bags = max(0, int(search_cfg.get("checked_bags", 0) or 0))
    carry_bags = max(0, int(search_cfg.get("carry_on_bags", 0) or 0))
    seat_type = str(search_cfg.get("seat_type", "economy") or "economy")
    eff_bags_for_calc = checked_bags if include_bags else 0

    cf = overview_item.get("cheapest_flight") or {}
    bm = overview_item.get("best_month") or {}
    eff_orig = (cf.get("origin") or (origin if origin != "ALL" else search_cfg.get("origin", "GRU"))).upper()
    dep_date = cf.get("departure_date") or bm.get("cheapest_date")
    ret_date = cf.get("return_date") or bm.get("cheapest_return_date")
    is_rt = bool(ret_date) or (overview_item.get("trip_type") != "one-way")
    year_month = (dep_date[:7] if isinstance(dep_date, str) and len(dep_date) >= 7 else bm.get("year_month"))

    # 1) Voo Normal (Direto) All-In
    direct_base = float(overview_item.get("min_price") or 0.0) or None
    direct_bag = (
        estimate_baggage_all_in(
            base_price_brl=direct_base,
            origin=eff_orig,
            destination=dest_code,
            airlines=str(cf.get("airlines") or overview_item.get("cheapest_airline") or ""),
            is_round_trip=is_rt,
            checked_bags=eff_bags_for_calc,
            seat_type=seat_type,
            adults=adults,
            children=children,
            provider=str(cf.get("provider") or overview_item.get("cheapest_provider") or "Google Flights"),
        )
        if direct_base
        else None
    )
    direct_all_in = direct_bag["all_in_price_brl"] if direct_bag else None

    # 2) Melhor Jump All-In (calcula bagagem em CADA bilhete separado!)
    jump_summary: dict[str, Any] | None = None
    jump_all_in: float | None = None
    if best_strategy and float(best_strategy.get("total_price_brl") or best_strategy.get("total_price") or 0.0) > 0:
        j_base = round(float(best_strategy.get("total_price_brl") or best_strategy.get("total_price") or 0.0), 2)
        j_legs = best_strategy.get("legs") or []
        total_j_bag_fee = 0.0
        any_ulcc_trap = False
        if j_legs:
            for lg in j_legs:
                lg_bag = estimate_baggage_all_in(
                    base_price_brl=float(lg.get("price_brl") or lg.get("price") or 0.0),
                    origin=str(lg.get("origin") or eff_orig),
                    destination=str(lg.get("destination") or dest_code),
                    airlines=str(lg.get("airlines") or ""),
                    is_round_trip=bool(lg.get("return_date")),
                    checked_bags=eff_bags_for_calc,
                    seat_type=seat_type,
                    adults=adults,
                    children=children,
                    provider=str(lg.get("provider") or "Google Flights"),
                )
                total_j_bag_fee += lg_bag["estimated_checked_bag_fee_brl"]
                if lg_bag["has_low_cost_bag_trap"]:
                    any_ulcc_trap = True
        else:
            # Fallback caso tenhamos apenas o resumo breve do Jump (2 bilhetes: longo curso + regional)
            leg1_b = estimate_baggage_all_in(j_base * 0.78, eff_orig, (best_strategy.get("hubs") or ["MAD"])[0], "", is_rt, eff_bags_for_calc, seat_type, adults, children)
            leg2_b = estimate_baggage_all_in(j_base * 0.22, (best_strategy.get("hubs") or ["MAD"])[0], dest_code, "", is_rt, eff_bags_for_calc, seat_type, adults, children)
            total_j_bag_fee = leg1_b["estimated_checked_bag_fee_brl"] + leg2_b["estimated_checked_bag_fee_brl"]

        total_j_bag_fee = round(total_j_bag_fee, 2)
        jump_all_in = round(j_base + total_j_bag_fee, 2)
        j_baseline_all_in = direct_all_in or (float(best_strategy.get("baseline_price") or 0.0) + total_j_bag_fee * 0.5)
        j_sav_all_in = round(j_baseline_all_in - jump_all_in, 2) if j_baseline_all_in else 0.0
        j_sav_pct_all_in = round((j_sav_all_in / j_baseline_all_in) * 100.0, 1) if j_baseline_all_in and j_baseline_all_in > 0 else 0.0
        jump_summary = {
            "path_label": best_strategy.get("path_label"),
            "jumps": int(best_strategy.get("jumps") or 1),
            "year_month": best_strategy.get("year_month"),
            "month_name": best_strategy.get("month_name"),
            "base_price_brl": j_base,
            "estimated_checked_bag_fee_brl": total_j_bag_fee,
            "all_in_price_brl": jump_all_in,
            "savings_all_in_brl": j_sav_all_in,
            "savings_all_in_pct": j_sav_pct_all_in,
            "beats_direct_all_in": bool(direct_all_in is not None and jump_all_in < direct_all_in),
            "has_low_cost_bag_trap": any_ulcc_trap,
            "google_multicity_link": best_strategy.get("google_multicity_link"),
            "kayak_multicity_link": best_strategy.get("kayak_multicity_link"),
            "legs": j_legs,
        }

    # 3) Milhas & Sweet Spots
    miles_eval = evaluate_miles_options(
        origin=eff_orig,
        destination=dest_code,
        cash_all_in_brl=direct_all_in,
        dep_date=dep_date,
        ret_date=ret_date,
        year_month=year_month,
        adults=adults,
        children=children,
        checked_bags=checked_bags,
        seat_type=seat_type,
        intel_cfg=icfg,
    )
    best_miles = miles_eval.get("best_option")
    miles_all_in = best_miles["total_brl"] if best_miles else None

    # 4) Stopover Gratuito Oficial
    stopovers = detect_stopover_opportunities(eff_orig, dest_code)

    # 5) Veredito Campeão Global (menor Custo Real All-In!)
    candidates: list[tuple[str, float]] = []
    if direct_all_in is not None and direct_all_in > 0:
        candidates.append(("direct", direct_all_in))
    if jump_all_in is not None and jump_all_in > 0:
        candidates.append(("jump", jump_all_in))
    if miles_all_in is not None and miles_all_in > 0:
        candidates.append(("miles", miles_all_in))

    winner_key = "direct"
    winner_price = direct_all_in or 0.0
    if candidates:
        winner_key, winner_price = min(candidates, key=lambda pair: pair[1])

    savings_vs_direct_brl = round((direct_all_in - winner_price), 2) if (direct_all_in and winner_price < direct_all_in) else 0.0
    savings_vs_direct_pct = round((savings_vs_direct_brl / direct_all_in) * 100.0, 1) if (direct_all_in and direct_all_in > 0 and savings_vs_direct_brl > 0) else 0.0

    verdict_labels = {
        "direct": "IR NO VOO NORMAL",
        "jump": f"USAR JUMP ({jump_summary['path_label']})" if jump_summary else "USAR JUMP",
        "miles": f"EMITIR EM MILHAS ({best_miles['program_name']})" if best_miles else "EMITIR EM MILHAS",
    }

    # Texto pronto e elegante para enviar ao cliente no WhatsApp
    pax_txt = f"{adults} adulto(s)" + (f" + {children} criança(s)" if children > 0 else "")
    bags_txt = f"{carry_bags} de mão + {checked_bags} despachada(s)"
    lines = [
        f"✈️ *Cotação Inteligente FlyDeal — {eff_orig} ⇄ {dest_name} ({dest_code})*",
        f"👥 {pax_txt} | 🧳 {bags_txt} | 📅 Melhor mês: {bm.get('month_name') or year_month or 'Próximos 18M'}",
        "",
    ]
    if direct_all_in:
        lines.append(
            f"1️⃣ *Voo Normal (Direto):* R$ {direct_base:,.0f}"
            + (f" + ~R$ {direct_bag['estimated_checked_bag_fee_brl']:,.0f} malas = *R$ {direct_all_in:,.0f} All-In*" if direct_bag and direct_bag["estimated_checked_bag_fee_brl"] > 0 else "")
        )
    if jump_summary:
        lines.append(
            f"2️⃣ *Estratégia Jump ({jump_summary['path_label']}):* *R$ {jump_summary['all_in_price_brl']:,.0f} All-In*"
            + (f" (economia de R$ {jump_summary['savings_all_in_brl']:,.0f})" if jump_summary["savings_all_in_brl"] > 0 else "")
        )
    if best_miles:
        lines.append(
            f"3️⃣ *Milhas ({best_miles['program_name']}):* {best_miles['total_points']:,} pts + R$ {best_miles['taxes_brl']:,.0f} taxas ≈ *R$ {best_miles['total_brl']:,.0f}*"
            + (f" (com bônus {best_miles['bonus_pct_applied']:.0f}%: ~R$ {best_miles['total_brl_with_bonus']:,.0f})" if best_miles["total_brl_with_bonus"] < best_miles["total_brl"] else "")
        )
    lines.append("")
    lines.append(
        f"🏆 *Melhor Estratégia:* {verdict_labels[winner_key]}"
        + (f" — *Economia real de R$ {savings_vs_direct_brl:,.0f} (-{savings_vs_direct_pct:.1f}%)*" if savings_vs_direct_brl > 0 else "")
    )
    if stopovers:
        lines.append(f"🎁 *Dica Stopover Grátis:* {stopovers[0]['airline']} ({stopovers[0]['title']})")
    if cf.get("google_link"):
        lines.append(f"🔗 Link direto (já com malas/filtros): {cf['google_link']}")

    proposal_text = "\n".join(lines).replace(",", ".")

    return {
        "code": dest_code,
        "name": dest_name,
        "origin": eff_orig,
        "best_month_name": bm.get("month_name") or year_month,
        "best_year_month": year_month,
        "departure_date": dep_date,
        "return_date": ret_date,
        "months_covered": overview_item.get("months_covered", 0),
        "decision": overview_item.get("decision"),
        "direct": {
            "base_price_brl": direct_base,
            "baggage": direct_bag,
            "all_in_price_brl": direct_all_in,
            "airline": cf.get("airlines") or overview_item.get("cheapest_airline"),
            "provider": cf.get("provider") or overview_item.get("cheapest_provider"),
            "stops": cf.get("stops"),
            "duration_minutes": cf.get("duration_minutes"),
            "google_link": cf.get("google_link"),
            "kiwi_link": cf.get("kiwi_link"),
            "skyscanner_link": cf.get("skyscanner_link"),
            "kayak_link": cf.get("kayak_link"),
            "provider_link": cf.get("provider_link"),
        },
        "jump": jump_summary,
        "miles": miles_eval,
        "stopovers": stopovers,
        "winner": {
            "strategy": winner_key,
            "label": verdict_labels[winner_key],
            "all_in_price_brl": round(winner_price, 2) if winner_price else None,
            "savings_vs_direct_brl": savings_vs_direct_brl,
            "savings_vs_direct_pct": savings_vs_direct_pct,
        },
        "proposal_whatsapp_text": proposal_text,
    }


# ---------------------------------------------------------------------------
# 5. Arbitragem de Moeda / Ponto de Venda (POS: BR/BRL × US/USD × EU/EUR)
# ---------------------------------------------------------------------------
def run_currency_arbitrage_probe(
    origin: str,
    destination: str,
    dep_date: str,
    ret_date: str | None,
    adults: int = 1,
    children: int = 0,
    infants_on_lap: int = 0,
    carry_on_bags: int = 0,
    checked_bags: int = 0,
    seat_type: str = "economy",
    max_stops: int | None = None,
    fx_rates: dict[str, float] | None = None,
    fx_spread_iof_pct: float = 2.2,
) -> dict[str, Any]:
    """
    Consulta ao vivo o mesmo voo em 3 pontos de venda do Google Flights (BR/BRL, US/USD, EU/EUR),
    converte tudo para BRL líquido (já somando IOF + spread) e aponta onde comprar mais barato.
    """
    from providers.google_flights import _extract_offers_from_html
    from primp import Client

    rates = fx_rates or {"BRL": 1.0, "USD": 5.80, "EUR": 6.25}
    spread_mult = 1.0 + max(0.0, float(fx_spread_iof_pct or 0.0)) / 100.0
    dest_reg = _macro_region(destination)
    eu_gl = "PT" if destination.upper() in ("LIS", "OPO", "FAO") else "ES"

    markets = [
        {"id": "BR", "label": "Brasil (BRL)", "gl": "BR", "hl": "pt-BR", "curr": "BRL", "is_foreign": False},
        {"id": "US", "label": "Estados Unidos (USD)", "gl": "US", "hl": "en-US", "curr": "USD", "is_foreign": True},
        {"id": "EU", "label": f"Europa ({eu_gl} / EUR)", "gl": eu_gl, "hl": "pt-PT" if eu_gl == "PT" else "es-ES", "curr": "EUR", "is_foreign": True},
    ]
    if dest_reg == "SA":
        markets[2] = {"id": "CL", "label": "Chile / Latam (USD)", "gl": "CL", "hl": "es-CL", "curr": "USD", "is_foreign": True}

    cli = Client(impersonate="chrome_145", referer=True, cookie_store=True)
    quotes: list[dict[str, Any]] = []

    for mkt in markets:
        url = FlightUrlBuilder.google_flights(
            origin=origin,
            dest=destination,
            dep_date=dep_date,
            ret_date=ret_date,
            adults=adults,
            children=children,
            infants_on_lap=infants_on_lap,
            carry_on_bags=carry_on_bags,
            checked_bags=checked_bags,
            seat_type=seat_type,
            currency=mkt["curr"],
            max_stops=max_stops,
        )
        # Ajusta gl e hl do ponto de venda específico
        url = url.replace("gl=BR", f"gl={mkt['gl']}").replace("hl=pt-BR", f"hl={mkt['hl']}")
        try:
            resp = cli.get(url)
            offers = _extract_offers_from_html(
                html=resp.text,
                origin=origin,
                destination=destination,
                departure_date=dep_date,
                return_date=ret_date,
                adults=adults,
                children=children,
                infants_on_lap=infants_on_lap,
                carry_on_bags=carry_on_bags,
                checked_bags=checked_bags,
                currency=mkt["curr"],
                seat_type=seat_type,
                deep_link=url,
            )
            if offers:
                cheapest = min(offers, key=lambda o: o.price)
                fx = float(rates.get(mkt["curr"], 1.0))
                raw_brl = round(cheapest.price * fx, 2)
                net_brl = round(raw_brl * (spread_mult if mkt["is_foreign"] else 1.0), 2)
                quotes.append({
                    "market_id": mkt["id"],
                    "label": mkt["label"],
                    "gl": mkt["gl"],
                    "currency": mkt["curr"],
                    "native_price": round(cheapest.price, 2),
                    "fx_rate_used": round(fx, 4),
                    "spread_iof_pct": fx_spread_iof_pct if mkt["is_foreign"] else 0.0,
                    "net_brl": net_brl,
                    "airlines": cheapest.airlines_str,
                    "stops": cheapest.stops,
                    "url": url,
                })
        except Exception as exc:
            logger.debug(f"[CurrencyArbitrage] Falha no mercado {mkt['id']}: {exc}")

    quotes.sort(key=lambda q: q["net_brl"])
    br_quote = next((q for q in quotes if q["market_id"] == "BR"), None)
    best = quotes[0] if quotes else None
    savings_brl = round(br_quote["net_brl"] - best["net_brl"], 2) if (br_quote and best and best["net_brl"] < br_quote["net_brl"]) else 0.0
    savings_pct = round((savings_brl / br_quote["net_brl"]) * 100.0, 1) if (br_quote and br_quote["net_brl"] > 0 and savings_brl > 0) else 0.0

    return {
        "origin": origin.upper(),
        "destination": destination.upper(),
        "departure_date": dep_date,
        "return_date": ret_date,
        "fx_spread_iof_pct": fx_spread_iof_pct,
        "best_market": best,
        "br_reference_brl": br_quote["net_brl"] if br_quote else None,
        "savings_brl": savings_brl,
        "savings_pct": savings_pct,
        "quotes": quotes,
        "checked_at": datetime.now().isoformat(),
    }
