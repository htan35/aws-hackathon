"""GET /plans/{planId} - Load active or specific version snapshot and diff."""
from __future__ import annotations

from typing import Any

from functions._http import (
    apply_pinned_to_venue,
    bucket_name,
    error_response,
    json_response,
    path_param,
    query_param,
    table_name,
)
from shared.ddb import get_item, get_json


def handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    try:
        plan_id = path_param(event, "planId")
    except ValueError as exc:
        return error_response(400, str(exc))

    tbl = table_name()
    meta = get_item(tbl, {"PK": f"PLAN#{plan_id}", "SK": "META"})
    if not meta:
        return error_response(404, f"Plan {plan_id} not found")

    version_str = query_param(event, "version")
    try:
        version = int(version_str) if version_str is not None else int(meta["activeVersion"])
    except ValueError:
        return error_response(400, "version query parameter must be an integer")

    ver_item = get_item(tbl, {"PK": f"PLAN#{plan_id}", "SK": f"VERSION#{version:04d}"})
    if not ver_item:
        return error_response(404, f"Version {version} not found for plan {plan_id}")

    bkt = bucket_name()
    snapshot = get_json(bkt, ver_item["stateKey"])
    if version == int(meta["activeVersion"]):
        pinned_ids = meta.get("pinnedTableIds", [])
        snapshot["pinnedTableIds"] = list(pinned_ids)
        apply_pinned_to_venue(snapshot.get("venue", {}), pinned_ids)

    diff = get_json(bkt, ver_item["diffKey"]) if ver_item.get("diffKey") else None

    return json_response(
        200,
        {
            "meta": meta,
            "version": version,
            "snapshot": snapshot,
            "diff": diff,
        },
    )
