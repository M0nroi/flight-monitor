"""
Servidor Web e API do Dashboard de Promoções de Voos (FastAPI).
Fornece API validada para o frontend React + shadcn/ui, cálculo de Smart Score,
Termômetro de Decisão, Ranking por País, Multi-Origem (GRU/VCP), Aeroportos Metropolitanos,
Auto-Pilot em background e Auditoria de Dados em tempo real.
"""
from datetime import datetime, timedelta
import gc
import json
import logging
import os
import re
import threading
import time
from typing import Any

from fastapi import BackgroundTasks, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
import uvicorn

from advanced_search import AdvancedSearchEngine, AdvancedSearchRequest
from history import HistoryEngine
from notifiers import TelegramNotifier, WhatsAppNotifier
from providers import GoogleFlightsProvider, KiwiProvider
from providers.url_builder import FlightUrlBuilder
from scanner import FlightScanner
from smart_routing import (
    SmartRoutingEngine,
    format_month_name,
    generate_18_month_keys,
    normalize_smart_routing_config,
)
from travel_intelligence import (
    build_consolidated_route_intelligence,
    normalize_intelligence_config,
    run_currency_arbitrage_probe,
)
from validators import (
    METROPOLITAN_AIRPORTS,
    audit_payload_batch,
    compute_smart_score,
    expand_destination_airports,
    validate_and_enrich_flight,
)

IATA_CODE_RE = re.compile(r"^[A-Z]{3}$")

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("FlyDealServer")

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
CONFIG_PATH = os.environ.get("FLIGHT_MONITOR_CONFIG_PATH", os.path.join(BASE_DIR, "config.json"))
TEMPLATES_PATH = os.path.join(BASE_DIR, "templates", "index.html")
STATIC_DIR = os.path.join(BASE_DIR, "static")
STATIC_INDEX_PATH = os.path.join(STATIC_DIR, "index.html")
STATIC_ASSETS_DIR = os.path.join(STATIC_DIR, "assets")

app = FastAPI(title="FlyDeal Intelligence • Motor de Promoções de Voos")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

if os.path.isdir(STATIC_ASSETS_DIR):
    app.mount("/assets", StaticFiles(directory=STATIC_ASSETS_DIR), name="assets")

IS_LOW_MEMORY_CLOUD = bool(os.environ.get("RENDER") or os.environ.get("LOW_MEMORY_MODE"))

history_engine = HistoryEngine()
flight_provider = GoogleFlightsProvider(max_retries=2 if IS_LOW_MEMORY_CLOUD else 3)
kiwi_provider = KiwiProvider()
smart_router = SmartRoutingEngine(
    flight_provider=flight_provider,
    kiwi_provider=kiwi_provider,
    history_engine=history_engine,
)
scanner = FlightScanner(
    providers=[flight_provider, kiwi_provider],
    history_engine=history_engine,
    max_workers=1 if IS_LOW_MEMORY_CLOUD else 3,
    request_delay=0.45 if IS_LOW_MEMORY_CLOUD else 0.3,
)
adv_search_engine = AdvancedSearchEngine(
    flight_provider=flight_provider,
    kiwi_provider=kiwi_provider,
    history_engine=history_engine,
    smart_router=smart_router,
)

scan_state: dict[str, Any] = {
    "is_running": False,
    "current_destination": "",
    "completed": 0,
    "total": 0,
    "progress": 0.0,
    "last_run": None,
    "error": None,
}
scan_lock = threading.Lock()
scan_cancel_event = threading.Event()

recommendation_state: dict[str, Any] = {
    "is_running": False,
    "current_destination": "",
    "completed": 0,
    "total": 0,
    "progress": 0.0,
    "last_run": None,
    "error": None,
}
recommendation_lock = threading.Lock()
recommendation_cancel_event = threading.Event()

monitor_state: dict[str, Any] = {
    "enabled": False,
    "interval_minutes": 60,
    "last_auto_trigger": None,
}
monitor_stop_event = threading.Event()


_config_cache_lock = threading.Lock()
_config_cache: tuple[float, dict[str, Any] | None] = (0.0, None)
_validation_cache_lock = threading.Lock()
_validation_cache: tuple[float, dict[str, Any] | None] = (0.0, None)
_client_overview_cache_lock = threading.Lock()
_client_overview_cache: dict[str, tuple[float, dict[str, Any]]] = {}


def _ensure_future_date_window(dep_start: str | None, dep_end: str | None) -> tuple[str, str]:
    """Garante que a janela de varredura nunca fique no passado (ajusta mantendo largura se expirada)."""
    today = datetime.now().date()
    min_start = today + timedelta(days=2)
    try:
        s_dt = datetime.strptime((dep_start or "").strip(), "%Y-%m-%d").date()
        e_dt = datetime.strptime((dep_end or "").strip(), "%Y-%m-%d").date()
    except Exception:
        s_dt = min_start
        e_dt = min_start + timedelta(days=7)

    span = max(1, min(30, (e_dt - s_dt).days))
    if s_dt < min_start:
        s_dt = min_start
        if e_dt < s_dt:
            e_dt = s_dt + timedelta(days=span)
    return s_dt.strftime("%Y-%m-%d"), e_dt.strftime("%Y-%m-%d")


def load_config() -> dict[str, Any]:
    global _config_cache
    now = time.time()
    with _config_cache_lock:
        ts, cached = _config_cache
        if cached is not None and (now - ts) < 20.0:
            return json.loads(json.dumps(cached))

    cfg: dict[str, Any] = {}
    if getattr(history_engine, "use_turso", False):
        remote_cfg = history_engine.get_setting("config")
        if isinstance(remote_cfg, dict) and remote_cfg.get("search"):
            cfg = remote_cfg

    if not cfg and os.path.exists(CONFIG_PATH):
        try:
            with open(CONFIG_PATH, "r", encoding="utf-8") as f:
                cfg = json.load(f)
        except Exception as e:
            logger.error(f"Erro ao carregar {CONFIG_PATH}: {e}")
        if cfg and getattr(history_engine, "use_turso", False):
            history_engine.set_setting("config", cfg)

    search_cfg = cfg.setdefault("search", {})
    search_cfg["smart_routing"] = normalize_smart_routing_config(search_cfg.get("smart_routing"))
    with _config_cache_lock:
        _config_cache = (time.time(), json.loads(json.dumps(cfg)))
    return cfg


def save_config(cfg: dict[str, Any]) -> None:
    global _config_cache, _validation_cache
    search_cfg = cfg.setdefault("search", {})
    search_cfg["smart_routing"] = normalize_smart_routing_config(search_cfg.get("smart_routing"))
    try:
        with open(CONFIG_PATH, "w", encoding="utf-8") as f:
            json.dump(cfg, f, indent=2, ensure_ascii=False)
    except Exception as exc:
        logger.warning(f"Aviso ao gravar {CONFIG_PATH} em disco: {exc}")
    if getattr(history_engine, "use_turso", False):
        history_engine.set_setting("config", cfg)
    with _config_cache_lock:
        _config_cache = (time.time(), json.loads(json.dumps(cfg)))
    with _validation_cache_lock:
        _validation_cache = (0.0, None)
    with _client_overview_cache_lock:
        _client_overview_cache.clear()


def _get_all_active_airport_codes(destinations: list[dict[str, Any]]) -> list[str]:
    """Coleta todos os códigos IATA principais e alternativos ativos no config."""
    codes: list[str] = []
    for d in destinations:
        for airport in expand_destination_airports(d.get("code", ""), d.get("alt_airports")):
            if airport not in codes:
                codes.append(airport)
    return codes


def _get_configured_origins(search_cfg: dict[str, Any]) -> list[str]:
    """Retorna a lista normalizada e única de origens ativas configuradas pelo usuário."""
    raw = search_cfg.get("origins") or [search_cfg.get("origin", "GRU")]
    cleaned = list(dict.fromkeys(o.strip().upper() for o in raw if isinstance(o, str) and o.strip()))
    return cleaned or ["GRU"]


def run_full_scan_sync():
    """Executa a varredura de todos os destinos configurados (multi-origem e alt_airports) em background."""
    global scan_state
    with scan_lock:
        if scan_state["is_running"]:
            return
        scan_state["is_running"] = True
        scan_state["error"] = None
        scan_state["progress"] = 0.0
        scan_state["completed"] = 0

    cfg = load_config()
    kiwi_key = cfg.get("providers", {}).get("kiwi_api_key", "").strip()
    kiwi_provider.api_key = kiwi_key
    search_cfg = cfg.get("search", {})
    destinations = search_cfg.get("destinations", [])
    dep_start, dep_end = _ensure_future_date_window(
        search_cfg.get("departure_start_date"),
        search_cfg.get("departure_end_date"),
    )
    adults = search_cfg.get("adults", 1)
    children = search_cfg.get("children", 0)
    infants_on_lap = search_cfg.get("infants_on_lap", 0)
    carry_on_bags = search_cfg.get("carry_on_bags", 0)
    checked_bags = search_cfg.get("checked_bags", 0)
    seat_type = search_cfg.get("seat_type", "economy")
    max_stops = search_cfg.get("max_stops")
    currency = search_cfg.get("currency", "BRL")
    min_discount_pct = search_cfg.get("min_discount_percent_deal", 15.0)

    notifiers = []
    tg_cfg = cfg.get("notifications", {}).get("telegram", {})
    if tg_cfg.get("enabled", False):
        notifiers.append(TelegramNotifier(bot_token=tg_cfg.get("bot_token"), chat_id=tg_cfg.get("chat_id")))

    wa_cfg = cfg.get("notifications", {}).get("whatsapp", {})
    if wa_cfg.get("enabled", False):
        notifiers.append(
            WhatsAppNotifier(
                webhook_url=wa_cfg.get("webhook_url"),
                api_token=wa_cfg.get("api_token"),
                phone_number=wa_cfg.get("phone_number"),
            )
        )

    origins = search_cfg.get("origins") or [search_cfg.get("origin", "GRU")]
    scan_cancel_event.clear()
    try:
        total_steps = max(1, len(origins) * len(destinations))
        step_idx = 0
        for cur_orig in origins:
            if scan_cancel_event.is_set():
                break
            for dest_item in destinations:
                if scan_cancel_event.is_set():
                    logger.info("Varredura principal interrompida pelo usuário.")
                    scan_state["error"] = "Interrompido pelo usuário"
                    break

                step_idx += 1
                dest_code = dest_item.get("code")
                dest_name = dest_item.get("name", dest_code)
                alt_airports = dest_item.get("alt_airports")
                trip_type = dest_item.get("trip_type", search_cfg.get("default_trip_type", "round-trip"))
                min_stay = dest_item.get("min_stay_days", search_cfg.get("default_min_stay_days", 7))
                max_stay = dest_item.get("max_stay_days", search_cfg.get("default_max_stay_days", 12))
                alert_price = dest_item.get("alert_price_threshold")

                scan_state["current_destination"] = f"{cur_orig} -> {dest_code} ({dest_name})"

                def progress_callback(current, total, s_idx=step_idx):
                    overall_progress = ((s_idx - 1) / total_steps) + (current / max(1, total)) * (1 / total_steps)
                    scan_state["completed"] = current
                    scan_state["total"] = total
                    scan_state["progress"] = min(1.0, overall_progress)

                logger.info(f"Iniciando scan para {cur_orig} -> {dest_code} ({trip_type})...")
                offers = scanner.scan(
                    origin=cur_orig,
                    destination=dest_code,
                    trip_type=trip_type,
                    dep_start=dep_start,
                    dep_end=dep_end,
                    min_stay_days=min_stay,
                    max_stay_days=max_stay,
                    adults=adults,
                    children=children,
                    infants_on_lap=infants_on_lap,
                    carry_on_bags=carry_on_bags,
                    checked_bags=checked_bags,
                    currency=currency,
                    seat_type=seat_type,
                    max_stops=max_stops,
                    alert_price=alert_price,
                    min_discount_pct=min_discount_pct,
                    show_progress=False,
                    progress_callback=progress_callback,
                    cancel_event=scan_cancel_event,
                    alt_airports=alt_airports,
                )

                if scan_cancel_event.is_set():
                    logger.info("Varredura interrompida durante o destino.")
                    scan_state["error"] = "Interrompido pelo usuário"
                    break

                for offer in offers:
                    if offer.is_deal:
                        for notifier in notifiers:
                            if notifier.is_configured:
                                notifier.send_alert(offer, alert_price=alert_price)
                del offers
                gc.collect()

    except Exception as exc:
        logger.error(f"Erro durante varredura: {exc}", exc_info=True)
        scan_state["error"] = str(exc)
    finally:
        scan_state["is_running"] = False
        was_cancelled = scan_cancel_event.is_set()
        scan_state["progress"] = 1.0 if not was_cancelled else scan_state.get("progress", 0.0)
        status_suffix = " (Interrompido)" if was_cancelled else ""
        scan_state["last_run"] = datetime.now().strftime("%d/%m/%Y %H:%M:%S") + status_suffix
        logger.info(f"Varredura concluída{status_suffix}.")


def _autopilot_loop():
    """Daemon leve em background que aciona varredura periódica quando Auto-Pilot estiver ativo."""
    # Aguarda estabilização inicial após startup antes de checar disparo automático
    monitor_stop_event.wait(20.0)
    last_trigger_ts = 0.0
    while not monitor_stop_event.is_set():
        try:
            cfg = load_config()
            mon = cfg.get("monitoring", {})
            enabled = bool(mon.get("enabled", False))
            interval_min = max(5, int(mon.get("interval_minutes", 60) or 60))
            monitor_state["enabled"] = enabled
            monitor_state["interval_minutes"] = interval_min

            if enabled and not scan_state["is_running"] and not recommendation_state["is_running"]:
                now = time.time()
                if now - last_trigger_ts >= interval_min * 60:
                    last_trigger_ts = now
                    monitor_state["last_auto_trigger"] = datetime.now().strftime("%d/%m/%Y %H:%M:%S")
                    logger.info("[Auto-Pilot] Disparando varredura automática programada...")
                    threading.Thread(target=run_full_scan_sync, daemon=True).start()
        except Exception as exc:
            logger.debug(f"[Auto-Pilot] Aviso no loop: {exc}")
        monitor_stop_event.wait(30.0)


