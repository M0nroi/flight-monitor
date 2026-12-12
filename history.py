"""
Banco de dados de histórico e Motor de Promoções.
Armazena todos os preços encontrados em SQLite, calcula medianas/percentis históricos,
termômetro de decisão de compra e identifica promoções reais sem distorção de outliers.
Suporta múltiplos aeroportos metropolitanos, multi-origem (GRU/VCP), passageiros e bagagens.
"""
from datetime import datetime, timedelta
import json
import os
import sqlite3
import statistics
from typing import Any

from providers.base import FlightOffer
from turso_db import TursoConnection, is_turso_configured
from validators import sanitize_offer

_DEFAULT_DATA_DIR = os.environ.get(
    "FLIGHT_MONITOR_DATA_DIR",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "data"),
)
DB_PATH = os.environ.get("FLIGHT_MONITOR_DB_PATH", os.path.join(_DEFAULT_DATA_DIR, "flight_history.db"))


def _compute_price_distribution(prices: list[float]) -> dict[str, float | None]:
    """Calcula estatísticas robustas (mediana, P10, P25 e média aparada anti-outlier)."""
    clean = sorted(float(p) for p in prices if p and p > 0)
    if not clean:
        return {
            "min_price": None,
            "max_price": None,
            "median_price": None,
            "p10_price": None,
            "p25_price": None,
            "avg_price": None,
        }

    n = len(clean)
    median_val = float(statistics.median(clean))
    p10_idx = max(0, min(n - 1, int(0.10 * (n - 1))))
    p25_idx = max(0, min(n - 1, int(0.25 * (n - 1))))
    p10_val = clean[p10_idx]
    p25_val = clean[p25_idx]

    # Filtra outliers extremos (ex.: tarifas executivas 3x acima da mediana) da média exibida
    upper_cap = median_val * 2.8
    trimmed = [p for p in clean if p <= upper_cap] or clean
    avg_val = sum(trimmed) / len(trimmed)

    return {
        "min_price": round(clean[0], 2),
        "max_price": round(clean[-1], 2),
        "median_price": round(median_val, 2),
        "p10_price": round(p10_val, 2),
        "p25_price": round(p25_val, 2),
        "avg_price": round(avg_val, 2),
    }


def _build_decision_thermometer(
    min_price: float | None,
    live_min_price: float | None,
    median_price: float | None,
    p10_price: float | None,
    p25_price: float | None,
    alert_price: float | None = None,
) -> dict[str, Any] | None:
    """Gera o Termômetro de Compra comparando o menor preço atual contra P10, mediana e teto."""
    ref_price = live_min_price or min_price
    if ref_price is None or median_price is None or median_price <= 0:
        return None

    discount_vs_median = round(((median_price - ref_price) / median_price) * 100.0, 1)

    if (alert_price and ref_price <= alert_price) or (p10_price and ref_price <= p10_price * 1.03):
        verdict = "COMPRAR_AGORA"
        label = "Comprar Agora"
        if alert_price and ref_price <= alert_price:
            reason = (
                f"Abaixo do seu teto de R$ {alert_price:,.0f} "
                f"e {abs(discount_vs_median):.1f}% abaixo da mediana histórica (R$ {median_price:,.0f})."
            ).replace(",", ".")
        else:
            reason = (
                f"No piso histórico (Top 10% mais barato: P10 R$ {p10_price:,.0f}), "
                f"{abs(discount_vs_median):.1f}% abaixo da mediana (R$ {median_price:,.0f})."
            ).replace(",", ".")
    elif ref_price <= median_price * 1.02:
        verdict = "MONITORAR"
        label = "Monitorar"
        if discount_vs_median >= 0:
            reason = (
                f"Tarifa {discount_vs_median:.1f}% abaixo da mediana (R$ {median_price:,.0f}), "
                f"mas ainda acima do piso ideal P10 (R$ {p10_price:,.0f})."
            ).replace(",", ".")
        else:
            reason = (
                f"Próximo da mediana histórica (R$ {median_price:,.0f}). "
                f"Vale aguardar queda até a faixa de R$ {p25_price or p10_price:,.0f}."
            ).replace(",", ".")
    else:
        verdict = "AGUARDAR"
        label = "Aguardar Queda"
        reason = (
            f"Tarifa {abs(discount_vs_median):.1f}% acima da mediana típica (R$ {median_price:,.0f}). "
            f"Alta probabilidade de encontrar valor menor nos próximos scans."
        ).replace(",", ".")

    return {
        "verdict": verdict,
        "label": label,
        "current_ref_price": round(ref_price, 2),
        "live_min_price": round(live_min_price, 2) if live_min_price else None,
        "historical_min_price": round(min_price, 2) if min_price else None,
        "median_price": round(median_price, 2),
        "p10_price": round(p10_price, 2) if p10_price else None,
        "p25_price": round(p25_price, 2) if p25_price else None,
        "alert_price": round(alert_price, 2) if alert_price else None,
        "discount_vs_median_pct": discount_vs_median,
        "reason": reason,
    }


def _deduplicate_records(rows: list[sqlite3.Row]) -> list[dict[str, Any]]:
    """
    Deduplica itinerários idênticos gravados entre múltiplos scans mantendo
    a ocorrência mais recente (found_at mais novo).
    """
    best_by_key: dict[tuple[Any, ...], dict[str, Any]] = {}
    for row in rows:
        item = dict(row)
        key = (
            (item.get("origin") or "").upper(),
            (item.get("destination") or "").upper(),
            item.get("departure_date") or "",
            item.get("return_date") or "",
            item.get("airlines") or "",
            round(float(item.get("price") or 0.0)),
            item.get("provider") or "Google Flights",
        )
        existing = best_by_key.get(key)
        if not existing or (item.get("found_at") or "") > (existing.get("found_at") or ""):
            best_by_key[key] = item
    return list(best_by_key.values())


