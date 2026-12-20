"""GET /plans/{planId}/versions - List plan versions ascending for Timeline Scrubber."""
from __future__ import annotations

from typing import Any

from functions._http import error_response, json_response, path_param, table_name
from shared.ddb import query_items


def handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    try:
        plan_id = path_param(event, "planId")
    except ValueError as exc:
        return error_response(400, str(exc))

    items = query_items(
        table_name(),
        key_condition_expression="PK = :pk AND begins_with(SK, :prefix)",
        expr_attr_values={":pk": f"PLAN#{plan_id}", ":prefix": "VERSION#"},
        scan_forward=True,
    )
    return json_response(200, {"planId": plan_id, "versions": items})