@app.on_event("startup")
def _on_startup():
    if os.path.isdir(STATIC_ASSETS_DIR):
        has_assets = any(r.path == "/assets" for r in app.routes)
        if not has_assets:
            app.mount("/assets", StaticFiles(directory=STATIC_ASSETS_DIR), name="assets")
    cfg = load_config()
    mon = cfg.get("monitoring", {})
    monitor_state["enabled"] = bool(mon.get("enabled", False))
    monitor_state["interval_minutes"] = int(mon.get("interval_minutes", 60) or 60)
    threading.Thread(target=_autopilot_loop, daemon=True).start()


def _refresh_strategy_links(strat: dict[str, Any], search_cfg: dict[str, Any]) -> dict[str, Any]:
    """
    Reconstrói em tempo real todos os links de compra (pernas, voo direto de referência e Multi-City)
    usando as configs atuais do usuário (malas, adultos, crianças, cabine, escalas e moeda),
    garantindo que estratégias antigas salvas no banco nunca sirvam links desatualizados.
    """
    if not isinstance(strat, dict):
        return strat
    legs = strat.get("legs") or []
    for lg in legs:
        if isinstance(lg, dict):
            validate_and_enrich_flight(lg, search_cfg)
    if len(legs) >= 1:
        strat["leg1"] = legs[0]
    if len(legs) >= 2:
        strat["leg2"] = legs[1]

    bf = strat.get("baseline_flight")
    if isinstance(bf, dict):
        validate_and_enrich_flight(bf, search_cfg, fallback_dest=str(strat.get("destination") or ""))

    if legs:
        mc_legs: list[tuple[str, str, str]] = [
            (str(lg.get("origin") or ""), str(lg.get("destination") or ""), str(lg.get("departure_date") or ""))
            for lg in legs
            if isinstance(lg, dict) and lg.get("origin") and lg.get("destination") and lg.get("departure_date")
        ]
        if (strat.get("trip_type") or "round-trip") == "round-trip":
            for lg in reversed(legs):
                if isinstance(lg, dict) and lg.get("return_date"):
                    mc_legs.append((str(lg.get("destination") or ""), str(lg.get("origin") or ""), str(lg.get("return_date") or "")))

        if mc_legs:
            adults = max(1, int(search_cfg.get("adults") or strat.get("adults") or 1))
            children = max(0, int(search_cfg.get("children") if search_cfg.get("children") is not None else (strat.get("children") or 0)))
            infants = max(0, int(search_cfg.get("infants_on_lap") or 0))
            carry = max(0, int(search_cfg.get("carry_on_bags") or 0))
            checked = max(0, int(search_cfg.get("checked_bags") or 0))
            seat = str(search_cfg.get("seat_type") or "economy")
            curr = str(search_cfg.get("currency") or strat.get("currency") or "BRL")
            max_stops = search_cfg.get("max_stops")

            strat["google_multicity_link"] = FlightUrlBuilder.google_multicity(
                mc_legs[:6],
                adults=adults,
                children=children,
                infants_on_lap=infants,
                carry_on_bags=carry,
                checked_bags=checked,
                seat_type=seat,
                currency=curr,
                max_stops=max_stops,
            )
            strat["kayak_multicity_link"] = FlightUrlBuilder.kayak_multicity(
                mc_legs[:6],
                adults=adults,
                children=children,
                infants_on_lap=infants,
                carry_on_bags=carry,
                checked_bags=checked,
                seat_type=seat,
                max_stops=max_stops,
            )
    return strat


@app.get("/healthz")
def healthcheck():
    """Healthcheck leve para deploy cloud (Render / HF Spaces) e Keep-Alive."""
    return {
        "status": "ok",
        "version": "3.0-client-intelligence",
        "service": "flydeal-intelligence",
        "storage": "turso-cloud" if getattr(history_engine, "use_turso", False) else "sqlite-local",
        "low_memory_mode": IS_LOW_MEMORY_CLOUD,
        "timestamp": datetime.now().isoformat(),
    }


@app.get("/", response_class=HTMLResponse)
async def serve_dashboard():
    """Entrega o frontend React + shadcn/ui compilado (ou fallback legado caso ausente)."""
    if os.path.exists(STATIC_INDEX_PATH):
        with open(STATIC_INDEX_PATH, "r", encoding="utf-8") as f:
            return HTMLResponse(content=f.read())
    if os.path.exists(TEMPLATES_PATH):
        with open(TEMPLATES_PATH, "r", encoding="utf-8") as f:
            return HTMLResponse(content=f.read())
    return HTMLResponse("<h1>Interface não encontrada</h1>", status_code=404)


@app.get("/api/config")
def get_config():
    """Retorna os parâmetros de configuração."""
    return load_config()


@app.post("/api/config")
def update_config(cfg: dict[str, Any]):
    """Atualiza as configurações e destinos."""
    save_config(cfg)
    mon = cfg.get("monitoring", {})
    monitor_state["enabled"] = bool(mon.get("enabled", False))
    monitor_state["interval_minutes"] = int(mon.get("interval_minutes", 60) or 60)
    return {"status": "ok", "message": "Configurações salvas com sucesso!"}


@app.get("/api/monitor/status")
def get_monitor_status():
    """Retorna o estado atual do Auto-Pilot."""
    return monitor_state


@app.post("/api/monitor/toggle")
def toggle_monitor(enabled: bool | None = None, interval_minutes: int | None = None):
    """Ativa ou desativa o monitoramento contínuo (Auto-Pilot) persistindo no config.json."""
    cfg = load_config()
    mon = cfg.setdefault("monitoring", {})
    new_state = (not bool(mon.get("enabled", False))) if enabled is None else bool(enabled)
    mon["enabled"] = new_state
    if interval_minutes is not None and interval_minutes >= 5:
        mon["interval_minutes"] = int(interval_minutes)
    save_config(cfg)

    monitor_state["enabled"] = new_state
    monitor_state["interval_minutes"] = int(mon.get("interval_minutes", 60) or 60)
    return {"status": "ok", **monitor_state}


def enrich_flight_links(
    f: dict[str, Any],
    search_cfg: dict[str, Any],
    fallback_dest: str = "",
    fallback_origin: str = "",
) -> dict[str, Any]:
    """Wrapper seguro que aplica validação estrita e geração de links via validators.py."""
    enriched, _ = validate_and_enrich_flight(
        f,
        search_cfg,
        fallback_dest=fallback_dest,
        fallback_origin=fallback_origin,
    )
    return enriched


COUNTRY_FLAGS = {
    "Brasil": "🇧🇷",
    "Portugal": "🇵🇹",
    "Espanha": "🇪🇸",
    "Itália": "🇮🇹",
    "França": "🇫🇷",
    "Estados Unidos": "🇺🇸",
    "Reino Unido": "🇬🇧",
    "Alemanha": "🇩🇪",
    "Holanda": "🇳🇱",
    "Suíça": "🇨🇭",
    "Irlanda": "🇮🇪",
    "Bélgica": "🇧🇪",
    "Argentina": "🇦🇷",
    "Chile": "🇨🇱",
    "Uruguai": "🇺🇾",
    "Peru": "🇵🇪",
    "Colômbia": "🇨🇴",
    "México": "🇲🇽",
    "Canadá": "🇨🇦",
    "Grécia": "🇬🇷",
    "Turquia": "🇹🇷",
    "Emirados Árabes": "🇦🇪",
    "Catar": "🇶🇦",
    "Japão": "🇯🇵",
}


def resolve_country(code: str, name: str) -> tuple[str, str]:
    code_upper = code.upper()
    code_to_country = {
        "GRU": "Brasil", "VCP": "Brasil", "CGH": "Brasil", "GIG": "Brasil", "SDU": "Brasil",
        "BSB": "Brasil", "CNF": "Brasil", "REC": "Brasil", "SSA": "Brasil", "FOR": "Brasil",
        "POA": "Brasil", "CWB": "Brasil", "FLN": "Brasil", "BEL": "Brasil", "MAO": "Brasil",
        "NAT": "Brasil", "MCZ": "Brasil", "GYN": "Brasil", "VIX": "Brasil",
        "LIS": "Portugal", "OPO": "Portugal", "FAO": "Portugal",
        "MAD": "Espanha", "BCN": "Espanha", "SVQ": "Espanha", "AGP": "Espanha",
        "FCO": "Itália", "CIA": "Itália", "MXP": "Itália", "LIN": "Itália", "VCE": "Itália", "NAP": "Itália",
        "CDG": "França", "ORY": "França",
        "MIA": "Estados Unidos", "MCO": "Estados Unidos", "FLL": "Estados Unidos",
        "JFK": "Estados Unidos", "EWR": "Estados Unidos", "BOS": "Estados Unidos",
        "ORD": "Estados Unidos", "LAX": "Estados Unidos", "LAS": "Estados Unidos", "SFO": "Estados Unidos",
        "YYZ": "Canadá",
        "CUN": "México",
        "EZE": "Argentina", "AEP": "Argentina",
        "SCL": "Chile",
        "MVD": "Uruguai",
        "LIM": "Peru",
        "BOG": "Colômbia",
        "LHR": "Reino Unido", "LGW": "Reino Unido",
        "FRA": "Alemanha", "BER": "Alemanha", "MUC": "Alemanha",
        "AMS": "Holanda",
        "ZRH": "Suíça", "GVA": "Suíça",
        "DUB": "Irlanda",
        "BRU": "Bélgica",
        "ATH": "Grécia",
        "IST": "Turquia",
        "DXB": "Emirados Árabes",
        "DOH": "Catar",
        "NRT": "Japão", "HND": "Japão",
    }
    if code_upper in code_to_country:
        country = code_to_country[code_upper]
    elif "," in name:
        country = name.split(",")[-1].strip()
    else:
        country = name.strip()
    flag = COUNTRY_FLAGS.get(country, "🌐")
    return country, flag


@app.get("/api/deals")
def get_deals(origin: str | None = None):
    """
    Retorna super promoções deduplicadas filtradas pelos destinos ativos do config.json,
    já enriquecidas com Smart Score, preço por pessoa e links validados.
    """
    cfg = load_config()
    kiwi_provider.api_key = cfg.get("providers", {}).get("kiwi_api_key", "").strip()
    search_cfg = cfg.get("search", {})
    eff_origin = origin.upper() if origin else "ALL"
    adults = search_cfg.get("adults", 1)
    children = search_cfg.get("children", 0)
    destinations = search_cfg.get("destinations", [])
    allowed_airports = _get_all_active_airport_codes(destinations)
    configured_origins = _get_configured_origins(search_cfg)

    deals = history_engine.get_all_promotions(
        adults=adults,
        children=children,
        limit=60,
        origin=eff_origin,
        allowed_destinations=allowed_airports,
        allowed_origins=configured_origins,
    )

    # Cache rápido de mediana/mínimo por destino para pontuar cada promoção (1 query bulk no Turso!)
    dest_baselines: dict[str, tuple[float | None, float | None]] = {}
    if getattr(history_engine, "use_turso", False) and destinations:
        bulk_sum = history_engine.get_bulk_destinations_summary(
            eff_origin, destinations, adults=adults, children=children, allowed_origins=configured_origins
        )
        for d_cfg in destinations:
            d_code = str(d_cfg.get("code") or "").upper()
            st_pair = bulk_sum.get(d_code)
            if st_pair:
                b_val = (st_pair[0].get("min_price"), st_pair[0].get("median_price"))
                for ap in expand_destination_airports(d_code, d_cfg.get("alt_airports")):
                    dest_baselines[ap] = b_val

    for d in deals:
        validate_and_enrich_flight(d, search_cfg)
        dest_key = (d.get("destination") or "").upper()
        if dest_key not in dest_baselines:
            st = history_engine.get_route_stats(
                eff_origin, dest_key, adults=adults, children=children,
                destinations=expand_destination_airports(dest_key),
                allowed_origins=configured_origins,
            )
            dest_baselines[dest_key] = (st.get("min_price"), st.get("median_price"))
        r_min, r_med = dest_baselines[dest_key]
        score, ppp = compute_smart_score(d, route_min=r_min, route_median=r_med)
        d["smart_score"] = score
        d["price_per_person"] = ppp

    if deals:
        best_val = max(deals, key=lambda x: (x.get("smart_score", 0), -float(x.get("price") or 999999)))
        best_val["is_best_value"] = True
        cheapest = min(deals, key=lambda x: float(x.get("price") or 999999))
        cheapest["is_cheapest"] = True

    return deals


