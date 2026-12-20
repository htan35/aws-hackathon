"""POST /plans/{planId}/pin - Toggle pinned status for a table on META."""
from __future__ import annotations

from typing import Any

from functions._http import error_response, json_response, now_iso, parse_body, path_param, table_name
from shared.ddb import get_item, update_item


def handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    try:
        plan_id = path_param(event, "planId")
        body = parse_body(event)
    except Exception as exc:
        return error_response(400, f"Invalid request: {exc}")

    table_id = body.get("tableId")
    if not table_id or "pinned" not in body:
        return error_response(400, "tableId and pinned are required")

    pinned = bool(body["pinned"])
    tbl = table_name()
    meta = get_item(tbl, {"PK": f"PLAN#{plan_id}", "SK": "META"})
    if not meta:
        return error_response(404, f"Plan {plan_id} not found")

    current = list(meta.get("pinnedTableIds", []))
    if pinned and table_id not in current:
        current.append(table_id)
    elif not pinned and table_id in current:
        current = [tid for tid in current if tid != table_id]

    updated = update_item(
        tbl,
        key={"PK": f"PLAN#{plan_id}", "SK": "META"},
        update_expression="SET pinnedTableIds = :pins, updatedAt = :now",
        expr_attr_values={":pins": current, ":now": now_iso()},
    )

    return json_response(
        200,
        {
            "planId": plan_id,
            "pinnedTableIds": updated.get("pinnedTableIds", current),
        },
    )
