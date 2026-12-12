"""
Adaptador leve compatível com sqlite3 para Turso / LibSQL via Hrana HTTP Pipeline API (/v2/pipeline).
Usa apenas `requests` (zero dependência binária/C++), permitindo rodar 100% grátis e com
persistência real em plataformas com disco efêmero como Hugging Face Spaces e Render Free.
"""
from collections.abc import Iterator, Mapping
import logging
import os
import threading
from typing import Any

import requests
from requests.adapters import HTTPAdapter

logger = logging.getLogger("FlyDealTursoDB")

# Pool HTTP compartilhado por (pipeline_url, token) para reutilizar conexões TLS Keep-Alive
_SESSION_LOCK = threading.Lock()
_SHARED_SESSIONS: dict[tuple[str, str], requests.Session] = {}


def _get_shared_session(pipeline_url: str, auth_token: str) -> requests.Session:
    key = (pipeline_url, auth_token)
    with _SESSION_LOCK:
        sess = _SHARED_SESSIONS.get(key)
        if sess is None:
            sess = requests.Session()
            adapter = HTTPAdapter(pool_connections=16, pool_maxsize=32, max_retries=1)
            sess.mount("https://", adapter)
            sess.mount("http://", adapter)
            sess.headers.update({
                "Authorization": f"Bearer {auth_token}",
                "Content-Type": "application/json",
            })
            _SHARED_SESSIONS[key] = sess
        return sess


class TursoRow(Mapping[str, Any]):
    """Imita `sqlite3.Row`: suporta acesso por nome (`row['price']`), índice (`row[0]`) e `dict(row)`."""

    __slots__ = ("_cols", "_vals", "_index")

    def __init__(self, cols: list[str], vals: list[Any]):
        self._cols = cols
        self._vals = vals
        self._index = {c: i for i, c in enumerate(cols)}

    def __getitem__(self, key: str | int) -> Any:
        if isinstance(key, int):
            return self._vals[key]
        return self._vals[self._index[key]]

    def __iter__(self) -> Iterator[str]:
        return iter(self._cols)

    def __len__(self) -> int:
        return len(self._cols)

    def keys(self):
        return self._cols

    def __repr__(self) -> str:
        return f"TursoRow({dict(zip(self._cols, self._vals))})"


def _encode_arg(value: Any) -> dict[str, Any]:
    if value is None:
        return {"type": "null"}
    if isinstance(value, bool):
        return {"type": "integer", "value": "1" if value else "0"}
    if isinstance(value, int):
        return {"type": "integer", "value": str(value)}
    if isinstance(value, float):
        return {"type": "float", "value": value}
    return {"type": "text", "value": str(value)}


def _decode_cell(cell: dict[str, Any]) -> Any:
    ctype = cell.get("type")
    if ctype == "null":
        return None
    val = cell.get("value")
    if ctype == "integer":
        try:
            return int(val)
        except (TypeError, ValueError):
            return val
    if ctype == "float":
        try:
            return float(val)
        except (TypeError, ValueError):
            return val
    return val


def normalize_turso_http_url(raw_url: str) -> str:
    url = (raw_url or "").strip().rstrip("/")
    if url.startswith("libsql://"):
        url = "https://" + url[len("libsql://"):]
    elif url.startswith("wss://"):
        url = "https://" + url[len("wss://"):]
    elif url.startswith("ws://"):
        url = "http://" + url[len("ws://"):]
    if not url.endswith("/v2/pipeline"):
        url = f"{url}/v2/pipeline"
    return url