def _build_18m_comparison_grid(
    monthly_stats: list[dict[str, Any]],
    strategies: list[dict[str, Any]],
    months_ahead: int = 18,
) -> list[dict[str, Any]]:
    """
    Constrói a grade completa dos próximos N meses (padrão 18 meses) comparando lado a lado:
    Voo Normal (Direto) vs Melhor Estratégia Jump em cada mês.
    """
    direct_by_ym: dict[str, dict[str, Any]] = {}
    for m in monthly_stats or []:
        ym = m.get("year_month")
        if not ym or m.get("min_price") is None:
            continue
        cur = direct_by_ym.get(ym)
        if cur is None or float(m["min_price"]) < float(cur["min_price"]):
            direct_by_ym[ym] = m

    jump_by_ym: dict[str, dict[str, Any]] = {}
    for s in strategies or []:
        ym = s.get("year_month")
        if not ym:
            continue
        cur = jump_by_ym.get(ym)
        s_sav = float(s.get("net_savings_brl") if s.get("net_savings_brl") is not None else (s.get("net_savings") or 0.0))
        s_tot = float(s.get("total_price_brl") or s.get("total_price") or 999999.0)
        if cur is None:
            jump_by_ym[ym] = s
        else:
            c_sav = float(cur.get("net_savings_brl") if cur.get("net_savings_brl") is not None else (cur.get("net_savings") or 0.0))
            c_tot = float(cur.get("total_price_brl") or cur.get("total_price") or 999999.0)
            if (s.get("is_cheaper_than_direct") and not cur.get("is_cheaper_than_direct")) or (
                s_sav > c_sav or (s_sav == c_sav and s_tot < c_tot)
            ):
                jump_by_ym[ym] = s

    grid: list[dict[str, Any]] = []
    for ym in generate_18_month_keys(months_ahead):
        dm = direct_by_ym.get(ym)
        jm = jump_by_ym.get(ym)

        direct_price = round(float(dm["min_price"]), 2) if (dm and dm.get("min_price") is not None) else None
        if direct_price is None and jm and (jm.get("baseline_price_brl") or jm.get("baseline_price")):
            direct_price = round(float(jm.get("baseline_price_brl") or jm.get("baseline_price")), 2)

        jump_price = round(float(jm.get("total_price_brl") or jm.get("total_price")), 2) if jm else None
        jump_savings = (
            round(direct_price - jump_price, 2)
            if (direct_price is not None and jump_price is not None)
            else (round(float(jm.get("net_savings_brl") or jm.get("net_savings") or 0.0), 2) if jm else 0.0)
        )
        jump_savings_pct = (
            round((jump_savings / direct_price) * 100.0, 1)
            if (direct_price and direct_price > 0 and jump_price is not None)
            else (float(jm.get("savings_pct") or 0.0) if jm else 0.0)
        )
        jump_cheaper = bool(jump_price is not None and (direct_price is None or jump_price < direct_price))

        if jump_price is not None and jump_cheaper:
            winner = "jump"
        elif direct_price is not None:
            winner = "direct"
        else:
            winner = "pending"

        grid.append({
            "year_month": ym,
            "month_name": format_month_name(ym),
            "direct_price": direct_price,
            "direct_airline": (dm.get("cheapest_airline") if dm else None) or ((jm.get("baseline_flight") or {}).get("airlines") if jm else None),
            "direct_provider": (dm.get("cheapest_provider") if dm else None) or ((jm.get("baseline_flight") or {}).get("provider") if jm else None),
            "direct_origin": (dm.get("origin") if dm else None) or (jm.get("origin") if jm else None),
            "direct_destination": (dm.get("destination") if dm else None) or (jm.get("destination") if jm else None),
            "direct_date": (dm.get("cheapest_date") if dm else None) or ((jm.get("baseline_flight") or {}).get("departure_date") if jm else None),
            "direct_return_date": (dm.get("cheapest_return_date") if dm else None) or ((jm.get("baseline_flight") or {}).get("return_date") if jm else None),
            "direct_link": (dm.get("provider_link") or dm.get("google_link")) if dm else None,
            "direct_samples": int(dm.get("total_samples") or 0) if dm else 0,
            "jump_price": jump_price,
            "jump_path": jm.get("path_label") if jm else None,
            "jump_jumps": int(jm.get("jumps") or 1) if jm else None,
            "jump_destination": jm.get("destination") if jm else None,
            "jump_savings": jump_savings,
            "jump_savings_pct": jump_savings_pct,
            "jump_is_cheaper": jump_cheaper,
            "winner": winner,
        })
    return grid


@app.get("/api/overview")
def get_overview(origin: str | None = None):
    """Retorna visão geral de todos os destinos com mediana, termômetro, cobertura 18M e melhor Jump."""
    cfg = load_config()
    kiwi_provider.api_key = cfg.get("providers", {}).get("kiwi_api_key", "").strip()
    search_cfg = cfg.get("search", {})
    eff_origin = origin.upper() if origin else search_cfg.get("origin", "GRU")
    destinations = search_cfg.get("destinations", [])
    configured_origins = _get_configured_origins(search_cfg)
    adults = search_cfg.get("adults", 1)
    children = search_cfg.get("children", 0)
    sr_cfg = normalize_smart_routing_config(search_cfg.get("smart_routing"))

    bulk_turso = (
        history_engine.get_bulk_destinations_summary(
            eff_origin, destinations, adults=adults, children=children, allowed_origins=configured_origins
        )
        if getattr(history_engine, "use_turso", False)
        else None
    )

    # 1 única query para mapear a melhor estratégia/jump de cada destino monitorado
    all_strats = history_engine.get_smart_strategies(
        origin=eff_origin,
        allowed_origins=configured_origins,
        max_jumps=3,
        adults=adults,
        children=children,
        limit=250,
    )
    best_strat_by_dest: dict[str, dict[str, Any]] = {}
    for st in all_strats:
        dcode = (st.get("destination") or "").upper()
        if not dcode:
            continue
        cur = best_strat_by_dest.get(dcode)
        st_sav = float(st.get("net_savings_brl") if st.get("net_savings_brl") is not None else (st.get("net_savings") or 0.0))
        st_tot = float(st.get("total_price_brl") or st.get("total_price") or 999999.0)
        if cur is None:
            best_strat_by_dest[dcode] = st
        else:
            c_sav = float(cur.get("net_savings_brl") if cur.get("net_savings_brl") is not None else (cur.get("net_savings") or 0.0))
            c_tot = float(cur.get("total_price_brl") or cur.get("total_price") or 999999.0)
            if (st.get("is_cheaper_than_direct") and not cur.get("is_cheaper_than_direct")) or (
                st_sav > c_sav or (st_sav == c_sav and st_tot < c_tot)
            ):
                best_strat_by_dest[dcode] = st

    overview = {}
    for d in destinations:
        code = d.get("code", "").upper()
        alt_airports = d.get("alt_airports")
        airports = expand_destination_airports(code, alt_airports)
        trip_type = d.get("trip_type") or search_cfg.get("default_trip_type", "round-trip")
        alert_price = d.get("alert_price_threshold")

        if bulk_turso is not None and code in bulk_turso:
            stats, monthly = bulk_turso[code]
        else:
            stats = history_engine.get_route_stats(
                eff_origin, code, trip_type=trip_type, adults=adults, children=children,
                destinations=airports, alert_price=alert_price,
                allowed_origins=configured_origins,
            )
            monthly = history_engine.get_monthly_stats(
                eff_origin, code, trip_type=trip_type, adults=adults, children=children,
                destinations=airports,
                allowed_origins=configured_origins,
            )

        cf = stats.get("cheapest_flight")
        if cf:
            validate_and_enrich_flight(cf, search_cfg, fallback_dest=code)
            score, ppp = compute_smart_score(cf, route_min=stats.get("min_price"), route_median=stats.get("median_price"))
            cf["smart_score"] = score
            cf["price_per_person"] = ppp

        if monthly.get("best_month"):
            bm = monthly["best_month"]
            bm["destination"] = bm.get("destination") or code
            validate_and_enrich_flight(bm, search_cfg, fallback_dest=code)

        for m in monthly.get("months", []):
            m["destination"] = m.get("destination") or code
            validate_and_enrich_flight(m, search_cfg, fallback_dest=code)

        bs = best_strat_by_dest.get(code)
        best_strategy_summary = (
            {
                "id": bs.get("id"),
                "path_label": bs.get("path_label"),
                "hubs": bs.get("hubs") or [],
                "jumps": int(bs.get("jumps") or 1),
                "year_month": bs.get("year_month"),
                "month_name": bs.get("month_name"),
                "total_price": bs.get("total_price"),
                "baseline_price": bs.get("baseline_price"),
                "net_savings": bs.get("net_savings"),
                "savings_pct": bs.get("savings_pct"),
                "is_cheaper_than_direct": bool(bs.get("is_cheaper_than_direct")),
                "strategy_label": bs.get("strategy_label"),
            }
            if bs
            else None
        )

        overview[code] = {
            "code": code,
            "name": d.get("name", code),
            "alt_airports": alt_airports or airports[1:],
            "origins": d.get("origins") or configured_origins,
            "trip_type": trip_type,
            "min_stay_days": d.get("min_stay_days", search_cfg.get("default_min_stay_days", 7)),
            "max_stay_days": d.get("max_stay_days", search_cfg.get("default_max_stay_days", 12)),
            "alert_price_threshold": alert_price,
            "max_jumps": d.get("max_jumps", sr_cfg["max_jumps"]),
            "preferred_hubs": d.get("preferred_hubs") or [],
            "min_price": stats.get("min_price"),
            "avg_price": stats.get("avg_price"),
            "median_price": stats.get("median_price"),
            "p10_price": stats.get("p10_price"),
            "live_min_price": stats.get("live_min_price"),
            "decision": stats.get("decision"),
            "cheapest_provider": stats.get("cheapest_provider", "Google Flights"),
            "cheapest_airline": stats.get("cheapest_airline", "N/A"),
            "cheapest_flight": cf,
            "smart_score": cf.get("smart_score") if cf else None,
            "total_samples": stats.get("total_samples", 0),
            "months_covered": len(monthly.get("months", [])),
            "best_month": monthly.get("best_month"),
            "best_strategy": best_strategy_summary,
        }
    return overview


@app.get("/api/country-rankings")
def get_country_rankings(origin: str | None = None):
    """
    Retorna a tabela de ranking por país pesquisado, ordenando do país com menor tarifa
    para o mais caro, com média ponderada real, mediana, links validados e insights inteligentes.
    """
    cfg = load_config()
    search_cfg = cfg.get("search", {})
    eff_origin = origin.upper() if origin else search_cfg.get("origin", "GRU")
    destinations = search_cfg.get("destinations", [])
    configured_origins = _get_configured_origins(search_cfg)
    adults = search_cfg.get("adults", 1)
    children = search_cfg.get("children", 0)

    bulk_turso = (
        history_engine.get_bulk_destinations_summary(
            eff_origin, destinations, adults=adults, children=children, allowed_origins=configured_origins
        )
        if getattr(history_engine, "use_turso", False)
        else None
    )

    country_groups: dict[str, list[dict[str, Any]]] = {}
    for d in destinations:
        code = d.get("code", "").upper()
        name = d.get("name", code)
        country, _ = resolve_country(code, name)
        country_groups.setdefault(country, []).append(d)

    rankings = []
    for country, dest_list in country_groups.items():
        flag = COUNTRY_FLAGS.get(country, "🌐")
        cities_data = []
        total_samples = 0
        min_price = None
        cheapest_flight = None
        cheapest_dest = None
        best_month = None

        weighted_avg_num = 0.0
        weighted_avg_den = 0
        city_medians: list[float] = []

        for d in dest_list:
            code = d.get("code", "").upper()
            airports = expand_destination_airports(code, d.get("alt_airports"))
            trip_type = d.get("trip_type")
            alert_price = d.get("alert_price_threshold")

            if bulk_turso is not None and code in bulk_turso:
                stats, monthly = bulk_turso[code]
            else:
                stats = history_engine.get_route_stats(
                    eff_origin, code, trip_type=trip_type, adults=adults, children=children,
                    destinations=airports, alert_price=alert_price,
                    allowed_origins=configured_origins,
                )
                monthly = history_engine.get_monthly_stats(
                    eff_origin, code, trip_type=trip_type, adults=adults, children=children,
                    destinations=airports,
                    allowed_origins=configured_origins,
                )

            samples = int(stats.get("total_samples", 0))
            total_samples += samples
            p = stats.get("min_price")
            c_avg = stats.get("avg_price")
            c_med = stats.get("median_price")

            if c_avg is not None and samples > 0:
                weighted_avg_num += float(c_avg) * samples
                weighted_avg_den += samples
            if c_med is not None:
                city_medians.append(float(c_med))

            if p is not None and (min_price is None or p < min_price):
                min_price = p
                cf_raw = stats.get("cheapest_flight") or {}
                cheapest_dest = {
                    "code": code,
                    "airport_code": cf_raw.get("destination") or code,
                    "name": d.get("name", code),
                    "price": round(float(p), 2),
                    "airline": stats.get("cheapest_airline", "N/A"),
                    "provider": stats.get("cheapest_provider", "Google Flights"),
                    "origin": cf_raw.get("origin") or ("GRU" if eff_origin == "ALL" else eff_origin),
                    "decision": stats.get("decision"),
                }
                cheapest_flight = cf_raw if cf_raw else None

            m_bm = monthly.get("best_month")
            if m_bm and m_bm.get("min_price") is not None:
                if best_month is None or m_bm["min_price"] < best_month["min_price"]:
                    best_month = dict(m_bm)
                    best_month["city"] = code
                    best_month["destination"] = best_month.get("destination") or code

            cities_data.append({
                "code": code,
                "name": d.get("name", code),
                "min_price": p,
                "median_price": c_med,
                "avg_price": c_avg,
                "airline": stats.get("cheapest_airline", "N/A"),
                "provider": stats.get("cheapest_provider", "Google Flights"),
                "total_samples": samples,
                "decision": stats.get("decision"),
            })

        avg_price = round(weighted_avg_num / weighted_avg_den, 2) if weighted_avg_den > 0 else None
        median_price = round(min(city_medians), 2) if city_medians else avg_price

        if cheapest_flight:
            fallback_c = cheapest_dest["code"] if cheapest_dest else ""
            validate_and_enrich_flight(cheapest_flight, search_cfg, fallback_dest=fallback_c)
            score, ppp = compute_smart_score(cheapest_flight, route_min=min_price, route_median=median_price)
            cheapest_flight["smart_score"] = score
            cheapest_flight["price_per_person"] = ppp

        if best_month:
            bm_dest = best_month.get("destination") or best_month.get("city") or (cheapest_dest["code"] if cheapest_dest else "")
            bm_orig = best_month.get("origin") or (cheapest_dest["origin"] if cheapest_dest else ("GRU" if eff_origin == "ALL" else eff_origin))
            validate_and_enrich_flight(best_month, search_cfg, fallback_dest=bm_dest, fallback_origin=bm_orig)

        rankings.append({
            "country": country,
            "flag": flag,
            "min_price": round(float(min_price), 2) if min_price is not None else None,
            "avg_price": avg_price,
            "median_price": median_price,
            "cheapest_destination": cheapest_dest,
            "cheapest_flight": cheapest_flight,
            "best_month": best_month,
            "cities": cities_data,
            "total_cities": len(dest_list),
            "total_samples": total_samples,
            "has_data": min_price is not None,
        })

    with_data = [r for r in rankings if r["has_data"]]
    without_data = [r for r in rankings if not r["has_data"]]
    with_data.sort(key=lambda r: r["min_price"])

    for idx, r in enumerate(with_data, start=1):
        r["rank"] = idx
        if idx == 1:
            r["badge"] = "CAMPEÃO DE MENOR PREÇO 🥇"
        elif idx == 2:
            r["badge"] = "VICE-CAMPEÃO 🥈"
        elif idx == 3:
            r["badge"] = "3º LUGAR 🥉"
        else:
            r["badge"] = f"TOP {idx}"

    for r in without_data:
        r["rank"] = "--"
        r["badge"] = "AGUARDANDO SCAN"

    combined = with_data + without_data

    # Gera insights inteligentes comparativos entre países e aeroportos
    smart_insights: list[str] = []
    euro_countries = [r for r in with_data if r["country"] in {"Portugal", "Espanha", "Itália", "França", "Reino Unido", "Alemanha"}]
    if len(euro_countries) >= 2:
        first_eu = euro_countries[0]
        last_eu = euro_countries[-1]
        diff = round(last_eu["min_price"] - first_eu["min_price"], 2)
        if diff >= 300:
            smart_insights.append(
                f"💡 Estratégia Hub Europa: entrar por {first_eu['country']} ({first_eu['cheapest_destination']['name'].split(',')[0]}) "
                f"sai R$ {diff:,.0f} mais barato que voar direto para {last_eu['country']}.".replace(",", ".")
            )

    if len(with_data) >= 1:
        top1 = with_data[0]
        if top1.get("best_month") and top1["best_month"].get("month_name"):
            smart_insights.append(
                f"🗓️ Melhor janela geral: {top1['country']} ({top1['cheapest_destination']['code']}) atinge o piso em "
                f"{top1['best_month']['month_name']} por R$ {top1['best_month']['min_price']:,.0f}.".replace(",", ".")
            )

    if eff_origin == "ALL":
        vcp_wins = [r["country"] for r in with_data if (r.get("cheapest_destination") or {}).get("origin") == "VCP"]
        if vcp_wins:
            smart_insights.append(
                f"🛫 Viracopos (VCP) lidera o menor preço em: {', '.join(vcp_wins)}."
            )
        else:
            smart_insights.append(
                "🛫 Guarulhos (GRU) apresenta hoje as menores tarifas entre os aeroportos pesquisados; use o filtro VCP para acompanhar voos diretos da Azul."
            )

    return {
        "origin": eff_origin,
        "available_origins": search_cfg.get("available_origins", [
            {"code": "GRU", "name": "São Paulo (Guarulhos)"},
            {"code": "VCP", "name": "Campinas (Viracopos)"},
        ]),
        "total_countries": len(combined),
        "smart_insights": smart_insights,
        "rankings": combined,
    }


