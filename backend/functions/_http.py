"""Shared HTTP, environment, and domain helpers for Lambda handlers."""
from __future__ import annotations

import base64
import json
import os
from decimal import Decimal
from typing import Any

from shared.ddb import now_epoch, now_iso

try:
    from botocore.exceptions import ClientError  # type: ignore
except Exception:  # pragma: no cover - local test env without botocore
    class ClientError(Exception):
        def __init__(self, error_response: dict | None = None, operation_name: str = ""):
            super().__init__(operation_name)
            self.response = error_response or {}


def is_conditional_check_failed(exc: Exception) -> bool:
    if isinstance(exc, ClientError):
        return getattr(exc, "response", {}).get("Error", {}).get("Code") == "ConditionalCheckFailedException"
    return getattr(exc, "response", {}).get("Error", {}).get("Code") == "ConditionalCheckFailedException"

CORS_HEADERS = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
}


def _json_default(obj: Any) -> Any:
    if isinstance(obj, Decimal):
        return int(obj) if obj == obj.to_integral_value() else float(obj)
    raise TypeError(f"Object of type {type(obj).__name__} is not JSON serializable")


def json_response(status_code: int, body: Any) -> dict[str, Any]:
    return {
        "statusCode": status_code,
        "headers": dict(CORS_HEADERS),
        "body": json.dumps(body, ensure_ascii=False, default=_json_default),
    }


def error_response(status_code: int, message: str, **extra: Any) -> dict[str, Any]:
    payload: dict[str, Any] = {"error": message}
    payload.update(extra)
    return json_response(status_code, payload)


def parse_body(event: dict[str, Any]) -> dict[str, Any]:
    raw = event.get("body")
    if not raw:
        return {}
    if event.get("isBase64Encoded"):
        raw = base64.b64decode(raw).decode("utf-8")
    if isinstance(raw, dict):
        return raw
    parsed = json.loads(raw)
    if not isinstance(parsed, dict):
        raise ValueError("Request body must be a JSON object")
    return parsed


def table_name() -> str:
    return os.environ["TABLE_NAME"]


def bucket_name() -> str:
    return os.environ["BUCKET_NAME"]


def path_param(event: dict[str, Any], name: str) -> str:
    params = event.get("pathParameters") or {}
    val = params.get(name)
    if not val:
        raise ValueError(f"Missing path parameter: {name}")
    return str(val)


def query_param(event: dict[str, Any], name: str) -> str | None:
    params = event.get("queryStringParameters") or {}
    val = params.get(name)
    return str(val) if val is not None else None


def apply_pinned_to_venue(venue: dict[str, Any], pinned_table_ids: list[str] | set[str]) -> None:
    pinned_set = set(pinned_table_ids or [])
    for table in venue.get("tables", []):
        table["is_pinned"] = table["id"] in pinned_set


def evaluate_rival_edges(
    venue: dict[str, Any],
    guests: list[dict[str, Any]],
    assignment: dict[str, str],
) -> list[dict[str, str]]:
    """Return deduplicated rival conflict edges for same-table or adjacent-table pairs."""
    tables_by_id = {t["id"]: t for t in venue.get("tables", [])}
    neighbors_by_id = {t["id"]: set(t.get("neighbors", [])) for t in venue.get("tables", [])}
    seen_pairs: set[tuple[str, str]] = set()
    edges: list[dict[str, str]] = []

    for g in guests:
        gid = g["id"]
        tid_a = assignment.get(gid)
        if not tid_a or tid_a not in tables_by_id:
            continue
        for cid in g.get("conflict_ids", []):
            tid_b = assignment.get(cid)
            if not tid_b or tid_b not in tables_by_id:
                continue
            pair = (gid, cid) if gid < cid else (cid, gid)
            if pair in seen_pairs:
                continue
            if tid_a == tid_b:
                seen_pairs.add(pair)
                edges.append({
                    "guestA": pair[0],
                    "guestB": pair[1],
                    "tableA": tid_a,
                    "tableB": tid_b,
                    "kind": "same_table",
                })
            elif tid_b in neighbors_by_id.get(tid_a, ()):
                seen_pairs.add(pair)
                edges.append({
                    "guestA": pair[0],
                    "guestB": pair[1],
                    "tableA": tid_a,
                    "tableB": tid_b,
                    "kind": "adjacent_table",
                })
    return edges


def format_trigger_label(mode: str, mutation: dict[str, Any] | None) -> str:
    mtype = (mutation or {}).get("type")
    if mtype == "rsvp_verma":
        return "+8 Verma Family RSVP"
    if mtype == "heater_failure":
        heater_id = ((mutation or {}).get("payload") or {}).get("heater_id", "heater_A")
        return f"Heater Failure ({heater_id})"
    if mtype == "uncle_feud":
        return "Uncle Feud Conflict"
    if mode == "initial":
        return "Initial Solve"
    return "Incremental Re-Solve"


__all__ = [
    "CORS_HEADERS",
    "apply_pinned_to_venue",
    "bucket_name",
    "error_response",
    "evaluate_rival_edges",
    "format_trigger_label",
    "json_response",
    "now_epoch",
    "now_iso",
    "parse_body",
    "path_param",
    "query_param",
    "table_name",
]