class TursoCursor:
    """Cursor compatível com `sqlite3.Cursor` sobre Hrana HTTP Pipeline."""

    def __init__(self, conn: "TursoConnection"):
        self._conn = conn
        self._rows: list[TursoRow] = []
        self._pos = 0
        self.rowcount = -1

    def execute(self, sql: str, params: Any = None) -> "TursoCursor":
        cleaned = (sql or "").strip()
        upper = cleaned.upper()
        # PRAGMAs de arquivo local (WAL/busy_timeout) não se aplicam ao endpoint HTTP remoto
        if upper.startswith("PRAGMA JOURNAL_MODE") or upper.startswith("PRAGMA BUSY_TIMEOUT"):
            self._rows = []
            self._pos = 0
            return self

        stmt: dict[str, Any] = {"sql": cleaned}
        if params:
            stmt["args"] = [_encode_arg(v) for v in params]

        result = self._conn._send_pipeline([{"type": "execute", "stmt": stmt}, {"type": "close"}])[0]
        cols = [str(c.get("name") or f"col_{i}") for i, c in enumerate(result.get("cols") or [])]
        raw_rows = result.get("rows") or []
        self._rows = [
            TursoRow(cols, [_decode_cell(cell) for cell in r])
            for r in raw_rows
        ]
        self._pos = 0
        self.rowcount = int(result.get("affected_row_count", len(self._rows)))
        return self

    def executemany(self, sql: str, seq_of_params: list[Any]) -> "TursoCursor":
        cleaned = (sql or "").strip()
        if not seq_of_params:
            return self
        # Envia em lotes de até 80 statements por request HTTP para altíssima performance
        chunk_size = 80
        total_affected = 0
        for start in range(0, len(seq_of_params), chunk_size):
            batch = seq_of_params[start : start + chunk_size]
            reqs: list[dict[str, Any]] = [
                {"type": "execute", "stmt": {"sql": cleaned, "args": [_encode_arg(v) for v in p]}}
                for p in batch
            ]
            reqs.append({"type": "close"})
            results = self._conn._send_pipeline(reqs)
            total_affected += sum(int(r.get("affected_row_count", 0)) for r in results)
        self._rows = []
        self._pos = 0
        self.rowcount = total_affected
        return self

    def fetchone(self) -> TursoRow | None:
        if self._pos < len(self._rows):
            row = self._rows[self._pos]
            self._pos += 1
            return row
        return None

    def fetchall(self) -> list[TursoRow]:
        if self._pos == 0:
            self._pos = len(self._rows)
            return list(self._rows)
        rem = self._rows[self._pos :]
        self._pos = len(self._rows)
        return rem


class TursoConnection:
    """Conexão compatível com `sqlite3.Connection` reutilizando pool TLS Keep-Alive compartilhado."""

    def __init__(self, database_url: str, auth_token: str, timeout: float = 20.0):
        self.pipeline_url = normalize_turso_http_url(database_url)
        self.auth_token = (auth_token or "").strip()
        self.timeout = timeout
        self._session = _get_shared_session(self.pipeline_url, self.auth_token)

    def _send_pipeline(self, reqs: list[dict[str, Any]]) -> list[dict[str, Any]]:
        resp = self._session.post(
            self.pipeline_url,
            json={"requests": reqs},
            timeout=self.timeout,
        )
        if resp.status_code >= 400:
            raise RuntimeError(f"Turso HTTP {resp.status_code}: {resp.text[:300]}")
        payload = resp.json()
        out: list[dict[str, Any]] = []
        for item in payload.get("results") or []:
            if item.get("type") == "error":
                msg = (item.get("error") or {}).get("message") or str(item)
                raise RuntimeError(f"Turso SQL error: {msg}")
            response = item.get("response") or {}
            if response.get("type") == "execute":
                out.append(response.get("result") or {})
        return out

    def cursor(self) -> TursoCursor:
        return TursoCursor(self)

    def execute(self, sql: str, params: Any = None) -> TursoCursor:
        cur = self.cursor()
        return cur.execute(sql, params)

    def commit(self) -> None:
        return None

    def close(self) -> None:
        # Mantém o pool compartilhado aberto para próximas queries
        return None

    def __enter__(self) -> "TursoConnection":
        return self

    def __exit__(self, exc_type, exc_val, exc_tb) -> None:
        self.close()


def is_turso_configured() -> bool:
    return bool(os.environ.get("TURSO_DATABASE_URL", "").strip() and os.environ.get("TURSO_AUTH_TOKEN", "").strip())