@app.get("/api/flights/{dest_code}")
def get_destination_flights(dest_code: str, origin: str | None = None):
    """Retorna estatísticas robustas, termômetro de compra, ranking deduplicado com Smart Score e validação."""
    cfg = load_config()
    kiwi_provider.api_key = cfg.get("providers", {}).get("kiwi_api_key", "").strip()
    search_cfg = cfg.get("search", {})
    eff_origin = origin.upper() if origin else search_cfg.get("origin", "GRU")
    dest_code = dest_code.upper()
    adults = search_cfg.get("adults", 1)
    children = search_cfg.get("children", 0)

    dest_item = next(
        (d for d in search_cfg.get("destinations", []) if d.get("code", "").upper() == dest_code),
        None,
    )
    trip_type = dest_item.get("trip_type") if dest_item else None
    alert_price = dest_item.get("alert_price_threshold") if dest_item else None
    airports = expand_destination_airports(dest_code, dest_item.get("alt_airports") if dest_item else None)
    configured_origins = _get_configured_origins(search_cfg)

    stats = history_engine.get_route_stats(
        eff_origin, dest_code, trip_type=trip_type, adults=adults, children=children,
        destinations=airports, alert_price=alert_price,
        allowed_origins=configured_origins,
    )
    monthly = history_engine.get_monthly_stats(
        eff_origin, dest_code, trip_type=trip_type, adults=adults, children=children,
        destinations=airports,
        allowed_origins=configured_origins,
    )
    rankings = history_engine.get_latest_rankings(
        eff_origin, dest_code, trip_type=trip_type, adults=adults, children=children,
        limit=40, destinations=airports,
        allowed_origins=configured_origins,
    )
    trends = history_engine.get_price_trends_by_date(
        eff_origin, dest_code, adults=adults, children=children, destinations=airports,
        allowed_origins=configured_origins,
    )

    route_min = stats.get("min_price")
    route_med = stats.get("median_price")

    for f in rankings:
        validate_and_enrich_flight(f, search_cfg, fallback_dest=dest_code)
        score, ppp = compute_smart_score(f, route_min=route_min, route_median=route_med)
        f["smart_score"] = score
        f["price_per_person"] = ppp

    if rankings:
        rankings[0]["is_cheapest"] = True
        best_val = max(rankings, key=lambda r: (r.get("smart_score", 0), -float(r.get("price") or 999999)))
        best_val["is_best_value"] = True

    if stats.get("cheapest_flight"):
        cf = stats["cheapest_flight"]
        validate_and_enrich_flight(cf, search_cfg, fallback_dest=dest_code)
        score, ppp = compute_smart_score(cf, route_min=route_min, route_median=route_med)
        cf["smart_score"] = score
        cf["price_per_person"] = ppp

    if monthly.get("best_month"):
        bm = monthly["best_month"]
        bm["destination"] = bm.get("destination") or dest_code
        validate_and_enrich_flight(bm, search_cfg, fallback_dest=dest_code)

    for m in monthly.get("months", []):
        m["destination"] = m.get("destination") or dest_code
        validate_and_enrich_flight(m, search_cfg, fallback_dest=dest_code)

    validation_report = audit_payload_batch(rankings, search_cfg)

    sr_cfg = normalize_smart_routing_config(search_cfg.get("smart_routing"))
    eff_dest_max_jumps = int(dest_item.get("max_jumps")) if (dest_item and dest_item.get("max_jumps")) else sr_cfg["max_jumps"]
    dest_strategies = history_engine.get_smart_strategies(
        origin=eff_origin,
        destination=dest_code,
        allowed_origins=configured_origins,
        max_jumps=max(eff_dest_max_jumps, sr_cfg["max_jumps"]),
        adults=adults,
        children=children,
        limit=80,
    )
    for st_item in dest_strategies:
        _refresh_strategy_links(st_item, search_cfg)
    full_18m_grid = _build_18m_comparison_grid(monthly.get("months", []), dest_strategies, months_ahead=18)

    return {
        "destination": dest_code,
        "airports_included": airports,
        "origin": eff_origin,
        "trip_type": trip_type,
        "alert_price_threshold": alert_price,
        "route_config": dest_item or _build_default_destination(dest_code, search_cfg=search_cfg),
        "stats": stats,
        "decision": stats.get("decision"),
        "best_month": monthly.get("best_month"),
        "monthly_stats": monthly.get("months", []),
        "full_18m_grid": full_18m_grid,
        "flights": rankings,
        "trends": trends,
        "smart_strategies": dest_strategies,
        "smart_routing_config": sr_cfg,
        "validation": validation_report,
        "search_params": {
            "adults": adults,
            "children": children,
            "carry_on_bags": search_cfg.get("carry_on_bags", 0),
            "checked_bags": search_cfg.get("checked_bags", 0),
            "seat_type": search_cfg.get("seat_type", "economy"),
        },
    }


@app.get("/api/health/validation")
def validate_system_health(force: bool = False):
    """
    Endpoint de auditoria ponta-a-ponta: verifica integridade do banco, links de compra,
    ausência de duplicatas reais em cada lista e sincronização de passageiros/bagagens em toda a API.
    Usa cache curto (30s) para evitar dezenas de queries redundantes em nuvem.
    """
    global _validation_cache
    if not force:
        with _validation_cache_lock:
            ts, cached = _validation_cache
            if cached is not None and (time.time() - ts) < 30.0:
                return cached

    cfg = load_config()
    search_cfg = cfg.get("search", {})
    destinations = search_cfg.get("destinations", [])
    allowed_airports = _get_all_active_airport_codes(destinations)
    configured_origins = _get_configured_origins(search_cfg)

    db_diag = history_engine.get_database_diagnostics(
        allowed_destinations=allowed_airports,
        allowed_origins=configured_origins,
    )

    # Audita ao vivo cada domínio no seu escopo para detectar duplicatas reais sem falsos positivos cruzados
    country_resp = get_country_rankings(origin="ALL")
    deals_resp = get_deals(origin="ALL")

    country_items: list[dict[str, Any]] = []
    for r in country_resp.get("rankings", []):
        if r.get("cheapest_flight"):
            country_items.append(r["cheapest_flight"])

    bm_items: list[dict[str, Any]] = []
    for r in country_resp.get("rankings", []):
        if r.get("best_month"):
            bm_items.append(r["best_month"])

    deals_audit = audit_payload_batch(deals_resp[:30], search_cfg)
    countries_audit = audit_payload_batch(country_items, search_cfg)
    bm_audit = audit_payload_batch(bm_items, search_cfg)

    sample_dest_audits = []
    if not getattr(history_engine, "use_turso", False):
        for d in destinations[:2]:
            d_resp = get_destination_flights(d.get("code", "LIS"), origin="ALL")
            sample_dest_audits.append(d_resp["validation"])

    all_audits = [deals_audit, countries_audit, bm_audit, *sample_dest_audits]
    adv_state = adv_search_engine.get_state()
    if adv_state.get("validation") and adv_state["validation"].get("checked_count", 0) > 0:
        all_audits.append(adv_state["validation"])
    checked_total = sum(a["checked_count"] for a in all_audits)
    valid_total = sum(a["valid_count"] for a in all_audits)
    dupes_total = sum(a["duplicates_found"] for a in all_audits)
    pax_synced = all(a["passengers_synced"] for a in all_audits)

    warnings: list[str] = []
    for a in all_audits:
        for w in a["warnings"]:
            if w not in warnings:
                warnings.append(w)

    if db_diag.get("invalid_price_records", 0) > 0:
        warnings.append(f"{db_diag['invalid_price_records']} registros no SQLite com preço <= 0.")

    origins = search_cfg.get("origins") or [search_cfg.get("origin", "GRU")]
    by_origin = db_diag.get("records_by_origin", {})
    missing_origins = [o for o in origins if by_origin.get(o, 0) == 0]

    is_valid = len(warnings) == 0 and valid_total == checked_total and dupes_total == 0
    valid_pct = round((valid_total / checked_total) * 100.0, 1) if checked_total > 0 else 100.0

    report = {
        "status": "ok" if is_valid else "warning",
        "is_valid": is_valid,
        "valid_links_pct": valid_pct,
        "checked_items": checked_total,
        "valid_items": valid_total,
        "duplicates_found": dupes_total,
        "passengers_synced": pax_synced,
        "warnings": warnings[:10],
        "missing_origins_pending_scan": missing_origins,
        "database": db_diag,
        "providers": {
            "google_flights": {"enabled": bool(cfg.get("providers", {}).get("google_flights", True)), "status": "Ativo"},
            "kiwi_graphql": {"enabled": True, "status": "Ativo (Gratuito)"},
        },
        "active_filter_summary": {
            "origins": origins,
            "destinations_count": len(destinations),
            "airports_monitored": allowed_airports,
            "adults": search_cfg.get("adults", 1),
            "children": search_cfg.get("children", 0),
            "carry_on_bags": search_cfg.get("carry_on_bags", 0),
            "checked_bags": search_cfg.get("checked_bags", 0),
            "seat_type": search_cfg.get("seat_type", "economy"),
        },
        "checked_at": datetime.now().isoformat(),
    }
    with _validation_cache_lock:
        _validation_cache = (time.time(), report)
    return report


@app.post("/api/scan")
def trigger_scan(force: bool = False):
    """Gatilho imediato (thread daemon não-bloqueante) para iniciar nova varredura em background."""
    if scan_state["is_running"]:
        return {"status": "running", "message": "Varredura já está em andamento."}
    if recommendation_state["is_running"]:
        if force:
            logger.info("Forçando parada da recomendação para iniciar varredura principal...")
            recommendation_cancel_event.set()
        else:
            return {"status": "busy", "message": "A análise de 18 meses está em andamento. Pare-a antes ou use Forçar."}

    threading.Thread(target=run_full_scan_sync, daemon=True).start()
    return {"status": "started", "message": "Varredura iniciada em segundo plano!"}


@app.get("/api/scan/status")
def get_scan_status():
    """Consulta o progresso da varredura atual."""
    return scan_state


