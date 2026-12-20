"""POST /plans - Seed a new 400-guest Shaadi seating plan."""
from __future__ import annotations

import uuid
from typing import Any

from functions._http import bucket_name, error_response, json_response, now_iso, parse_body, table_name
from shared.ddb import put_item, put_json
from shared.generator import build_initial_snapshot


def handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    try:
        body = parse_body(event)
        seed = int(body.get("seed", 2026))
    except Exception as exc:
        return error_response(400, f"Invalid request body: {exc}")

    plan_id = f"plan-{uuid.uuid4().hex[:10]}"
    ts = now_iso()
    snapshot = build_initial_snapshot(seed=seed)

    state_key = f"plans/{plan_id}/state-v1.json"
    put_json(bucket_name(), state_key, snapshot)

    meta = {
        "PK": f"PLAN#{plan_id}",
        "SK": "META",
        "planId": plan_id,
        "activeVersion": 1,
        "isSolving": False,
        "lockExpiresAt": 0,
        "activeRunId": "",
        "pinnedTableIds": [],
        "heatersState": snapshot["venue"]["heaters"],
        "createdAt": ts,
        "updatedAt": ts,
    }
    put_item(table_name(), meta)

    version_item = {
        "PK": f"PLAN#{plan_id}",
        "SK": "VERSION#0001",
        "planId": plan_id,
        "version": 1,
        "stateKey": state_key,
        "diffKey": None,
        "triggerLabel": "Seeded 400-Guest Hall",
        "createdAt": ts,
    }
    put_item(table_name(), version_item)

    return json_response(
        201,
        {
            "planId": plan_id,
            "version": 1,
            "meta": meta,
            "snapshot": snapshot,
        },
    )