class HistoryEngine:
    """Gerencia persistência em SQLite e cálculo de promoções baseado em histórico."""

    def __init__(self, db_path: str = DB_PATH):
        self.db_path = db_path
        self.turso_url = os.environ.get("TURSO_DATABASE_URL", "").strip()
        self.turso_token = os.environ.get("TURSO_AUTH_TOKEN", "").strip()
        self.use_turso = is_turso_configured()
        if not self.use_turso:
            os.makedirs(os.path.dirname(self.db_path), exist_ok=True)
        self._init_db()

    def _get_connection(self) -> Any:
        if self.use_turso:
            return TursoConnection(self.turso_url, self.turso_token)
        conn = sqlite3.connect(self.db_path, timeout=30.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA busy_timeout=30000")
        return conn

    def _init_db(self):
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS flight_records (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    origin TEXT NOT NULL,
                    destination TEXT NOT NULL,
                    route TEXT NOT NULL,
                    departure_date TEXT NOT NULL,
                    departure_time TEXT,
                    return_date TEXT,
                    trip_type TEXT NOT NULL,
                    price REAL NOT NULL,
                    currency TEXT NOT NULL,
                    airlines TEXT NOT NULL,
                    stops INTEGER NOT NULL,
                    duration_minutes INTEGER NOT NULL,
                    adults INTEGER NOT NULL DEFAULT 1,
                    children INTEGER NOT NULL DEFAULT 0,
                    infants_on_lap INTEGER NOT NULL DEFAULT 0,
                    carry_on_bags INTEGER NOT NULL DEFAULT 0,
                    checked_bags INTEGER NOT NULL DEFAULT 0,
                    seat_type TEXT NOT NULL DEFAULT 'economy',
                    google_link TEXT,
                    skyscanner_link TEXT,
                    is_deal INTEGER DEFAULT 0,
                    deal_type TEXT,
                    historical_discount REAL,
                    found_at TEXT NOT NULL,
                    provider TEXT DEFAULT 'Google Flights'
                )
            """)
            cursor.execute("PRAGMA table_info(flight_records)")
            columns = [row[1] for row in cursor.fetchall()]
            if "provider" not in columns:
                cursor.execute("ALTER TABLE flight_records ADD COLUMN provider TEXT DEFAULT 'Google Flights'")
            if "deep_link" not in columns:
                cursor.execute("ALTER TABLE flight_records ADD COLUMN deep_link TEXT")

            cursor.execute("CREATE INDEX IF NOT EXISTS idx_route ON flight_records(route, trip_type)")
            cursor.execute("CREATE INDEX IF NOT EXISTS idx_dest_orig ON flight_records(destination, origin, adults)")
            cursor.execute("CREATE INDEX IF NOT EXISTS idx_orig_dest_trip_pax_price ON flight_records(origin, destination, trip_type, adults, children, price)")
            cursor.execute("CREATE INDEX IF NOT EXISTS idx_dest_orig_price ON flight_records(destination, origin, price)")
            cursor.execute("CREATE INDEX IF NOT EXISTS idx_deal_orig_dest_price ON flight_records(is_deal, origin, destination, adults, price)")
            cursor.execute("CREATE INDEX IF NOT EXISTS idx_passengers ON flight_records(route, adults, children)")
            cursor.execute("CREATE INDEX IF NOT EXISTS idx_dates ON flight_records(departure_date, return_date)")
            cursor.execute("CREATE INDEX IF NOT EXISTS idx_deals ON flight_records(is_deal)")

            # Tabela dedicada para estratégias inteligentes e jumps multi-salto (1..3 saltos, 18 meses)
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS smart_jump_strategies (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    strategy_key TEXT NOT NULL UNIQUE,
                    origin TEXT NOT NULL,
                    destination TEXT NOT NULL,
                    year_month TEXT NOT NULL,
                    trip_type TEXT NOT NULL DEFAULT 'round-trip',
                    jumps INTEGER NOT NULL DEFAULT 1,
                    strategy_type TEXT NOT NULL DEFAULT 'hub_jump',
                    path_label TEXT NOT NULL,
                    hubs_json TEXT NOT NULL,
                    departure_date TEXT,
                    return_date TEXT,
                    total_price REAL NOT NULL,
                    baseline_price REAL,
                    net_savings REAL NOT NULL DEFAULT 0,
                    savings_pct REAL NOT NULL DEFAULT 0,
                    is_cheaper INTEGER NOT NULL DEFAULT 0,
                    meets_threshold INTEGER NOT NULL DEFAULT 0,
                    smart_score INTEGER NOT NULL DEFAULT 50,
                    adults INTEGER NOT NULL DEFAULT 1,
                    children INTEGER NOT NULL DEFAULT 0,
                    payload_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
            """)
            cursor.execute("CREATE INDEX IF NOT EXISTS idx_sjs_dest_orig_ym ON smart_jump_strategies(destination, origin, year_month)")
            cursor.execute("CREATE INDEX IF NOT EXISTS idx_sjs_cheaper_sav ON smart_jump_strategies(is_cheaper, jumps, net_savings DESC)")
            cursor.execute("CREATE INDEX IF NOT EXISTS idx_sjs_adults ON smart_jump_strategies(adults, children, destination)")

            # Configurações persistidas no banco (essencial para Hugging Face Spaces / Render com Turso)
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS app_settings (
                    key TEXT PRIMARY KEY,
                    value_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
            """)
            conn.commit()

    def get_setting(self, key: str) -> Any:
        """Lê uma configuração JSON persistida no banco (retorna None se não existir)."""
        try:
            with self._get_connection() as conn:
                row = conn.execute("SELECT value_json FROM app_settings WHERE key = ? LIMIT 1", (key,)).fetchone()
                if row and row["value_json"]:
                    return json.loads(row["value_json"])
        except Exception:
            return None
        return None

    def set_setting(self, key: str, value: Any) -> bool:
        """Persiste uma configuração JSON na tabela app_settings."""
        try:
            payload = json.dumps(value, ensure_ascii=False)
            now_iso = datetime.now().isoformat()
            with self._get_connection() as conn:
                conn.execute(
                    """
                    INSERT INTO app_settings (key, value_json, updated_at)
                    VALUES (?, ?, ?)
                    ON CONFLICT(key) DO UPDATE SET
                        value_json = excluded.value_json,
                        updated_at = excluded.updated_at
                    """,
                    (key, payload, now_iso),
                )
                conn.commit()
            return True
        except Exception:
            return False

    def _build_scope_filter(
        self,
        origin: str,
        destination: str,
        destinations: list[str] | None = None,
        allowed_origins: list[str] | None = None,
    ) -> tuple[list[str], list[Any]]:
        """Constrói cláusulas WHERE de origem (respeitando origens configuradas em ALL) + aeroportos do destino."""
        dest_list = [d.strip().upper() for d in (destinations or [destination]) if d and d.strip()]
        if not dest_list:
            dest_list = [destination.strip().upper()]

        is_all_origin = (origin or "").strip().upper() == "ALL"
        where: list[str] = []
        params: list[Any] = []

        if len(dest_list) == 1 and not is_all_origin:
            where.append("route = ?")
            params.append(f"{origin.strip().upper()}-{dest_list[0]}")
        else:
            if not is_all_origin:
                where.append("origin = ?")
                params.append(origin.strip().upper())
            elif allowed_origins:
                orig_list = list(dict.fromkeys(o.strip().upper() for o in allowed_origins if o and o.strip()))
                if len(orig_list) == 1:
                    where.append("origin = ?")
                    params.append(orig_list[0])
                elif len(orig_list) > 1:
                    orig_ph = ", ".join(["?"] * len(orig_list))
                    where.append(f"origin IN ({orig_ph})")
                    params.extend(orig_list)
            if len(dest_list) == 1:
                where.append("destination = ?")
                params.append(dest_list[0])
            else:
                placeholders = ", ".join(["?"] * len(dest_list))
                where.append(f"destination IN ({placeholders})")
                params.extend(dest_list)

        return where, params

    def _resolve_filtered_where(
        self,
        cursor: sqlite3.Cursor,
        origin: str,
        destination: str,
        trip_type: str | None = None,
        adults: int | None = None,
        children: int | None = None,
        destinations: list[str] | None = None,
        allowed_origins: list[str] | None = None,
    ) -> tuple[list[str], list[Any]]:
        """Aplica filtro com fallback progressivo (pax exato -> trip_type -> escopo base)."""
        base_where, base_params = self._build_scope_filter(
            origin, destination, destinations=destinations, allowed_origins=allowed_origins
        )

        exact_where = list(base_where)
        exact_params = list(base_params)
        if trip_type:
            exact_where.append("trip_type = ?")
            exact_params.append(trip_type)
        if adults is not None and adults > 0:
            exact_where.append("adults = ?")
            exact_params.append(adults)
            if children is not None:
                exact_where.append("children = ?")
                exact_params.append(children)

        cursor.execute(f"SELECT 1 FROM flight_records WHERE {' AND '.join(exact_where)} LIMIT 1", exact_params)
        if cursor.fetchone():
            return exact_where, exact_params

        if trip_type:
            trip_where = list(base_where) + ["trip_type = ?"]
            trip_params = list(base_params) + [trip_type]
            cursor.execute(f"SELECT 1 FROM flight_records WHERE {' AND '.join(trip_where)} LIMIT 1", trip_params)
            if cursor.fetchone():
                return trip_where, trip_params

        return base_where, base_params

    def get_route_stats(
        self,
        origin: str,
        destination: str,
        trip_type: str | None = None,
        adults: int | None = None,
        children: int | None = None,
        destinations: list[str] | None = None,
        alert_price: float | None = None,
        allowed_origins: list[str] | None = None,
    ) -> dict[str, Any]:
        """
        Calcula estatísticas históricas robustas (min, mediana, P10, P25, média aparada),
        menor preço vivo (últimas 36h) e Termômetro de Decisão de Compra.
        Suporta origin='ALL' (filtrado por allowed_origins) e aeroportos metropolitanos via `destinations`.
        """
        with self._get_connection() as conn:
            cursor = conn.cursor()
            used_where, used_params = self._resolve_filtered_where(
                cursor, origin, destination, trip_type=trip_type,
                adults=adults, children=children, destinations=destinations,
                allowed_origins=allowed_origins,
            )

            cursor.execute(
                f"SELECT price, found_at FROM flight_records WHERE {' AND '.join(used_where)} AND price > 0",
                used_params,
            )
            price_rows = cursor.fetchall()
            if not price_rows:
                return {
                    "total_samples": 0,
                    "min_price": None,
                    "avg_price": None,
                    "max_price": None,
                    "median_price": None,
                    "p10_price": None,
                    "p25_price": None,
                    "live_min_price": None,
                    "decision": None,
                    "cheapest_provider": "Google Flights",
                    "cheapest_airline": "N/A",
                    "cheapest_flight": None,
                }

            all_prices = [float(r["price"]) for r in price_rows]
            dist = _compute_price_distribution(all_prices)

            cutoff_iso = (datetime.now() - timedelta(hours=36)).isoformat()
            live_prices = [float(r["price"]) for r in price_rows if (r["found_at"] or "") >= cutoff_iso]
            live_min = round(min(live_prices), 2) if live_prices else None

            cursor.execute(
                f"""
                SELECT * FROM flight_records
                WHERE {" AND ".join(used_where)} AND price > 0
                ORDER BY price ASC, found_at DESC LIMIT 1
                """,
                used_params,
            )
            cf_row = cursor.fetchone()
            cheapest_flight = dict(cf_row) if cf_row else {}
            if cheapest_flight and cheapest_flight.get("price") is not None:
                cheapest_flight["price"] = round(float(cheapest_flight["price"]), 2)

            decision = _build_decision_thermometer(
                min_price=dist["min_price"],
                live_min_price=live_min,
                median_price=dist["median_price"],
                p10_price=dist["p10_price"],
                p25_price=dist["p25_price"],
                alert_price=alert_price,
            )

            return {
                "total_samples": len(all_prices),
                "min_price": dist["min_price"],
                "avg_price": dist["avg_price"],
                "max_price": dist["max_price"],
                "median_price": dist["median_price"],
                "p10_price": dist["p10_price"],
                "p25_price": dist["p25_price"],
                "live_min_price": live_min,
                "decision": decision,
                "cheapest_provider": cheapest_flight.get("provider") or "Google Flights",
                "cheapest_airline": cheapest_flight.get("airlines") or "N/A",
                "cheapest_flight": cheapest_flight,
            }

    def evaluate_offer(
        self,
        offer: FlightOffer,
        alert_price: float | None = None,
        min_discount_pct: float = 15.0,
        batch_avg: float | None = None,
        batch_min: float | None = None,
        precomputed_stats: dict[str, Any] | None = None,
    ) -> FlightOffer:
        """
        Compara o voo com a mediana histórica da rota (evitando distorção de outliers)
        e classifica promoções com precisão estatística.
        """
        trip_type = "round-trip" if offer.is_round_trip else "one-way"
        stats = precomputed_stats if precomputed_stats is not None else self.get_route_stats(
            offer.origin, offer.destination, trip_type=trip_type,
            adults=offer.adults, children=offer.children,
        )

        # Prioriza mediana histórica se houver base estatística suficiente
        samples = stats.get("total_samples", 0)
        ref_baseline = (stats.get("median_price") if samples >= 5 else None) or stats.get("avg_price") or batch_avg
        min_price = stats.get("min_price") or batch_min

        offer.is_deal = False
        offer.deal_type = None
        offer.historical_discount = None

        if ref_baseline and ref_baseline > 0:
            discount = ((ref_baseline - offer.price) / ref_baseline) * 100
            offer.historical_discount = round(discount, 1)

            if samples >= 5 and min_price and offer.price <= min_price and discount >= 5.0:
                offer.is_deal = True
                offer.deal_type = "RECORDE HISTÓRICO 🏆"
            elif discount >= 25.0:
                offer.is_deal = True
                offer.deal_type = f"SUPER PROMOÇÃO 🔥 (-{offer.historical_discount:.0f}%)"
            elif discount >= min_discount_pct:
                offer.is_deal = True
                offer.deal_type = f"BOA OFERTA 🏷️ (-{offer.historical_discount:.0f}%)"

        if alert_price is not None and offer.price <= alert_price:
            offer.is_deal = True
            if not offer.deal_type:
                offer.deal_type = "ALERTA DE TETO ATINGIDO 🎯"

        return offer

    def save_offers(
        self,
        offers: list[FlightOffer],
        alert_price: float | None = None,
        min_discount_pct: float = 15.0,
    ) -> list[FlightOffer]:
        """Sanitiza, avalia e grava ofertas validadas no banco de dados SQLite."""
        if not offers:
            return []

        valid_offers: list[FlightOffer] = []
        for raw in offers:
            clean = sanitize_offer(raw)
            if clean is not None:
                valid_offers.append(clean)

        if not valid_offers:
            return []

        batch_prices = sorted(o.price for o in valid_offers if o.price > 0)
        batch_ref = float(statistics.median(batch_prices)) if batch_prices else None
        batch_min = batch_prices[0] if batch_prices else None

        evaluated_offers: list[FlightOffer] = []
        insert_rows: list[tuple[Any, ...]] = []
        # Cache por rota dentro do lote: evita repetir get_route_stats centenas de vezes (crítico para Turso Cloud!)
        stats_cache: dict[tuple[Any, ...], dict[str, Any]] = {}
        for o in valid_offers:
            trip_type = "round-trip" if o.is_round_trip else "one-way"
            s_key = (o.origin, o.destination, trip_type, o.adults, o.children)
            if s_key not in stats_cache:
                stats_cache[s_key] = self.get_route_stats(
                    o.origin, o.destination, trip_type=trip_type,
                    adults=o.adults, children=o.children,
                )
            self.evaluate_offer(
                o,
                alert_price=alert_price,
                min_discount_pct=min_discount_pct,
                batch_avg=batch_ref,
                batch_min=batch_min,
                precomputed_stats=stats_cache[s_key],
            )
            evaluated_offers.append(o)

            links = o.get_links()
            insert_rows.append((
                o.origin, o.destination, o.route_key, o.departure_date, o.departure_time,
                o.return_date, trip_type, o.price, o.currency, o.airlines_str, o.stops,
                o.duration_minutes, o.adults, o.children, o.infants_on_lap,
                o.carry_on_bags, o.checked_bags, o.seat_type,
                links["google_flights"], links["skyscanner"],
                1 if o.is_deal else 0, o.deal_type, o.historical_discount, o.found_at,
                getattr(o, "provider", "Google Flights"),
                getattr(o, "deep_link", None),
            ))

        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.executemany(
                """
                INSERT INTO flight_records (
                    origin, destination, route, departure_date, departure_time,
                    return_date, trip_type, price, currency, airlines, stops,
                    duration_minutes, adults, children, infants_on_lap,
                    carry_on_bags, checked_bags, seat_type, google_link,
                    skyscanner_link, is_deal, deal_type, historical_discount, found_at, provider, deep_link
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                insert_rows,
            )
            conn.commit()
        return evaluated_offers

    def get_latest_rankings(
        self,
        origin: str,
        destination: str,
        trip_type: str | None = None,
        adults: int | None = None,
        children: int | None = None,
        limit: int = 30,
        destinations: list[str] | None = None,
        allowed_origins: list[str] | None = None,
    ) -> list[dict[str, Any]]:
        """
        Retorna os melhores voos deduplicados para o destino (incluindo aeroportos alternativos)
        filtrando estritamente por origem e passageiros.
        """
        with self._get_connection() as conn:
            cursor = conn.cursor()
            used_where, used_params = self._resolve_filtered_where(
                cursor, origin, destination, trip_type=trip_type,
                adults=adults, children=children, destinations=destinations,
                allowed_origins=allowed_origins,
            )

            # Busca um pool ampliado para garantir variedade após deduplicação
            pool_limit = max(250, limit * 8)
            cursor.execute(
                f"""
                SELECT * FROM flight_records
                WHERE {" AND ".join(used_where)} AND price > 0
                ORDER BY price ASC, found_at DESC LIMIT ?
                """,
                [*used_params, pool_limit],
            )
            deduped = _deduplicate_records(cursor.fetchall())
            deduped.sort(key=lambda r: (float(r.get("price") or 0.0), int(r.get("duration_minutes") or 9999)))
            return deduped[:limit]

    def get_monthly_stats(
        self,
        origin: str,
        destination: str,
        trip_type: str | None = None,
        adults: int | None = None,
        children: int | None = None,
        destinations: list[str] | None = None,
        allowed_origins: list[str] | None = None,
    ) -> dict[str, Any]:
        """
        Calcula estatísticas mensais (YYYY-MM) mantendo consistência exata de origem e passageiros
        entre o agrupamento mensal e a seleção da menor oferta de cada mês.
        """
        month_names = {
            "01": "Janeiro", "02": "Fevereiro", "03": "Março", "04": "Abril",
            "05": "Maio", "06": "Junho", "07": "Julho", "08": "Agosto",
            "09": "Setembro", "10": "Outubro", "11": "Novembro", "12": "Dezembro",
        }

        with self._get_connection() as conn:
            cursor = conn.cursor()
            used_where, used_params = self._resolve_filtered_where(
                cursor, origin, destination, trip_type=trip_type,
                adults=adults, children=children, destinations=destinations,
                allowed_origins=allowed_origins,
            )

            if self.use_turso:
                # Caminho ultra-rápido para Turso Cloud: 1 única query traz agregados + voo mais barato de cada mês!
                cursor.execute(
                    f"""
                    WITH ranked AS (
                        SELECT
                            *,
                            substr(departure_date, 1, 7) AS ym,
                            COUNT(*) OVER (PARTITION BY substr(departure_date, 1, 7)) AS m_samples,
                            MIN(price) OVER (PARTITION BY substr(departure_date, 1, 7)) AS m_min,
                            AVG(price) OVER (PARTITION BY substr(departure_date, 1, 7)) AS m_avg,
                            MAX(price) OVER (PARTITION BY substr(departure_date, 1, 7)) AS m_max,
                            ROW_NUMBER() OVER (PARTITION BY substr(departure_date, 1, 7) ORDER BY price ASC, found_at DESC) AS rn
                        FROM flight_records
                        WHERE {" AND ".join(used_where)} AND price > 0
                    )
                    SELECT * FROM ranked WHERE rn = 1 ORDER BY ym ASC
                    """,
                    used_params,
                )
                ranked_rows = cursor.fetchall()
                if not ranked_rows:
                    return {"best_month": None, "months": []}

                months_list = []
                for best_row in ranked_rows:
                    cheapest_flight = dict(best_row)
                    ym = cheapest_flight.get("ym") or ""
                    parts = ym.split("-") if ym else []
                    m_code = parts[1] if len(parts) > 1 else ""
                    y_str = parts[0] if len(parts) > 0 else ""
                    m_name = f"{month_names.get(m_code, m_code)} {y_str}".strip()

                    provider = cheapest_flight.get("provider") or "Google Flights"
                    airline = cheapest_flight.get("airlines") or "N/A"
                    real_origin = cheapest_flight.get("origin") or ("GRU" if origin.upper() == "ALL" else origin.upper())
                    real_dest = cheapest_flight.get("destination") or destination.upper()

                    months_list.append({
                        "year_month": ym,
                        "month_name": m_name,
                        "origin": real_origin,
                        "destination": real_dest,
                        "total_samples": int(cheapest_flight.get("m_samples") or 1),
                        "min_price": round(float(cheapest_flight["m_min"]), 2) if cheapest_flight.get("m_min") else None,
                        "avg_price": round(float(cheapest_flight["m_avg"]), 2) if cheapest_flight.get("m_avg") else None,
                        "max_price": round(float(cheapest_flight["m_max"]), 2) if cheapest_flight.get("m_max") else None,
                        "cheapest_provider": provider,
                        "cheapest_airline": airline,
                        "cheapest_date": cheapest_flight.get("departure_date"),
                        "cheapest_return_date": cheapest_flight.get("return_date"),
                        "adults": cheapest_flight.get("adults"),
                        "children": cheapest_flight.get("children"),
                        "carry_on_bags": cheapest_flight.get("carry_on_bags"),
                        "checked_bags": cheapest_flight.get("checked_bags"),
                        "seat_type": cheapest_flight.get("seat_type"),
                        "google_link": cheapest_flight.get("google_link"),
                        "skyscanner_link": cheapest_flight.get("skyscanner_link"),
                        "deep_link": cheapest_flight.get("deep_link"),
                    })
            else:
                cursor.execute(
                    f"""
                    SELECT 
                        substr(departure_date, 1, 7) as year_month,
                        COUNT(*) as total_samples,
                        MIN(price) as min_price,
                        AVG(price) as avg_price,
                        MAX(price) as max_price
                    FROM flight_records
                    WHERE {" AND ".join(used_where)} AND price > 0
                    GROUP BY year_month
                    ORDER BY year_month ASC
                    """,
                    used_params,
                )
                rows = cursor.fetchall()
                if not rows:
                    return {"best_month": None, "months": []}

                months_list = []
                for r in rows:
                    ym = r["year_month"]
                    parts = ym.split("-") if ym else []
                    m_code = parts[1] if len(parts) > 1 else ""
                    y_str = parts[0] if len(parts) > 0 else ""
                    m_name = f"{month_names.get(m_code, m_code)} {y_str}".strip()

                    month_where = list(used_where) + ["substr(departure_date, 1, 7) = ?", "price > 0"]
                    month_params = [*used_params, ym]
                    cursor.execute(
                        f"""
                        SELECT * FROM flight_records
                        WHERE {" AND ".join(month_where)}
                        ORDER BY price ASC, found_at DESC LIMIT 1
                        """,
                        month_params,
                    )
                    best_row = cursor.fetchone()
                    cheapest_flight = dict(best_row) if best_row else {}

                    provider = cheapest_flight.get("provider") or "Google Flights"
                    airline = cheapest_flight.get("airlines") or "N/A"
                    real_origin = cheapest_flight.get("origin") or ("GRU" if origin.upper() == "ALL" else origin.upper())
                    real_dest = cheapest_flight.get("destination") or destination.upper()

                    months_list.append({
                        "year_month": ym,
                        "month_name": m_name,
                        "origin": real_origin,
                        "destination": real_dest,
                        "total_samples": r["total_samples"],
                        "min_price": round(float(r["min_price"]), 2) if r["min_price"] else None,
                        "avg_price": round(float(r["avg_price"]), 2) if r["avg_price"] else None,
                        "max_price": round(float(r["max_price"]), 2) if r["max_price"] else None,
                        "cheapest_provider": provider,
                        "cheapest_airline": airline,
                        "cheapest_date": cheapest_flight.get("departure_date"),
                        "cheapest_return_date": cheapest_flight.get("return_date"),
                        "adults": cheapest_flight.get("adults"),
                        "children": cheapest_flight.get("children"),
                        "carry_on_bags": cheapest_flight.get("carry_on_bags"),
                        "checked_bags": cheapest_flight.get("checked_bags"),
                        "seat_type": cheapest_flight.get("seat_type"),
                        "google_link": cheapest_flight.get("google_link"),
                        "skyscanner_link": cheapest_flight.get("skyscanner_link"),
                        "deep_link": cheapest_flight.get("deep_link"),
                    })

            valid_months = [m for m in months_list if m["min_price"] is not None]
            best_month = None
            if valid_months:
                best_month = dict(min(valid_months, key=lambda m: (m["min_price"], m["avg_price"] or m["min_price"])))
                other_avgs = [m["avg_price"] for m in valid_months if m["avg_price"] and m["year_month"] != best_month["year_month"]]
                if other_avgs:
                    benchmark_avg = sum(other_avgs) / len(other_avgs)
                    if benchmark_avg > 0 and best_month["min_price"]:
                        diff = benchmark_avg - best_month["min_price"]
                        best_month["savings_vs_other_months"] = round(diff, 2)
                        best_month["savings_pct"] = round((diff / benchmark_avg) * 100, 1)

            return {
                "best_month": best_month,
                "months": months_list,
            }

    def get_bulk_destinations_summary(
        self,
        origin: str,
        destinations_cfg: list[dict[str, Any]],
        adults: int = 1,
        children: int = 0,
        allowed_origins: list[str] | None = None,
    ) -> dict[str, tuple[dict[str, Any], dict[str, Any]]]:
        """
        Calcula (stats, monthly) de TODOS os destinos configurados em 1 ÚNICA query SQL!
        Elimina 200+ round-trips HTTP no Render EUA <-> Turso São Paulo (de ~32s para ~0.25s).
        """
        from validators import expand_destination_airports

        month_names = {
            "01": "Janeiro", "02": "Fevereiro", "03": "Março", "04": "Abril",
            "05": "Maio", "06": "Junho", "07": "Julho", "08": "Agosto",
            "09": "Setembro", "10": "Outubro", "11": "Novembro", "12": "Dezembro",
        }

        airport_to_primary: dict[str, str] = {}
        all_airports: list[str] = []
        dest_meta: dict[str, dict[str, Any]] = {}
        for d in destinations_cfg:
            code = str(d.get("code") or "").upper()
            if not code:
                continue
            dest_meta[code] = d
            for ap in expand_destination_airports(code, d.get("alt_airports")):
                airport_to_primary.setdefault(ap, code)
                if ap not in all_airports:
                    all_airports.append(ap)

        if not all_airports:
            return {}

        is_all_origin = (origin or "").strip().upper() == "ALL"
        where = ["price > 0"]
        params: list[Any] = []
        if not is_all_origin:
            where.append("origin = ?")
            params.append(origin.strip().upper())
        elif allowed_origins:
            origs = list(dict.fromkeys(o.strip().upper() for o in allowed_origins if o and o.strip()))
            if origs:
                ph = ", ".join(["?"] * len(origs))
                where.append(f"origin IN ({ph})")
                params.extend(origs)

        dest_ph = ", ".join(["?"] * len(all_airports))
        where.append(f"destination IN ({dest_ph})")
        params.extend(all_airports)

        # Seleciona colunas necessárias (sem google_link gigante que será reconstruído e validado)
        select_cols = (
            "origin, destination, route, departure_date, departure_time, return_date, trip_type, "
            "price, currency, airlines, stops, duration_minutes, adults, children, infants_on_lap, "
            "carry_on_bags, checked_bags, seat_type, is_deal, deal_type, historical_discount, found_at, provider, deep_link"
        )

        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                f"""
                SELECT {select_cols} FROM flight_records
                WHERE {' AND '.join(where)}
                ORDER BY price ASC
                LIMIT 6000
                """,
                params,
            )
            all_rows = [dict(r) for r in cursor.fetchall()]

        by_primary: dict[str, list[dict[str, Any]]] = {code: [] for code in dest_meta}
        for row in all_rows:
            prim = airport_to_primary.get((row.get("destination") or "").upper())
            if prim:
                by_primary[prim].append(row)

        cutoff_iso = (datetime.now() - timedelta(hours=36)).isoformat()
        output: dict[str, tuple[dict[str, Any], dict[str, Any]]] = {}

        for code, d in dest_meta.items():
            raw_pool = by_primary.get(code) or []
            trip_type = d.get("trip_type")
            alert_price = d.get("alert_price_threshold")

            # Mesmo fallback progressivo de _resolve_filtered_where: pax+trip -> trip -> todos
            exact_pool = [
                r for r in raw_pool
                if (not trip_type or r.get("trip_type") == trip_type)
                and int(r.get("adults") or 1) == adults
                and int(r.get("children") or 0) == children
            ]
            if exact_pool:
                pool = exact_pool
            elif trip_type:
                trip_pool = [r for r in raw_pool if r.get("trip_type") == trip_type]
                pool = trip_pool or raw_pool
            else:
                pool = raw_pool

            if not pool:
                empty_stats = {
                    "total_samples": 0,
                    "min_price": None,
                    "avg_price": None,
                    "max_price": None,
                    "median_price": None,
                    "p10_price": None,
                    "p25_price": None,
                    "live_min_price": None,
                    "decision": None,
                    "cheapest_provider": "Google Flights",
                    "cheapest_airline": "N/A",
                    "cheapest_flight": None,
                }
                output[code] = (empty_stats, {"best_month": None, "months": []})
                continue

            all_prices = [float(r["price"]) for r in pool if r.get("price")]
            dist = _compute_price_distribution(all_prices)
            live_prices = [float(r["price"]) for r in pool if (r.get("found_at") or "") >= cutoff_iso]
            live_min = round(min(live_prices), 2) if live_prices else None

            cheapest_flight = dict(min(pool, key=lambda r: (float(r["price"]), -(len(r.get("found_at") or "")))))
            cheapest_flight["price"] = round(float(cheapest_flight["price"]), 2)

            decision = _build_decision_thermometer(
                min_price=dist["min_price"],
                live_min_price=live_min,
                median_price=dist["median_price"],
                p10_price=dist["p10_price"],
                p25_price=dist["p25_price"],
                alert_price=alert_price,
            )

            stats = {
                "total_samples": len(all_prices),
                "min_price": dist["min_price"],
                "avg_price": dist["avg_price"],
                "max_price": dist["max_price"],
                "median_price": dist["median_price"],
                "p10_price": dist["p10_price"],
                "p25_price": dist["p25_price"],
                "live_min_price": live_min,
                "decision": decision,
                "cheapest_provider": cheapest_flight.get("provider") or "Google Flights",
                "cheapest_airline": cheapest_flight.get("airlines") or "N/A",
                "cheapest_flight": cheapest_flight,
            }

            # Estatísticas mensais (18 meses) em memória sem novas queries!
            by_ym: dict[str, list[dict[str, Any]]] = {}
            for r in pool:
                ym = (r.get("departure_date") or "")[:7]
                if len(ym) == 7:
                    by_ym.setdefault(ym, []).append(r)

            months_list = []
            for ym in sorted(by_ym.keys()):
                m_rows = by_ym[ym]
                m_prices = [float(r["price"]) for r in m_rows]
                best_r = min(m_rows, key=lambda r: float(r["price"]))
                parts = ym.split("-")
                m_name = f"{month_names.get(parts[1], parts[1])} {parts[0]}".strip()
                months_list.append({
                    "year_month": ym,
                    "month_name": m_name,
                    "origin": best_r.get("origin") or ("GRU" if is_all_origin else origin.upper()),
                    "destination": best_r.get("destination") or code,
                    "total_samples": len(m_prices),
                    "min_price": round(min(m_prices), 2),
                    "avg_price": round(sum(m_prices) / len(m_prices), 2),
                    "max_price": round(max(m_prices), 2),
                    "cheapest_provider": best_r.get("provider") or "Google Flights",
                    "cheapest_airline": best_r.get("airlines") or "N/A",
                    "cheapest_date": best_r.get("departure_date"),
                    "cheapest_return_date": best_r.get("return_date"),
                    "adults": best_r.get("adults"),
                    "children": best_r.get("children"),
                    "carry_on_bags": best_r.get("carry_on_bags"),
                    "checked_bags": best_r.get("checked_bags"),
                    "seat_type": best_r.get("seat_type"),
                    "deep_link": best_r.get("deep_link"),
                })

            best_month = None
            if months_list:
                best_month = dict(min(months_list, key=lambda m: (m["min_price"], m["avg_price"] or m["min_price"])))
                other_avgs = [m["avg_price"] for m in months_list if m["avg_price"] and m["year_month"] != best_month["year_month"]]
                if other_avgs:
                    bench = sum(other_avgs) / len(other_avgs)
                    if bench > 0 and best_month["min_price"]:
                        diff = bench - best_month["min_price"]
                        best_month["savings_vs_other_months"] = round(diff, 2)
                        best_month["savings_pct"] = round((diff / bench) * 100.0, 1)

            output[code] = (stats, {"best_month": best_month, "months": months_list})

        return output

    def get_all_promotions(
        self,
        adults: int | None = None,
        children: int | None = None,
        limit: int = 50,
        origin: str | None = None,
        allowed_destinations: list[str] | None = None,
        allowed_origins: list[str] | None = None,
    ) -> list[dict[str, Any]]:
        """
        Retorna promoções deduplicadas filtradas apenas pelos destinos e origens ativos do config.json,
        origem selecionada e perfil de passageiros, eliminando rotas antigas/excluídas ou pernas internas.
        """
        with self._get_connection() as conn:
            cursor = conn.cursor()
            where_clauses = ["is_deal = 1", "price > 0"]
            params: list[Any] = []

            if origin and origin.upper() != "ALL":
                where_clauses.append("origin = ?")
                params.append(origin.upper())
            elif allowed_origins:
                norm_origs = list(dict.fromkeys(o.strip().upper() for o in allowed_origins if o and o.strip()))
                if len(norm_origs) == 1:
                    where_clauses.append("origin = ?")
                    params.append(norm_origs[0])
                elif len(norm_origs) > 1:
                    orig_ph = ", ".join(["?"] * len(norm_origs))
                    where_clauses.append(f"origin IN ({orig_ph})")
                    params.extend(norm_origs)

            if allowed_destinations:
                norm_dests = [d.strip().upper() for d in allowed_destinations if d and d.strip()]
                if norm_dests:
                    placeholders = ", ".join(["?"] * len(norm_dests))
                    where_clauses.append(f"destination IN ({placeholders})")
                    params.extend(norm_dests)

            exact_where = list(where_clauses)
            exact_params = list(params)
            if adults is not None and adults > 0:
                exact_where.append("adults = ?")
                exact_params.append(adults)
                if children is not None:
                    exact_where.append("children = ?")
                    exact_params.append(children)

            pool_limit = max(300, limit * 6)
            cursor.execute(
                f"""
                SELECT * FROM flight_records
                WHERE {" AND ".join(exact_where)}
                ORDER BY price ASC, found_at DESC
                LIMIT ?
                """,
                (*exact_params, pool_limit),
            )
            rows = cursor.fetchall()
            if not rows:
                cursor.execute(
                    f"""
                    SELECT * FROM flight_records
                    WHERE {" AND ".join(where_clauses)}
                    ORDER BY price ASC, found_at DESC
                    LIMIT ?
                    """,
                    (*params, pool_limit),
                )
                rows = cursor.fetchall()

            deduped = _deduplicate_records(rows)
            # Ordena destacando as menores tarifas e descontos mais recentes
            deduped.sort(key=lambda r: (float(r.get("price") or 0.0), -(float(r.get("historical_discount") or 0.0))))
            return deduped[:limit]

    def get_price_trends_by_date(
        self,
        origin: str,
        destination: str,
        adults: int | None = None,
        children: int | None = None,
        destinations: list[str] | None = None,
        allowed_origins: list[str] | None = None,
    ) -> list[dict[str, Any]]:
        """Retorna os preços mínimos por data de partida para plotar gráficos de tendência."""
        with self._get_connection() as conn:
            cursor = conn.cursor()
            used_where, used_params = self._resolve_filtered_where(
                cursor, origin, destination, trip_type=None,
                adults=adults, children=children, destinations=destinations,
                allowed_origins=allowed_origins,
            )
            cursor.execute(
                f"""
                SELECT 
                    departure_date,
                    ROUND(MIN(price), 2) as min_price,
                    ROUND(AVG(price), 2) as avg_price,
                    MIN(return_date) as sample_return
                FROM flight_records
                WHERE {" AND ".join(used_where)} AND price > 0
                GROUP BY departure_date
                ORDER BY departure_date ASC
                LIMIT 60
                """,
                used_params,
            )
            return [dict(row) for row in cursor.fetchall()]

    def get_database_diagnostics(
        self,
        allowed_destinations: list[str] | None = None,
        allowed_origins: list[str] | None = None,
    ) -> dict[str, Any]:
        """Retorna métricas de auditoria do banco para o endpoint /api/health/validation."""
        with self._get_connection() as conn:
            cursor = conn.cursor()
            total_records = cursor.execute("SELECT COUNT(*) FROM flight_records").fetchone()[0]
            by_origin = {
                row["origin"]: row["cnt"]
                for row in cursor.execute("SELECT origin, COUNT(*) as cnt FROM flight_records GROUP BY origin").fetchall()
            }
            by_provider = {
                (row["provider"] or "Google Flights"): row["cnt"]
                for row in cursor.execute("SELECT provider, COUNT(*) as cnt FROM flight_records GROUP BY provider").fetchall()
            }
            invalid_prices = cursor.execute("SELECT COUNT(*) FROM flight_records WHERE price IS NULL OR price <= 0").fetchone()[0]
            last_found = cursor.execute("SELECT MAX(found_at) FROM flight_records").fetchone()[0]

            active_records = total_records
            if allowed_destinations:
                dest_ph = ", ".join(["?"] * len(allowed_destinations))
                act_where = [f"destination IN ({dest_ph})"]
                act_params: list[Any] = [d.upper() for d in allowed_destinations]
                if allowed_origins:
                    orig_norm = list(dict.fromkeys(o.strip().upper() for o in allowed_origins if o and o.strip()))
                    if orig_norm:
                        orig_ph = ", ".join(["?"] * len(orig_norm))
                        act_where.append(f"origin IN ({orig_ph})")
                        act_params.extend(orig_norm)
                active_records = cursor.execute(
                    f"SELECT COUNT(*) FROM flight_records WHERE {' AND '.join(act_where)}",
                    act_params,
                ).fetchone()[0]

            return {
                "total_records": total_records,
                "active_routes_records": active_records,
                "records_by_origin": by_origin,
                "records_by_provider": by_provider,
                "invalid_price_records": invalid_prices,
                "last_record_at": last_found,
            }

    def save_smart_strategies(self, strategies: list[dict[str, Any]]) -> int:
        """Persiste ou atualiza estratégias inteligentes/jumps (upsert em lote via executemany)."""
        if not strategies:
            return 0
        now_iso = datetime.now().isoformat()
        rows_to_upsert: list[tuple[Any, ...]] = []
        for s in strategies:
            orig = str(s.get("origin") or "").upper()
            dest = str(s.get("destination") or "").upper()
            ym = str(s.get("year_month") or "")
            hubs = [str(h).upper() for h in (s.get("hubs") or [])]
            jumps = max(1, int(s.get("jumps") or len(hubs) or 1))
            adults = max(1, int(s.get("adults") or 1))
            children = max(0, int(s.get("children") or 0))
            trip_type = str(s.get("trip_type") or "round-trip")
            if not orig or not dest or not ym:
                continue

            strategy_key = f"{orig}|{'-'.join(hubs)}|{dest}|{ym}|{trip_type}|{adults}|{children}"
            rows_to_upsert.append((
                strategy_key,
                orig,
                dest,
                ym,
                trip_type,
                jumps,
                str(s.get("strategy_type") or "hub_jump"),
                str(s.get("path_label") or f"{orig} ➔ {dest}"),
                json.dumps(hubs, ensure_ascii=False),
                s.get("departure_date"),
                s.get("return_date"),
                round(float(s.get("total_price_brl") or s.get("total_price") or 0.0), 2),
                round(float(s["baseline_price_brl"]), 2) if s.get("baseline_price_brl") is not None else (
                    round(float(s["baseline_price"]), 2) if s.get("baseline_price") is not None else None
                ),
                round(float(s.get("net_savings_brl") if s.get("net_savings_brl") is not None else (s.get("net_savings") or 0.0)), 2),
                round(float(s.get("savings_pct") or 0.0), 1),
                1 if s.get("is_cheaper_than_direct") else 0,
                1 if s.get("meets_savings_threshold") else 0,
                int(s.get("smart_score") or 50),
                adults,
                children,
                json.dumps(s, ensure_ascii=False),
                now_iso,
            ))

        if not rows_to_upsert:
            return 0

        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.executemany(
                """
                INSERT INTO smart_jump_strategies (
                    strategy_key, origin, destination, year_month, trip_type, jumps,
                    strategy_type, path_label, hubs_json, departure_date, return_date,
                    total_price, baseline_price, net_savings, savings_pct,
                    is_cheaper, meets_threshold, smart_score, adults, children,
                    payload_json, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(strategy_key) DO UPDATE SET
                    strategy_type = excluded.strategy_type,
                    path_label = excluded.path_label,
                    hubs_json = excluded.hubs_json,
                    departure_date = excluded.departure_date,
                    return_date = excluded.return_date,
                    total_price = excluded.total_price,
                    baseline_price = excluded.baseline_price,
                    net_savings = excluded.net_savings,
                    savings_pct = excluded.savings_pct,
                    is_cheaper = excluded.is_cheaper,
                    meets_threshold = excluded.meets_threshold,
                    smart_score = excluded.smart_score,
                    payload_json = excluded.payload_json,
                    updated_at = excluded.updated_at
                """,
                rows_to_upsert,
            )
            conn.commit()
        return len(rows_to_upsert)

    def get_smart_strategies(
        self,
        origin: str | None = None,
        destination: str | None = None,
        allowed_origins: list[str] | None = None,
        allowed_destinations: list[str] | None = None,
        max_jumps: int | None = None,
        year_month: str | None = None,
        only_cheaper: bool = False,
        adults: int | None = None,
        children: int | None = None,
        limit: int = 120,
    ) -> list[dict[str, Any]]:
        """Consulta estratégias inteligentes e jumps salvos no banco com filtros dinâmicos."""
        where: list[str] = ["total_price > 0"]
        params: list[Any] = []

        if origin and origin.upper() != "ALL":
            where.append("origin = ?")
            params.append(origin.upper())
        elif allowed_origins:
            origs = list(dict.fromkeys(o.strip().upper() for o in allowed_origins if o and o.strip()))
            if origs:
                ph = ", ".join(["?"] * len(origs))
                where.append(f"origin IN ({ph})")
                params.extend(origs)

        if destination and destination.upper() != "ALL":
            where.append("destination = ?")
            params.append(destination.upper())
        elif allowed_destinations:
            dests = list(dict.fromkeys(d.strip().upper() for d in allowed_destinations if d and d.strip()))
            if dests:
                ph = ", ".join(["?"] * len(dests))
                where.append(f"destination IN ({ph})")
                params.extend(dests)

        if max_jumps is not None and max_jumps >= 1:
            where.append("jumps <= ?")
            params.append(int(max_jumps))

        if year_month and year_month.upper() != "ALL":
            where.append("year_month = ?")
            params.append(year_month.strip())

        if only_cheaper:
            where.append("is_cheaper = 1")

        # Ignora meses que já ficaram no passado
        today_ym = datetime.now().strftime("%Y-%m")
        where.append("year_month >= ?")
        params.append(today_ym)

        with self._get_connection() as conn:
            cursor = conn.cursor()
            rows = []
            if adults is not None and adults > 0:
                exact_w = [*where, "adults = ?"]
                exact_p = [*params, int(adults)]
                if children is not None:
                    exact_w.append("children = ?")
                    exact_p.append(int(children))
                cursor.execute(
                    f"""
                    SELECT payload_json, updated_at FROM smart_jump_strategies
                    WHERE {' AND '.join(exact_w)}
                    ORDER BY is_cheaper DESC, net_savings DESC, total_price ASC, jumps ASC
                    LIMIT ?
                    """,
                    [*exact_p, limit],
                )
                rows = cursor.fetchall()

            if not rows:
                cursor.execute(
                    f"""
                    SELECT payload_json, updated_at FROM smart_jump_strategies
                    WHERE {' AND '.join(where)}
                    ORDER BY is_cheaper DESC, net_savings DESC, total_price ASC, jumps ASC
                    LIMIT ?
                    """,
                    [*params, limit],
                )
                rows = cursor.fetchall()

        results: list[dict[str, Any]] = []
        for r in rows:
            try:
                item = json.loads(r["payload_json"])
                item["updated_at"] = r["updated_at"]
                results.append(item)
            except Exception:
                continue
        return results