def run_recommendation_scan_sync():
    """Varre datas amostrais (terças/quartas + Zoom-In) nos próximos 18 meses para todos os destinos."""
    global recommendation_state
    with recommendation_lock:
        if recommendation_state["is_running"]:
            return
        recommendation_state["is_running"] = True
        recommendation_state["error"] = None
        recommendation_state["progress"] = 0.0
        recommendation_state["completed"] = 0

    cfg = load_config()
    kiwi_provider.api_key = cfg.get("providers", {}).get("kiwi_api_key", "").strip()
    search_cfg = cfg.get("search", {})
    destinations = search_cfg.get("destinations", [])
    adults = search_cfg.get("adults", 1)
    children = search_cfg.get("children", 0)
    infants_on_lap = search_cfg.get("infants_on_lap", 0)
    carry_on_bags = search_cfg.get("carry_on_bags", 0)
    checked_bags = search_cfg.get("checked_bags", 0)
    seat_type = search_cfg.get("seat_type", "economy")
    max_stops = search_cfg.get("max_stops")
    currency = search_cfg.get("currency", "BRL")
    min_discount_pct = search_cfg.get("min_discount_percent_deal", 15.0)

    origins = search_cfg.get("origins") or [search_cfg.get("origin", "GRU")]
    recommendation_cancel_event.clear()
    try:
        total_steps = max(1, len(origins) * len(destinations))
        step_idx = 0
        for cur_orig in origins:
            if recommendation_cancel_event.is_set():
                break
            for dest_item in destinations:
                if recommendation_cancel_event.is_set():
                    logger.info("Varredura de recomendação interrompida pelo usuário.")
                    recommendation_state["error"] = "Interrompida pelo usuário"
                    break

                step_idx += 1
                dest_code = dest_item.get("code")
                dest_name = dest_item.get("name", dest_code)
                alt_airports = dest_item.get("alt_airports")
                trip_type = dest_item.get("trip_type", search_cfg.get("default_trip_type", "round-trip"))
                min_stay = dest_item.get("min_stay_days", search_cfg.get("default_min_stay_days", 7))
                max_stay = dest_item.get("max_stay_days", search_cfg.get("default_max_stay_days", 12))
                alert_price = dest_item.get("alert_price_threshold")

                recommendation_state["current_destination"] = f"{cur_orig} -> {dest_code} ({dest_name})"

                def progress_callback(current, total, s_idx=step_idx):
                    overall = ((s_idx - 1) / total_steps) + (current / max(1, total)) * (1 / total_steps)
                    recommendation_state["completed"] = current
                    recommendation_state["total"] = total
                    recommendation_state["progress"] = min(1.0, overall)

                logger.info(f"[Recomendação] Varrendo 18 meses para {cur_orig} -> {dest_code} ({trip_type})...")
                scanner.scan_best_months(
                    origin=cur_orig,
                    destination=dest_code,
                    trip_type=trip_type,
                    min_stay_days=min_stay,
                    max_stay_days=max_stay,
                    adults=adults,
                    children=children,
                    infants_on_lap=infants_on_lap,
                    carry_on_bags=carry_on_bags,
                    checked_bags=checked_bags,
                    currency=currency,
                    seat_type=seat_type,
                    max_stops=max_stops,
                    alert_price=alert_price,
                    min_discount_pct=min_discount_pct,
                    months_ahead=18,
                    samples_per_month=3,
                    progress_callback=progress_callback,
                    cancel_event=recommendation_cancel_event,
                    alt_airports=alt_airports,
                )

                if recommendation_cancel_event.is_set():
                    logger.info("Varredura de recomendação interrompida durante o destino.")
                    recommendation_state["error"] = "Interrompida pelo usuário"
                    break
                gc.collect()

        # Fase Inteligente Pós-18M: descobre Estratégias & Jumps (padrão 1 salto, configurável até 3)
        sr_cfg = normalize_smart_routing_config(search_cfg.get("smart_routing"))
        if not recommendation_cancel_event.is_set() and sr_cfg["enabled"] and sr_cfg["include_in_18m_scan"]:
            recommendation_state["current_destination"] = (
                f"Calculando Estratégias & Jumps 18M (até {sr_cfg['max_jumps']} salto(s))..."
            )
            logger.info(
                f"[Recomendação] Executando motor de Estratégias & Jumps 18M (max_jumps={sr_cfg['max_jumps']})..."
            )
            smart_router.run_configured_18m_scan(
                cfg=cfg,
                fetch_live=True,
                external_cancel_event=recommendation_cancel_event,
            )

    except Exception as exc:
        logger.error(f"Erro durante varredura de recomendação: {exc}", exc_info=True)
        recommendation_state["error"] = str(exc)
    finally:
        recommendation_state["is_running"] = False
        was_cancelled = recommendation_cancel_event.is_set()
        recommendation_state["progress"] = 1.0 if not was_cancelled else recommendation_state.get("progress", 0.0)
        status_suffix = " (Interrompida)" if was_cancelled else ""
        recommendation_state["last_run"] = datetime.now().strftime("%d/%m/%Y %H:%M:%S") + status_suffix
        logger.info(f"Varredura de recomendação de melhor mês concluída{status_suffix}.")


@app.post("/api/scan/stop")
def stop_scan():
    """Interrompe imediatamente a varredura principal em andamento."""
    if scan_state["is_running"]:
        scan_cancel_event.set()
        return {"status": "stopping", "message": "Solicitação de parada enviada com sucesso."}
    return {"status": "idle", "message": "Nenhuma varredura em andamento."}


@app.post("/api/recommendation-scan/stop")
def stop_recommendation_scan():
    """Interrompe imediatamente a análise de recomendação de melhor mês em andamento."""
    if recommendation_state["is_running"]:
        recommendation_cancel_event.set()
        return {"status": "stopping", "message": "Solicitação de parada da recomendação enviada com sucesso."}
    return {"status": "idle", "message": "Nenhuma análise de recomendação em andamento."}


@app.post("/api/recommendation-scan")
def trigger_recommendation_scan(force: bool = False):
    """Dispara varredura inteligente de 18 meses em thread daemon não-bloqueante."""
    if recommendation_state["is_running"]:
        return {"status": "running", "message": "Varredura de recomendação já está em andamento."}
    if scan_state["is_running"]:
        if force:
            logger.info("Forçando parada da varredura principal para iniciar a recomendação...")
            scan_cancel_event.set()
        else:
            return {"status": "busy", "message": "A varredura regular de datas está em execução. Pare-a antes ou use o modo forçado."}

    threading.Thread(target=run_recommendation_scan_sync, daemon=True).start()
    return {"status": "started", "message": "Varredura inteligente de 18 meses iniciada!"}


@app.get("/api/recommendation-scan/status")
def get_recommendation_scan_status():
    """Consulta o progresso da varredura de recomendação."""
    return recommendation_state


@app.get("/api/best-months/{dest_code}")
def get_best_months(dest_code: str, origin: str | None = None):
    """Retorna análise mensal completa dos próximos 18 meses para um destino."""
    cfg = load_config()
    kiwi_provider.api_key = cfg.get("providers", {}).get("kiwi_api_key", "").strip()
    search_cfg = cfg.get("search", {})
    eff_origin = origin.upper() if origin else search_cfg.get("origin", "GRU")
    dest_code = dest_code.upper()
    adults = search_cfg.get("adults", 1)
    children = search_cfg.get("children", 0)

    dest_item = next(
        (d for d in search_cfg.get("destinations", []) if d.get("code", "").upper() == dest_code),
        None,
    )
    trip_type = dest_item.get("trip_type") if dest_item else None
    airports = expand_destination_airports(dest_code, dest_item.get("alt_airports") if dest_item else None)
    configured_origins = _get_configured_origins(search_cfg)

    monthly = history_engine.get_monthly_stats(
        eff_origin, dest_code, trip_type=trip_type, adults=adults, children=children, destinations=airports,
        allowed_origins=configured_origins,
    )
    if monthly.get("best_month"):
        validate_and_enrich_flight(monthly["best_month"], search_cfg, fallback_dest=dest_code)
    for m in monthly.get("months", []):
        validate_and_enrich_flight(m, search_cfg, fallback_dest=dest_code)

    return {
        "destination": dest_code,
        "origin": eff_origin,
        "best_month": monthly.get("best_month"),
        "months": monthly.get("months", []),
        "has_multi_month_data": len(monthly.get("months", [])) > 1,
        "recommendation_last_run": recommendation_state.get("last_run"),
    }


def _validate_iata_or_400(raw_code: str, field_name: str) -> str:
    cleaned = (raw_code or "").strip().upper()
    if not IATA_CODE_RE.match(cleaned):
        raise HTTPException(status_code=400, detail=f"Código IATA inválido para {field_name}: '{raw_code}'. Use 3 letras (ex: GRU, VCP, LIS).")
    return cleaned


def _build_default_destination(code: str, name: str = "", alert_price: float | None = None, search_cfg: dict[str, Any] | None = None) -> dict[str, Any]:
    s = search_cfg or {}
    alt = [a for a in METROPOLITAN_AIRPORTS.get(code, []) if a != code]
    item: dict[str, Any] = {
        "code": code,
        "name": name.strip() or code,
        "alert_price_threshold": float(alert_price) if alert_price and alert_price > 0 else 4500,
        "trip_type": s.get("default_trip_type", "round-trip"),
        "min_stay_days": int(s.get("default_min_stay_days", 7)),
        "max_stay_days": int(s.get("default_max_stay_days", 12)),
    }
    if alt:
        item["alt_airports"] = alt
    return item


@app.post("/api/origins/manage")
def manage_origin(code: str, name: str = "", action: str = "add"):
    """Adiciona, remove ou define como principal uma origem dinâmica no config.json."""
    orig_code = _validate_iata_or_400(code, "origem")
    act = (action or "add").strip().lower()
    if act not in ("add", "remove", "set_primary"):
        raise HTTPException(status_code=400, detail="Ação inválida. Use add, remove ou set_primary.")

    cfg = load_config()
    search_cfg = cfg.setdefault("search", {})
    origins: list[str] = [o.strip().upper() for o in (search_cfg.get("origins") or [search_cfg.get("origin", "GRU")]) if o and o.strip()]
    avail: list[dict[str, str]] = list(search_cfg.get("available_origins") or [])

    def _ensure_avail(c: str, n: str):
        if not any((item.get("code") or "").upper() == c for item in avail):
            avail.append({"code": c, "name": n.strip() or c})

    if act == "add":
        if orig_code not in origins:
            origins.append(orig_code)
        _ensure_avail(orig_code, name)
        if not search_cfg.get("origin"):
            search_cfg["origin"] = orig_code
    elif act == "remove":
        if orig_code in origins:
            if len(origins) <= 1:
                raise HTTPException(status_code=400, detail="É obrigatório manter pelo menos 1 aeroporto de origem ativo.")
            origins = [o for o in origins if o != orig_code]
        if (search_cfg.get("origin") or "").upper() == orig_code:
            search_cfg["origin"] = origins[0]
    elif act == "set_primary":
        search_cfg["origin"] = orig_code
        if orig_code not in origins:
            origins.insert(0, orig_code)
        _ensure_avail(orig_code, name)

    search_cfg["origins"] = origins
    search_cfg["available_origins"] = avail
    save_config(cfg)

    return {
        "status": "ok",
        "origin": search_cfg["origin"],
        "origins": origins,
        "available_origins": avail,
    }


class DestinationRouteInput(BaseModel):
    code: str
    name: str = ""
    alt_airports: list[str] | None = None
    origins: list[str] | None = None
    alert_price_threshold: float | None = None
    trip_type: str | None = None
    min_stay_days: int | None = None
    max_stay_days: int | None = None
    max_jumps: int | None = None
    preferred_hubs: list[str] | None = None


class BulkDestinationManageRequest(BaseModel):
    action: str = "add_many"  # "add_many" | "update" | "remove"
    destinations: list[DestinationRouteInput] = Field(default_factory=list)
    codes: list[str] = Field(default_factory=list)
    auto_analyze: bool = True
    months_ahead: int = 18


class BatchRouteAnalyzeRequest(BaseModel):
    destinations: list[str] = Field(default_factory=list)
    origins: list[str] | None = None
    months_ahead: int = 18
    max_jumps: int | None = None
    include_direct_18m: bool = True
    include_jumps: bool = True


