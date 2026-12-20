"""GET /runs/{runId} - Poll Step Functions run status and hydrate diff when completed."""
from __future__ import annotations

from typing import Any

from functions._http import bucket_name, error_response, json_response, path_param, table_name
from shared.ddb import get_item, get_json


def handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    try:
        run_id = path_param(event, "runId")
    except ValueError as exc:
        return error_response(400, str(exc))

    item = get_item(table_name(), {"PK": f"RUN#{run_id}", "SK": "STATUS"})
    if not item:
        return error_response(404, f"Run {run_id} not found")

    if item.get("status") == "COMPLETED" and item.get("diffKey"):
        item["diff"] = get_json(bucket_name(), item["diffKey"])

    return json_response(200, item)
