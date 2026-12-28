"""The local HTTP API, bound to 127.0.0.1 only, for the app opened on this machine.

    GET  /status   the sync card's figures and the steps of the run in hand
    POST /sync     run the steps; the body may carry the app's session as {"token": ...}
    GET  /months   months that have transactions in PostgreSQL, and which of them the sheet no longer holds
    GET  /view/home?month=          a month's Home figures from PostgreSQL
    GET  /view/transactions?month=  a month's transactions from PostgreSQL (kind, q, subcategory_key, beneficiary, group narrow it)

Only the local app's origin is answered, and only when the request was addressed to this machine by
name (a page elsewhere cannot reach it by pointing its own hostname here). It asks for no PIN and never
serves a secret.
"""

from __future__ import annotations

import json
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from py_logging import get_logger

from api.service import SyncService, fail

logger = get_logger(__name__)

_MAX_BODY_BYTES = 4096
_LOCAL_NAMES = ("127.0.0.1", "localhost")


def allowed(origin: str | None, host: str | None, origins: tuple[str, ...], port: int) -> bool:
    """True when the request comes from the local app and was sent to this machine."""
    return origin in origins and host in {f"{name}:{port}" for name in _LOCAL_NAMES}


def route(service: SyncService, method: str, path: str, body: bytes) -> tuple[int, dict[str, Any]]:
    """The status code and body for a request that passed the origin check."""
    path, _, query = path.partition("?")
    params = {key: values[-1] for key, values in urllib.parse.parse_qs(query, keep_blank_values=True).items()}
    if method == "GET" and path == "/status":
        return 200, service.status()
    if method == "GET" and path == "/months":
        return 200, service.months()
    if method == "GET" and path == "/view/home":
        return 200, service.view_home(params.get("month", ""))
    if method == "GET" and path == "/view/transactions":
        return 200, service.view_transactions(params)
    if method == "POST" and path == "/sync":
        try:
            fields = json.loads(body.decode("utf-8")) if body.strip() else {}
        except ValueError:
            return 200, fail("invalid_json", "The request could not be read. Try again.")
        token = fields.get("token") if isinstance(fields, dict) else None
        return 200, service.sync(token if isinstance(token, str) else "")
    return 404, fail("unknown_action", "The local job does not know that address.")


def make_server(service: SyncService, origins: tuple[str, ...], host: str, port: int) -> ThreadingHTTPServer:
    """A server ready for serve_forever(). `port` 0 picks a free one (tests)."""

    class Handler(BaseHTTPRequestHandler):
        def _answer(self, status: int, payload: dict[str, Any] | None, origin: str | None = None) -> None:
            data = b"" if payload is None else json.dumps(payload).encode("utf-8")
            self.send_response(status)
            if origin is not None:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
                self.send_header("Access-Control-Allow-Headers", "Content-Type")
                self.send_header("Vary", "Origin")
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def _handle(self, method: str) -> None:
            origin = self.headers.get("Origin")
            if not allowed(origin, self.headers.get("Host"), origins, self.server.server_address[1]):
                logger.warning(f"_handle: refused=origin method={method}")
                self._answer(403, fail("origin_refused", "The local job answers only the app opened on this machine."))
                return
            if method == "OPTIONS":
                self._answer(204, None, origin)
                return
            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                length = -1
            if length < 0 or length > _MAX_BODY_BYTES:
                self._answer(413, fail("invalid_request", "The request could not be read. Try again."), origin)
                return
            try:
                status, payload = route(service, method, self.path, self.rfile.read(length) if length > 0 else b"")
            except Exception as error:
                logger.error(f"_handle: error={type(error).__name__} method={method}")
                status, payload = 200, fail("request_failed", "Something went wrong in the local job. Its log has the reason.")
            self._answer(status, payload, origin)

        def do_GET(self) -> None:  # noqa: N802 (the name http.server calls)
            self._handle("GET")

        def do_POST(self) -> None:  # noqa: N802
            self._handle("POST")

        def do_OPTIONS(self) -> None:  # noqa: N802
            self._handle("OPTIONS")

        def _refuse_method(self) -> None:
            # Any other method is answered in the API's own shape, not with http.server's HTML page.
            origin = self.headers.get("Origin")
            known = allowed(origin, self.headers.get("Host"), origins, self.server.server_address[1])
            logger.warning(f"_refuse_method: refused=method method={self.command}")
            self._answer(405, fail("method_not_allowed", "The local job answers GET and POST only."), origin if known else None)

        do_PUT = do_DELETE = do_PATCH = do_HEAD = do_TRACE = do_CONNECT = _refuse_method  # noqa: N815

        def log_message(self, format: str, *args: Any) -> None:
            # Requests are logged above, without their address line: a session may be in a body, never in a log.
            return

    return ThreadingHTTPServer((host, port), Handler)