def _run_batch_routes_analysis_sync(
    target_codes: list[str],
    origins_override: list[str] | None = None,
    months_ahead: int = 18,
    max_jumps_override: int | None = None,
    include_direct_18m: bool = True,
    include_jumps: bool = True,
):
    """Executa análise completa (18 meses direto + Melhor Estratégia/Jump automática) para múltiplas rotas."""
    cfg = load_config()
    kiwi_provider.api_key = cfg.get("providers", {}).get("kiwi_api_key", "").strip()
    search_cfg = cfg.get("search", {})
    all_dests = list(search_cfg.get("destinations") or [])
    wanted = {c.strip().upper() for c in target_codes if c and c.strip()}
    selected = [d for d in all_dests if str(d.get("code") or "").upper() in wanted] if wanted else all_dests
    if not selected:
        return

    global_origins = _get_configured_origins(search_cfg)
    adults = search_cfg.get("adults", 1)
    children = search_cfg.get("children", 0)
    infants_on_lap = search_cfg.get("infants_on_lap", 0)
    carry_on_bags = search_cfg.get("carry_on_bags", 0)
    checked_bags = search_cfg.get("checked_bags", 0)
    seat_type = search_cfg.get("seat_type", "economy")
    max_stops = search_cfg.get("max_stops")
    currency = search_cfg.get("currency", "BRL")
    min_discount_pct = search_cfg.get("min_discount_percent_deal", 15.0)
    horizon = max(1, min(18, int(months_ahead or 18)))

    if include_direct_18m:
        with recommendation_lock:
            if not recommendation_state["is_running"]:
                recommendation_state["is_running"] = True
                recommendation_state["error"] = None
                recommendation_state["progress"] = 0.0
                recommendation_state["completed"] = 0
            else:
                include_direct_18m = False

    if include_direct_18m:
        recommendation_cancel_event.clear()
        try:
            pairs: list[tuple[str, dict[str, Any]]] = []
            for d in selected:
                d_origs = origins_override or [o.strip().upper() for o in (d.get("origins") or []) if o and o.strip()] or global_origins
                for o in d_origs:
                    if o != str(d.get("code") or "").upper():
                        pairs.append((o, d))

            total_steps = max(1, len(pairs))
            for step_idx, (cur_orig, dest_item) in enumerate(pairs, start=1):
                if recommendation_cancel_event.is_set():
                    recommendation_state["error"] = "Interrompida pelo usuário"
                    break
                dest_code = str(dest_item.get("code") or "").upper()
                dest_name = dest_item.get("name", dest_code)
                recommendation_state["current_destination"] = f"{cur_orig} -> {dest_code} ({dest_name}) [{horizon}M]"

                def progress_callback(current, total, s_idx=step_idx):
                    overall = ((s_idx - 1) / total_steps) + (current / max(1, total)) * (1 / total_steps)
                    recommendation_state["completed"] = current
                    recommendation_state["total"] = total
                    recommendation_state["progress"] = min(0.95, overall)

                scanner.scan_best_months(
                    origin=cur_orig,
                    destination=dest_code,
                    trip_type=dest_item.get("trip_type", search_cfg.get("default_trip_type", "round-trip")),
                    min_stay_days=int(dest_item.get("min_stay_days") or search_cfg.get("default_min_stay_days", 7)),
                    max_stay_days=int(dest_item.get("max_stay_days") or search_cfg.get("default_max_stay_days", 12)),
                    adults=adults,
                    children=children,
                    infants_on_lap=infants_on_lap,
                    carry_on_bags=carry_on_bags,
                    checked_bags=checked_bags,
                    currency=currency,
                    seat_type=seat_type,
                    max_stops=max_stops,
                    alert_price=dest_item.get("alert_price_threshold"),
                    min_discount_pct=min_discount_pct,
                    months_ahead=horizon,
                    samples_per_month=2 if IS_LOW_MEMORY_CLOUD else 3,
                    progress_callback=progress_callback,
                    cancel_event=recommendation_cancel_event,
                    alt_airports=dest_item.get("alt_airports"),
                )
                gc.collect()

            if include_jumps and not recommendation_cancel_event.is_set():
                recommendation_state["current_destination"] = (
                    f"Calculando melhor Estratégia/Jump ({horizon}M) para {len(selected)} rota(s)..."
                )
                smart_router.run_configured_18m_scan(
                    cfg=cfg,
                    origins_override=origins_override,
                    destinations_override=[str(d.get("code") or "").upper() for d in selected],
                    max_jumps_override=max_jumps_override,
                    fetch_live=True,
                    external_cancel_event=recommendation_cancel_event,
                    months_ahead=horizon,
                )
        except Exception as exc:
            logger.error(f"[BatchRoutes] Erro: {exc}", exc_info=True)
            recommendation_state["error"] = str(exc)
        finally:
            recommendation_state["is_running"] = False
            was_cancelled = recommendation_cancel_event.is_set()
            recommendation_state["progress"] = 1.0 if not was_cancelled else recommendation_state.get("progress", 0.0)
            recommendation_state["last_run"] = datetime.now().strftime("%d/%m/%Y %H:%M:%S") + (" (Interrompida)" if was_cancelled else "")
    elif include_jumps:
        smart_router.run_configured_18m_scan(
            cfg=cfg,
            origins_override=origins_override,
            destinations_override=[str(d.get("code") or "").upper() for d in selected],
            max_jumps_override=max_jumps_override,
            fetch_live=True,
            months_ahead=horizon,
        )


@app.post("/api/destinations/bulk-manage")
def bulk_manage_destinations(req: BulkDestinationManageRequest):
    """
    Adiciona múltiplas rotas monitoradas de uma vez, edita parâmetros individuais de uma rota
    ou remove rotas, com opção de disparar análise automática 18M + melhor Estratégia/Jump.
    """
    act = (req.action or "add_many").strip().lower()
    cfg = load_config()
    search_cfg = cfg.setdefault("search", {})
    destinations: list[dict[str, Any]] = list(search_cfg.get("destinations") or [])
    sr_cfg = normalize_smart_routing_config(search_cfg.get("smart_routing"))

    added_codes: list[str] = []
    updated_codes: list[str] = []
    removed_codes: list[str] = []

    if act == "add_many":
        existing_codes = {str(d.get("code") or "").upper() for d in destinations}
        for item in req.destinations:
            code = _validate_iata_or_400(item.code, "destino")
            if code in existing_codes:
                continue
            new_dest = _build_default_destination(
                code,
                name=item.name or code,
                alert_price=item.alert_price_threshold,
                search_cfg=search_cfg,
            )
            if item.trip_type in ("round-trip", "one-way"):
                new_dest["trip_type"] = item.trip_type
            if item.min_stay_days and item.min_stay_days >= 1:
                new_dest["min_stay_days"] = int(item.min_stay_days)
            if item.max_stay_days and item.max_stay_days >= 1:
                new_dest["max_stay_days"] = max(new_dest["min_stay_days"], int(item.max_stay_days))
            if item.origins:
                clean_origs = [o.strip().upper() for o in item.origins if o and IATA_CODE_RE.match(o.strip().upper())]
                if clean_origs:
                    new_dest["origins"] = clean_origs
            if item.max_jumps is not None:
                new_dest["max_jumps"] = max(1, min(3, int(item.max_jumps)))
            if item.preferred_hubs:
                new_dest["preferred_hubs"] = [
                    h.strip().upper() for h in item.preferred_hubs if h and IATA_CODE_RE.match(h.strip().upper())
                ]
            if item.alt_airports is not None:
                new_dest["alt_airports"] = [
                    a.strip().upper() for a in item.alt_airports if a and IATA_CODE_RE.match(a.strip().upper()) and a.strip().upper() != code
                ]
            destinations.append(new_dest)
            existing_codes.add(code)
            added_codes.append(code)

        search_cfg["destinations"] = destinations
        save_config(cfg)

        analysis_started = False
        if req.auto_analyze and added_codes:
            threading.Thread(
                target=_run_batch_routes_analysis_sync,
                args=(added_codes, None, req.months_ahead, None, True, sr_cfg["enabled"]),
                daemon=True,
            ).start()
            analysis_started = True

        return {
            "status": "ok",
            "added": added_codes,
            "total_destinations": len(destinations),
            "analysis_started": analysis_started,
            "message": (
                f"{len(added_codes)} rota(s) adicionada(s) ({', '.join(added_codes)})"
                + (" e análise 18M + Jump iniciada!" if analysis_started else "!")
                if added_codes
                else "Todas as rotas selecionadas já estavam monitoradas."
            ),
        }

    if act == "update":
        for item in req.destinations:
            code = _validate_iata_or_400(item.code, "destino")
            target = next((d for d in destinations if str(d.get("code") or "").upper() == code), None)
            if target is None:
                target = _build_default_destination(code, name=item.name or code, search_cfg=search_cfg)
                destinations.append(target)
            if item.name:
                target["name"] = item.name.strip()
            if item.alert_price_threshold is not None:
                target["alert_price_threshold"] = float(item.alert_price_threshold) if item.alert_price_threshold > 0 else None
            if item.trip_type in ("round-trip", "one-way"):
                target["trip_type"] = item.trip_type
            if item.min_stay_days is not None and item.min_stay_days >= 1:
                target["min_stay_days"] = int(item.min_stay_days)
            if item.max_stay_days is not None and item.max_stay_days >= 1:
                target["max_stay_days"] = max(int(target.get("min_stay_days") or 1), int(item.max_stay_days))
            if item.origins is not None:
                clean_origs = [o.strip().upper() for o in item.origins if o and IATA_CODE_RE.match(o.strip().upper())]
                if clean_origs:
                    target["origins"] = clean_origs
                else:
                    target.pop("origins", None)
            if item.max_jumps is not None:
                target["max_jumps"] = max(1, min(3, int(item.max_jumps)))
            if item.preferred_hubs is not None:
                target["preferred_hubs"] = [
                    h.strip().upper() for h in item.preferred_hubs if h and IATA_CODE_RE.match(h.strip().upper())
                ]
            if item.alt_airports is not None:
                target["alt_airports"] = [
                    a.strip().upper() for a in item.alt_airports if a and IATA_CODE_RE.match(a.strip().upper()) and a.strip().upper() != code
                ]
            updated_codes.append(code)

        search_cfg["destinations"] = destinations
        save_config(cfg)

        analysis_started = False
        if req.auto_analyze and updated_codes:
            threading.Thread(
                target=_run_batch_routes_analysis_sync,
                args=(updated_codes, None, req.months_ahead, None, False, True),
                daemon=True,
            ).start()
            analysis_started = True

        return {
            "status": "ok",
            "updated": updated_codes,
            "analysis_started": analysis_started,
            "message": f"Rota(s) {', '.join(updated_codes)} atualizada(s) com sucesso!",
        }

    if act == "remove":
        to_remove = {c.strip().upper() for c in req.codes if c and c.strip()}
        before = len(destinations)
        destinations = [d for d in destinations if str(d.get("code") or "").upper() not in to_remove]
        removed_codes = sorted(to_remove)
        if len(destinations) == before:
            return {"status": "noop", "removed": [], "message": "Nenhuma rota correspondente encontrada."}
        search_cfg["destinations"] = destinations
        save_config(cfg)
        return {
            "status": "ok",
            "removed": removed_codes,
            "total_destinations": len(destinations),
            "message": f"Rota(s) {', '.join(removed_codes)} removida(s) do monitoramento.",
        }

    raise HTTPException(status_code=400, detail="Ação inválida. Use add_many, update ou remove.")


@app.post("/api/routes/analyze-batch")
def analyze_routes_batch(req: BatchRouteAnalyzeRequest):
    """Dispara análise 18M + melhor Estratégia/Jump automática para um conjunto de rotas selecionadas."""
    cfg = load_config()
    all_codes = [str(d.get("code") or "").upper() for d in (cfg.get("search", {}).get("destinations") or []) if d.get("code")]
    target_codes = [c.strip().upper() for c in req.destinations if c and IATA_CODE_RE.match(c.strip().upper())] or all_codes
    if not target_codes:
        raise HTTPException(status_code=400, detail="Nenhuma rota configurada para analisar.")

    origs = [o.strip().upper() for o in (req.origins or []) if o and IATA_CODE_RE.match(o.strip().upper())] or None
    horizon = max(1, min(18, int(req.months_ahead or 18)))

    threading.Thread(
        target=_run_batch_routes_analysis_sync,
        args=(target_codes, origs, horizon, req.max_jumps, req.include_direct_18m, req.include_jumps),
        daemon=True,
    ).start()
    return {
        "status": "started",
        "destinations": target_codes,
        "months_ahead": horizon,
        "message": f"Análise inteligente de {horizon} meses + Jumps iniciada para {len(target_codes)} rota(s)!",
    }


@app.post("/api/destinations/quick-add")
def quick_add_destination(code: str, name: str = "", alert_price: float | None = None):
    """Adiciona rapidamente um novo destino ao monitoramento sem duplicar códigos existentes ou alt_airports."""
    dest_code = _validate_iata_or_400(code, "destino")
    cfg = load_config()
    search_cfg = cfg.setdefault("search", {})
    destinations: list[dict[str, Any]] = list(search_cfg.get("destinations") or [])

    for d in destinations:
        d_code = (d.get("code") or "").upper()
        alts = [a.upper() for a in (d.get("alt_airports") or [])]
        if dest_code == d_code or dest_code in alts:
            return {"status": "exists", "code": d_code, "destination": d}

    new_item = _build_default_destination(dest_code, name=name, alert_price=alert_price, search_cfg=search_cfg)
    destinations.append(new_item)
    search_cfg["destinations"] = destinations
    save_config(cfg)

    return {"status": "added", "code": dest_code, "destination": new_item}


def run_single_route_scan_sync(target_origins: list[str], dest_item: dict[str, Any], mode: str):
    """Executa garimpo direcionado (datas atuais ou 18 meses) para apenas 1 destino."""
    global scan_state, recommendation_state

    # Aguarda brevemente caso uma varredura anterior esteja concluindo cancelamento
    for _ in range(30):
        busy = recommendation_state["is_running"] if mode == "18months" else scan_state["is_running"]
        if not busy:
            break
        time.sleep(0.1)

    cfg = load_config()
    kiwi_provider.api_key = cfg.get("providers", {}).get("kiwi_api_key", "").strip()
    search_cfg = cfg.get("search", {})
    dep_start, dep_end = _ensure_future_date_window(
        search_cfg.get("departure_start_date"),
        search_cfg.get("departure_end_date"),
    )
    adults = search_cfg.get("adults", 1)
    children = search_cfg.get("children", 0)
    infants_on_lap = search_cfg.get("infants_on_lap", 0)
    carry_on_bags = search_cfg.get("carry_on_bags", 0)
    checked_bags = search_cfg.get("checked_bags", 0)
    seat_type = search_cfg.get("seat_type", "economy")
    max_stops = search_cfg.get("max_stops")
    currency = search_cfg.get("currency", "BRL")
    min_discount_pct = search_cfg.get("min_discount_percent_deal", 15.0)

    dest_code = (dest_item.get("code") or "").upper()
    dest_name = dest_item.get("name", dest_code)
    alt_airports = dest_item.get("alt_airports")
    trip_type = dest_item.get("trip_type", search_cfg.get("default_trip_type", "round-trip"))
    min_stay = dest_item.get("min_stay_days", search_cfg.get("default_min_stay_days", 7))
    max_stay = dest_item.get("max_stay_days", search_cfg.get("default_max_stay_days", 12))
    alert_price = dest_item.get("alert_price_threshold")

    is_rec = mode == "18months"
    state_ref = recommendation_state if is_rec else scan_state
    lock_ref = recommendation_lock if is_rec else scan_lock
    cancel_ev = recommendation_cancel_event if is_rec else scan_cancel_event

    with lock_ref:
        if state_ref["is_running"]:
            return
        state_ref["is_running"] = True
        state_ref["error"] = None
        state_ref["progress"] = 0.0
        state_ref["completed"] = 0

    cancel_ev.clear()
    try:
        total_origins = max(1, len(target_origins))
        for o_idx, cur_orig in enumerate(target_origins, start=1):
            if cancel_ev.is_set():
                state_ref["error"] = "Interrompido pelo usuário"
                break

            state_ref["current_destination"] = f"{cur_orig} -> {dest_code} ({dest_name})"

            def progress_callback(current, total, orig_i=o_idx):
                overall = ((orig_i - 1) / total_origins) + (current / max(1, total)) * (1 / total_origins)
                state_ref["completed"] = current
                state_ref["total"] = total
                state_ref["progress"] = min(1.0, overall)

            logger.info(f"[Garimpo Direcionado:{mode}] Varrendo {cur_orig} -> {dest_code}...")
            if is_rec:
                scanner.scan_best_months(
                    origin=cur_orig,
                    destination=dest_code,
                    trip_type=trip_type,
                    min_stay_days=min_stay,
                    max_stay_days=max_stay,
                    adults=adults,
                    children=children,
                    infants_on_lap=infants_on_lap,
                    carry_on_bags=carry_on_bags,
                    checked_bags=checked_bags,
                    currency=currency,
                    seat_type=seat_type,
                    max_stops=max_stops,
                    alert_price=alert_price,
                    min_discount_pct=min_discount_pct,
                    months_ahead=18,
                    samples_per_month=3,
                    progress_callback=progress_callback,
                    cancel_event=cancel_ev,
                    alt_airports=alt_airports,
                )
            else:
                scanner.scan(
                    origin=cur_orig,
                    destination=dest_code,
                    trip_type=trip_type,
                    dep_start=dep_start,
                    dep_end=dep_end,
                    min_stay_days=min_stay,
                    max_stay_days=max_stay,
                    adults=adults,
                    children=children,
                    infants_on_lap=infants_on_lap,
                    carry_on_bags=carry_on_bags,
                    checked_bags=checked_bags,
                    currency=currency,
                    seat_type=seat_type,
                    max_stops=max_stops,
                    alert_price=alert_price,
                    min_discount_pct=min_discount_pct,
                    show_progress=False,
                    progress_callback=progress_callback,
                    cancel_event=cancel_ev,
                    alt_airports=alt_airports,
                )
        if is_rec and not cancel_ev.is_set():
            sr_cfg = normalize_smart_routing_config(search_cfg.get("smart_routing"))
            if sr_cfg["enabled"] and sr_cfg["include_in_18m_scan"]:
                state_ref["current_destination"] = (
                    f"Jumps 18M para {dest_code} (até {sr_cfg['max_jumps']} salto(s))..."
                )
                smart_router.run_configured_18m_scan(
                    cfg=cfg,
                    origins_override=target_origins,
                    destinations_override=[dest_code],
                    fetch_live=True,
                    external_cancel_event=cancel_ev,
                )
    except Exception as exc:
        logger.error(f"Erro no garimpo direcionado ({dest_code}): {exc}", exc_info=True)
        state_ref["error"] = str(exc)
    finally:
        state_ref["is_running"] = False
        was_cancelled = cancel_ev.is_set()
        state_ref["progress"] = 1.0 if not was_cancelled else state_ref.get("progress", 0.0)
        suffix = " (Interrompido)" if was_cancelled else ""
        state_ref["last_run"] = datetime.now().strftime("%d/%m/%Y %H:%M:%S") + suffix


@app.post("/api/scan/route")
def trigger_single_route_scan(
    destination: str,
    origin: str = "ALL",
    dest_name: str = "",
    mode: str = "dates",
    auto_pin: bool = True,
    force: bool = True,
):
    """Dispara varredura rápida focada em apenas 1 destino (para origem única ou todas as origens)."""
    dest_code = _validate_iata_or_400(destination, "destino")
    orig_clean = (origin or "ALL").strip().upper()
    if orig_clean != "ALL":
        orig_clean = _validate_iata_or_400(orig_clean, "origem")
        if orig_clean == dest_code:
            raise HTTPException(status_code=400, detail="Origem e destino não podem ser iguais.")

    scan_mode = (mode or "dates").strip().lower()
    if scan_mode not in ("dates", "18months"):
        raise HTTPException(status_code=400, detail="Modo inválido. Use 'dates' ou '18months'.")

    cfg = load_config()
    search_cfg = cfg.setdefault("search", {})
    destinations: list[dict[str, Any]] = list(search_cfg.get("destinations") or [])

    dest_item = next(
        (
            d for d in destinations
            if (d.get("code") or "").upper() == dest_code
            or dest_code in [a.upper() for a in (d.get("alt_airports") or [])]
        ),
        None,
    )

    if dest_item is None:
        dest_item = _build_default_destination(dest_code, name=dest_name, search_cfg=search_cfg)
        if auto_pin:
            destinations.append(dest_item)
            search_cfg["destinations"] = destinations
            save_config(cfg)

    if orig_clean == "ALL":
        target_origins = [o.strip().upper() for o in (search_cfg.get("origins") or [search_cfg.get("origin", "GRU")]) if o and o.strip()]
    else:
        target_origins = [orig_clean]
        if auto_pin:
            avail = list(search_cfg.get("available_origins") or [])
            if not any((item.get("code") or "").upper() == orig_clean for item in avail):
                avail.append({"code": orig_clean, "name": orig_clean})
                search_cfg["available_origins"] = avail
                save_config(cfg)

    if scan_state["is_running"] or recommendation_state["is_running"]:
        if force:
            if scan_state["is_running"]:
                scan_cancel_event.set()
            if recommendation_state["is_running"]:
                recommendation_cancel_event.set()
        else:
            return {"status": "busy", "message": "Já existe uma varredura em andamento. Use force=true para priorizar esta rota."}

    threading.Thread(
        target=run_single_route_scan_sync,
        args=(target_origins, dest_item, scan_mode),
        daemon=True,
    ).start()
    return {
        "status": "started",
        "mode": scan_mode,
        "origins": target_origins,
        "destination": dest_item["code"],
        "message": f"Garimpo direcionado iniciado: {', '.join(target_origins)} ➔ {dest_item['code']}!",
    }


class SmartStrategyScanRequest(BaseModel):
    origin: str = "ALL"
    origins: list[str] | None = None
    destinations: list[str] | None = None
    max_jumps: int | None = None  # None -> usa config.json (padrão 1 salto)
    transfer_buffer_days: int | None = None
    preferred_hubs: list[str] | None = None
    months_ahead: int = 18
    target_year_month: str | None = None
    trip_type: str | None = None
    min_stay_days: int | None = None
    max_stay_days: int | None = None
    adults: int | None = None
    children: int | None = None
    carry_on_bags: int | None = None
    checked_bags: int | None = None
    seat_type: str | None = None
    fetch_live: bool = False
    save_preferences: bool = False


@app.get("/api/strategies")
def get_smart_strategies(
    origin: str | None = None,
    destination: str | None = None,
    max_jumps: int | None = None,
    year_month: str | None = None,
    only_cheaper: bool = False,
    months_ahead: int = 18,
):
    """
    Retorna estratégias inteligentes & jumps multi-salto (1..3 saltos) nos próximos 18 meses
    para os destinos configurados, incluindo grade completa de 18 meses Normal × Via Jump.
    """
    cfg = load_config()
    search_cfg = cfg.get("search", {})
    sr_cfg = normalize_smart_routing_config(search_cfg.get("smart_routing"))
    eff_origin = (origin or "ALL").strip().upper()
    eff_dest = (destination or "ALL").strip().upper()
    eff_max_jumps = max(1, min(3, int(max_jumps))) if max_jumps is not None else sr_cfg["max_jumps"]
    configured_origins = _get_configured_origins(search_cfg)
    destinations_cfg = search_cfg.get("destinations", [])
    configured_dest_codes = [str(d.get("code", "")).upper() for d in destinations_cfg if d.get("code")]
    adults = max(1, int(search_cfg.get("adults", 1) or 1))
    children = max(0, int(search_cfg.get("children", 0) or 0))
    horizon = max(1, min(18, int(months_ahead or 18)))

    strategies = history_engine.get_smart_strategies(
        origin=eff_origin,
        destination=eff_dest,
        allowed_origins=configured_origins,
        allowed_destinations=configured_dest_codes if eff_dest == "ALL" else None,
        max_jumps=eff_max_jumps,
        year_month=year_month,
        only_cheaper=only_cheaper,
        adults=adults,
        children=children,
        limit=200,
    )

    if not strategies and not smart_router.get_status().get("is_running") and configured_dest_codes:
        target_dests = [eff_dest] if eff_dest != "ALL" else configured_dest_codes
        target_origs = [eff_origin] if eff_origin != "ALL" else configured_origins
        strategies = smart_router.run_configured_18m_scan(
            cfg=cfg,
            origins_override=target_origs,
            destinations_override=target_dests,
            max_jumps_override=eff_max_jumps,
            fetch_live=False,
            months_ahead=horizon,
        )
        if year_month and year_month.upper() != "ALL":
            strategies = [s for s in strategies if s.get("year_month") == year_month]
        if only_cheaper:
            strategies = [s for s in strategies if s.get("is_cheaper_than_direct")]

    # Monta os dados mensais diretos para preencher a grade completa dos 18 meses (Normal × Jump)!
    direct_monthly_pool: list[dict[str, Any]] = []
    if eff_dest != "ALL":
        d_item = next((d for d in destinations_cfg if str(d.get("code") or "").upper() == eff_dest), None)
        airports = expand_destination_airports(eff_dest, d_item.get("alt_airports") if d_item else None)
        dm = history_engine.get_monthly_stats(
            eff_origin, eff_dest,
            trip_type=d_item.get("trip_type") if d_item else None,
            adults=adults, children=children, destinations=airports,
            allowed_origins=configured_origins,
        )
        direct_monthly_pool = dm.get("months", [])
    elif getattr(history_engine, "use_turso", False) and destinations_cfg:
        bulk_sum = history_engine.get_bulk_destinations_summary(
            eff_origin, destinations_cfg, adults=adults, children=children, allowed_origins=configured_origins
        )
        for _, (_, m_obj) in bulk_sum.items():
            direct_monthly_pool.extend(m_obj.get("months", []))
    elif destinations_cfg:
        for d_item in destinations_cfg:
            d_code = str(d_item.get("code") or "").upper()
            if not d_code:
                continue
            airports = expand_destination_airports(d_code, d_item.get("alt_airports"))
            dm = history_engine.get_monthly_stats(
                eff_origin,
                d_code,
                trip_type=d_item.get("trip_type") or search_cfg.get("default_trip_type", "round-trip"),
                adults=adults,
                children=children,
                destinations=airports,
                allowed_origins=configured_origins,
            )
            direct_monthly_pool.extend(dm.get("months", []))

    for st_item in strategies:
        _refresh_strategy_links(st_item, search_cfg)

    for m_item in direct_monthly_pool:
        if isinstance(m_item, dict):
            validate_and_enrich_flight(m_item, search_cfg)

    full_18m_grid = _build_18m_comparison_grid(direct_monthly_pool, strategies, months_ahead=horizon)

    monthly_comparison = [
        {
            "year_month": cell["year_month"],
            "month_name": cell["month_name"],
            "best_jump_price": cell["jump_price"],
            "direct_price": cell["direct_price"],
            "best_savings": cell["jump_savings"],
            "best_savings_pct": cell["jump_savings_pct"],
            "best_path": cell["jump_path"],
            "destination": cell["jump_destination"] or cell["direct_destination"],
            "jumps": cell["jump_jumps"] or 1,
            "is_cheaper": cell["jump_is_cheaper"],
            "winner": cell["winner"],
            "count": 1 if (cell["jump_price"] or cell["direct_price"]) else 0,
        }
        for cell in full_18m_grid
        if cell["jump_price"] is not None or cell["direct_price"] is not None
    ]

    cheaper_list = [s for s in strategies if s.get("is_cheaper_than_direct")]
    best_strategy = cheaper_list[0] if cheaper_list else (strategies[0] if strategies else None)
    optimized_dests = sorted({s.get("destination") for s in cheaper_list if s.get("destination")})

    return {
        "origin": eff_origin,
        "destination": eff_dest,
        "max_jumps": eff_max_jumps,
        "config": sr_cfg,
        "status": smart_router.get_status(),
        "summary": {
            "total_strategies": len(strategies),
            "cheaper_count": len(cheaper_list),
            "optimized_destinations_count": len(optimized_dests),
            "optimized_destinations": optimized_dests,
            "best_savings_amount": round(float(best_strategy.get("net_savings_brl") or best_strategy.get("net_savings") or 0.0), 2) if best_strategy else 0.0,
            "best_savings_pct": float(best_strategy.get("savings_pct") or 0.0) if best_strategy else 0.0,
            "best_path": best_strategy.get("path_label") if best_strategy else None,
            "best_month": best_strategy.get("month_name") if best_strategy else None,
            "months_covered": sum(1 for c in full_18m_grid if c["direct_price"] is not None or c["jump_price"] is not None),
            "months_with_jump": sum(1 for c in full_18m_grid if c["jump_price"] is not None),
        },
        "full_18m_grid": full_18m_grid,
        "monthly_comparison": monthly_comparison,
        "strategies": strategies,
    }


@app.post("/api/strategies/scan")
def trigger_smart_strategies_scan(req: SmartStrategyScanRequest):
    """
    Dispara análise inteligente de Estratégias & Jumps (até 18 meses) para origens/destinos selecionados.
    Suporta personalização individual (origens, destinos, saltos, estadia, passageiros, horizonte 6/12/18M).
    """
    cfg = load_config()
    kiwi_provider.api_key = cfg.get("providers", {}).get("kiwi_api_key", "").strip()
    search_cfg = cfg.setdefault("search", {})
    sr_cfg = normalize_smart_routing_config(search_cfg.get("smart_routing"))

    if req.max_jumps is not None:
        sr_cfg["max_jumps"] = max(1, min(3, int(req.max_jumps)))
    if req.transfer_buffer_days is not None:
        sr_cfg["transfer_buffer_days"] = max(0, min(4, int(req.transfer_buffer_days)))
    if req.preferred_hubs is not None:
        sr_cfg["preferred_hubs"] = [
            c.strip().upper() for c in req.preferred_hubs if c and IATA_CODE_RE.match(c.strip().upper())
        ]

    horizon = max(1, min(18, int(req.months_ahead or 18)))
    search_overrides: dict[str, Any] = {}
    if req.trip_type in ("round-trip", "one-way"):
        search_overrides["default_trip_type"] = req.trip_type
    if req.min_stay_days and req.min_stay_days >= 1:
        search_overrides["default_min_stay_days"] = int(req.min_stay_days)
    if req.max_stay_days and req.max_stay_days >= 1:
        search_overrides["default_max_stay_days"] = int(req.max_stay_days)
    if req.adults and req.adults >= 1:
        search_overrides["adults"] = int(req.adults)
    if req.children is not None and req.children >= 0:
        search_overrides["children"] = int(req.children)
    if req.carry_on_bags is not None and req.carry_on_bags >= 0:
        search_overrides["carry_on_bags"] = int(req.carry_on_bags)
    if req.checked_bags is not None and req.checked_bags >= 0:
        search_overrides["checked_bags"] = int(req.checked_bags)
    if req.seat_type:
        search_overrides["seat_type"] = req.seat_type

    if req.save_preferences:
        search_cfg["smart_routing"] = sr_cfg
        save_config(cfg)

    if req.origins:
        origins_override = [o.strip().upper() for o in req.origins if o and IATA_CODE_RE.match(o.strip().upper())]
    elif req.origin and req.origin.strip().upper() != "ALL":
        origins_override = [req.origin.strip().upper()]
    else:
        origins_override = _get_configured_origins(search_cfg)

    dests_override = [d.strip().upper() for d in req.destinations if d and d.strip()] if req.destinations else None
    target_ym = (
        req.target_year_month.strip()
        if isinstance(req.target_year_month, str) and re.match(r"^\d{4}-\d{2}$", req.target_year_month.strip())
        else None
    )

    if not req.fetch_live:
        found = smart_router.run_configured_18m_scan(
            cfg=cfg,
            origins_override=origins_override,
            destinations_override=dests_override,
            max_jumps_override=sr_cfg["max_jumps"],
            transfer_buffer_override=sr_cfg["transfer_buffer_days"],
            preferred_hubs_override=sr_cfg["preferred_hubs"],
            fetch_live=False,
            months_ahead=horizon,
            search_overrides=search_overrides,
            target_year_month=target_ym,
        )
        cheaper = sum(1 for s in found if s.get("is_cheaper_than_direct"))
        return {
            "status": "completed",
            "is_running": False,
            "strategies_found": len(found),
            "cheaper_count": cheaper,
            "max_jumps": sr_cfg["max_jumps"],
            "months_ahead": horizon,
            "target_year_month": target_ym,
            "message": (
                f"Análise de {format_month_name(target_ym)} concluída: {len(found)} estratégias ({cheaper} mais baratas)."
                if target_ym
                else f"Análise instantânea ({horizon}M) concluída: {len(found)} estratégias ({cheaper} mais baratas que o direto)."
            ),
        }

    if smart_router.get_status().get("is_running"):
        return {"status": "running", "is_running": True, "message": "Garimpo de estratégias já está em andamento."}

    threading.Thread(
        target=smart_router.run_configured_18m_scan,
        kwargs={
            "cfg": cfg,
            "origins_override": origins_override,
            "destinations_override": dests_override,
            "max_jumps_override": sr_cfg["max_jumps"],
            "transfer_buffer_override": sr_cfg["transfer_buffer_days"],
            "preferred_hubs_override": sr_cfg["preferred_hubs"],
            "fetch_live": True,
            "months_ahead": horizon,
            "search_overrides": search_overrides,
            "target_year_month": target_ym,
        },
        daemon=True,
    ).start()
    return {
        "status": "started",
        "is_running": True,
        "max_jumps": sr_cfg["max_jumps"],
        "months_ahead": horizon,
        "target_year_month": target_ym,
        "message": (
            f"Calculando melhor estratégia ao vivo para {format_month_name(target_ym)} (até {sr_cfg['max_jumps']} salto(s))!"
            if target_ym
            else f"Garimpo inteligente de {horizon} meses iniciado (até {sr_cfg['max_jumps']} salto(s))!"
        ),
    }


@app.get("/api/strategies/status")
def get_smart_strategies_status():
    """Retorna progresso em tempo real do motor de Estratégias & Jumps."""
    return smart_router.get_status()


@app.post("/api/strategies/stop")
def stop_smart_strategies():
    """Interrompe a execução em andamento do motor de Estratégias & Jumps."""
    return smart_router.stop()


@app.post("/api/search/advanced/start")
def start_advanced_search(req: AdvancedSearchRequest):
    """Executa busca avançada (Flexível/Matriz, Combo Multi-Salto ou Open-Jaw) retornando seed imediato."""
    cfg = load_config()
    kiwi_provider.api_key = cfg.get("providers", {}).get("kiwi_api_key", "").strip()
    return adv_search_engine.start_search(req)


@app.get("/api/search/advanced/status")
def get_advanced_search_status():
    """Retorna o estado, resultados, matriz, combos e validação da busca avançada atual."""
    return adv_search_engine.get_state()


@app.post("/api/search/advanced/stop")
def stop_advanced_search():
    """Interrompe a busca avançada ao vivo em execução."""
    return adv_search_engine.stop()


class IntelligenceConfigUpdateRequest(BaseModel):
    miles_cpm: dict[str, float] | None = None
    transfer_bonus_pct: float | None = None
    fx_spread_iof_pct: float | None = None
    include_baggage_all_in: bool | None = None


class CurrencyArbitrageRequest(BaseModel):
    origin: str
    destination: str
    departure_date: str
    return_date: str | None = None
    adults: int | None = None
    children: int | None = None
    infants_on_lap: int | None = None
    carry_on_bags: int | None = None
    checked_bags: int | None = None
    seat_type: str | None = None
    max_stops: int | None = None
    fx_spread_iof_pct: float | None = None


@app.get("/api/client-overview")
def get_client_consolidated_overview(origin: str | None = None, refresh: bool = False):
    """
    Visão Consolidada e Inteligente para o Cliente:
    Compara em um só painel para todos os destinos monitorados:
      1) Voo Normal (Base + Custo Real All-In com Bagagem)
      2) Melhor Estratégia Jump (All-In por trecho + alerta Low-Cost)
      3) Melhor Emissão em Milhas (Tabela Fixa / Mercado + Bônus de Transferência)
      4) Stopovers Gratuitos Oficiais + Texto de Proposta pronto para WhatsApp.
    """
    eff_origin = (origin or "ALL").strip().upper()
    now = time.time()
    if not refresh:
        with _client_overview_cache_lock:
            cached = _client_overview_cache.get(eff_origin)
            if cached and (now - cached[0]) < 45.0:
                return cached[1]

    cfg = load_config()
    search_cfg = cfg.get("search", {})
    intel_cfg = normalize_intelligence_config(cfg.get("intelligence"))
    configured_origins = _get_configured_origins(search_cfg)
    adults = max(1, int(search_cfg.get("adults", 1) or 1))
    children = max(0, int(search_cfg.get("children", 0) or 0))

    overview_map = get_overview(origin=eff_origin)
    all_strats = history_engine.get_smart_strategies(
        origin=eff_origin,
        allowed_origins=configured_origins,
        max_jumps=3,
        adults=adults,
        children=children,
        limit=250,
    )
    best_strat_by_dest: dict[str, dict[str, Any]] = {}
    for st in all_strats:
        _refresh_strategy_links(st, search_cfg)
        dcode = (st.get("destination") or "").upper()
        if not dcode:
            continue
        cur = best_strat_by_dest.get(dcode)
        st_sav = float(st.get("net_savings_brl") if st.get("net_savings_brl") is not None else (st.get("net_savings") or 0.0))
        st_tot = float(st.get("total_price_brl") or st.get("total_price") or 999999.0)
        if cur is None:
            best_strat_by_dest[dcode] = st
        else:
            c_sav = float(cur.get("net_savings_brl") if cur.get("net_savings_brl") is not None else (cur.get("net_savings") or 0.0))
            c_tot = float(cur.get("total_price_brl") or cur.get("total_price") or 999999.0)
            if (st.get("is_cheaper_than_direct") and not cur.get("is_cheaper_than_direct")) or (
                st_sav > c_sav or (st_sav == c_sav and st_tot < c_tot)
            ):
                best_strat_by_dest[dcode] = st

    routes: list[dict[str, Any]] = []
    for code, ov_item in overview_map.items():
        routes.append(
            build_consolidated_route_intelligence(
                dest_code=code,
                dest_name=str(ov_item.get("name") or code),
                origin=eff_origin,
                overview_item=ov_item,
                best_strategy=best_strat_by_dest.get(code),
                search_cfg=search_cfg,
                intel_cfg=intel_cfg,
            )
        )

    routes.sort(
        key=lambda r: (
            -float((r.get("winner") or {}).get("savings_vs_direct_brl") or 0.0),
            float((r.get("winner") or {}).get("all_in_price_brl") or 999999.0),
        )
    )

    wins_direct = sum(1 for r in routes if (r.get("winner") or {}).get("strategy") == "direct")
    wins_jump = sum(1 for r in routes if (r.get("winner") or {}).get("strategy") == "jump")
    wins_miles = sum(1 for r in routes if (r.get("winner") or {}).get("strategy") == "miles")
    best_overall = routes[0] if routes else None
    max_savings = max([float((r.get("winner") or {}).get("savings_vs_direct_brl") or 0.0) for r in routes] + [0.0])

    payload = {
        "origin": eff_origin,
        "generated_at": datetime.now().isoformat(),
        "intelligence_config": intel_cfg,
        "search_profile": {
            "adults": adults,
            "children": children,
            "infants_on_lap": int(search_cfg.get("infants_on_lap", 0) or 0),
            "carry_on_bags": int(search_cfg.get("carry_on_bags", 0) or 0),
            "checked_bags": int(search_cfg.get("checked_bags", 0) or 0),
            "seat_type": search_cfg.get("seat_type", "economy"),
            "currency": search_cfg.get("currency", "BRL"),
        },
        "summary": {
            "total_routes": len(routes),
            "wins_direct": wins_direct,
            "wins_jump": wins_jump,
            "wins_miles": wins_miles,
            "max_savings_brl": round(max_savings, 2),
            "best_opportunity": {
                "code": best_overall["code"],
                "name": best_overall["name"],
                "strategy": best_overall["winner"]["strategy"],
                "label": best_overall["winner"]["label"],
                "all_in_price_brl": best_overall["winner"]["all_in_price_brl"],
                "savings_vs_direct_brl": best_overall["winner"]["savings_vs_direct_brl"],
                "savings_vs_direct_pct": best_overall["winner"]["savings_vs_direct_pct"],
            }
            if best_overall
            else None,
        },
        "routes": routes,
    }
    with _client_overview_cache_lock:
        _client_overview_cache[eff_origin] = (time.time(), payload)
    return payload


@app.post("/api/intelligence/config")
def update_intelligence_config(req: IntelligenceConfigUpdateRequest):
    """Salva personalizações de milheiro, bônus de transferência, IOF/spread e cálculo All-In."""
    cfg = load_config()
    cur = normalize_intelligence_config(cfg.get("intelligence"))
    if req.miles_cpm is not None:
        merged_cpm = dict(cur["miles_cpm"])
        merged_cpm.update(req.miles_cpm)
        cur["miles_cpm"] = merged_cpm
    if req.transfer_bonus_pct is not None:
        cur["transfer_bonus_pct"] = req.transfer_bonus_pct
    if req.fx_spread_iof_pct is not None:
        cur["fx_spread_iof_pct"] = req.fx_spread_iof_pct
    if req.include_baggage_all_in is not None:
        cur["include_baggage_all_in"] = req.include_baggage_all_in

    normalized = normalize_intelligence_config(cur)
    cfg["intelligence"] = normalized
    save_config(cfg)
    return {"status": "ok", "intelligence_config": normalized}


@app.post("/api/intelligence/currency-arbitrage")
def test_currency_arbitrage(req: CurrencyArbitrageRequest):
    """Consulta ao vivo BR/BRL × US/USD × EU/EUR no Google Flights e calcula o valor líquido em BRL."""
    orig = _validate_iata_or_400(req.origin, "origem")
    dest = _validate_iata_or_400(req.destination, "destino")
    if orig == dest:
        raise HTTPException(status_code=400, detail="Origem e destino não podem ser iguais.")

    cfg = load_config()
    sc = cfg.get("search", {})
    icfg = normalize_intelligence_config(cfg.get("intelligence"))
    fx_rates = adv_search_engine._get_fx_rates()

    return run_currency_arbitrage_probe(
        origin=orig,
        destination=dest,
        dep_date=req.departure_date.strip(),
        ret_date=req.return_date.strip() if req.return_date else None,
        adults=req.adults or int(sc.get("adults", 1) or 1),
        children=req.children if req.children is not None else int(sc.get("children", 0) or 0),
        infants_on_lap=req.infants_on_lap if req.infants_on_lap is not None else int(sc.get("infants_on_lap", 0) or 0),
        carry_on_bags=req.carry_on_bags if req.carry_on_bags is not None else int(sc.get("carry_on_bags", 0) or 0),
        checked_bags=req.checked_bags if req.checked_bags is not None else int(sc.get("checked_bags", 0) or 0),
        seat_type=req.seat_type or str(sc.get("seat_type", "economy")),
        max_stops=req.max_stops if req.max_stops is not None else sc.get("max_stops"),
        fx_rates=fx_rates,
        fx_spread_iof_pct=req.fx_spread_iof_pct if req.fx_spread_iof_pct is not None else icfg["fx_spread_iof_pct"],
    )


def start_server(host: str = "127.0.0.1", port: int = 8000):
    """Inicia o servidor Uvicorn."""
    uvicorn.run(app, host=host, port=port, log_level="info")


if __name__ == "__main__":
    cfg = load_config()
    env_port = os.environ.get("PORT")
    host = os.environ.get("HOST") or ("0.0.0.0" if env_port else cfg.get("server", {}).get("host", "127.0.0.1"))
    port = int(env_port) if env_port else int(cfg.get("server", {}).get("port", 8000))
    start_server(host=host, port=port)
