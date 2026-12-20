"""POST /plans/{planId}/manual-move - Move a guest manually and evaluate live violations."""
from __future__ import annotations

from copy import deepcopy
from typing import Any

from functions._http import (
    ClientError,
    apply_pinned_to_venue,
    bucket_name,
    error_response,
    evaluate_rival_edges,
    is_conditional_check_failed,
    json_response,
    now_epoch,
    now_iso,
    parse_body,
    path_param,
    table_name,
)
from shared.ddb import get_item, get_json, put_item, put_json, update_item
from shared.solver import compute_diff, evaluate_full


def handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    try:
        plan_id = path_param(event, "planId")
        body = parse_body(event)
    except Exception as exc:
        return error_response(400, f"Invalid request: {exc}")

    guest_id = body.get("guestId")
    target_table_id = body.get("targetTableId")
    if not guest_id or not target_table_id or "expectedVersion" not in body:
        return error_response(400, "expectedVersion, guestId, and targetTableId are required")

    try:
        expected_version = int(body["expectedVersion"])
    except (TypeError, ValueError):
        return error_response(400, "expectedVersion must be an integer")

    tbl = table_name()
    bkt = bucket_name()
    meta = get_item(tbl, {"PK": f"PLAN#{plan_id}", "SK": "META"})
    if not meta:
        return error_response(404, f"Plan {plan_id} not found")

    if meta.get("isSolving") and int(meta.get("lockExpiresAt", 0)) >= now_epoch():
        return error_response(409, "Cannot perform manual move while a solve is running")

    if int(meta["activeVersion"]) != expected_version:
        return error_response(
            409,
            "Version mismatch",
            activeVersion=meta["activeVersion"],
            expectedVersion=expected_version,
        )

    ver_item = get_item(tbl, {"PK": f"PLAN#{plan_id}", "SK": f"VERSION#{expected_version:04d}"})
    if not ver_item:
        return error_response(404, f"Version {expected_version} not found")

    snapshot = get_json(bkt, ver_item["stateKey"])
    guests = snapshot.get("guests", [])
    venue = snapshot.get("venue", {})
    guest_ids = {g["id"] for g in guests}
    table_ids = {t["id"] for t in venue.get("tables", [])}

    if guest_id not in guest_ids:
        return error_response(400, f"Unknown guestId: {guest_id}")
    if target_table_id not in table_ids:
        return error_response(400, f"Unknown targetTableId: {target_table_id}")

    prev_assignment = dict(snapshot.get("previousAssignment") or {})
    source_table_id = prev_assignment.get(guest_id)
    pinned_ids = set(meta.get("pinnedTableIds", []))

    if source_table_id in pinned_ids or target_table_id in pinned_ids:
        return error_response(
            409,
            "Cannot move a guest out of or into a pinned table",
            pinnedTableIds=sorted(pinned_ids),
        )

    new_assignment = dict(prev_assignment)
    new_assignment[guest_id] = target_table_id

    apply_pinned_to_venue(venue, pinned_ids)
    violations = evaluate_full(venue, guests, new_assignment, mode="incremental", prev_assignment=prev_assignment)
    rival_edges = evaluate_rival_edges(venue, guests, new_assignment)
    diff = compute_diff(prev_assignment, new_assignment, guests, venue)

    next_version = expected_version + 1
    next_snapshot = deepcopy(snapshot)
    next_snapshot["version"] = next_version
    next_snapshot["previousAssignment"] = new_assignment
    next_snapshot["pinnedTableIds"] = sorted(pinned_ids)

    state_key = f"plans/{plan_id}/state-v{next_version}.json"
    diff_key = f"plans/{plan_id}/diff-v{next_version}.json"
    put_json(bkt, state_key, next_snapshot)
    put_json(bkt, diff_key, diff)

    ts = now_iso()
    try:
        update_item(
            tbl,
            key={"PK": f"PLAN#{plan_id}", "SK": "META"},
            update_expression="SET activeVersion = :next, updatedAt = :now",
            expr_attr_values={
                ":next": next_version,
                ":expected": expected_version,
                ":false": False,
                ":now": ts,
            },
            condition_expression="activeVersion = :expected AND isSolving = :false",
        )
    except ClientError as exc:
        if exc.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
            return error_response(409, "Concurrent update conflict")
        raise

    put_item(
        tbl,
        {
            "PK": f"PLAN#{plan_id}",
            "SK": f"VERSION#{next_version:04d}",
            "planId": plan_id,
            "version": next_version,
            "stateKey": state_key,
            "diffKey": diff_key,
            "triggerLabel": f"Manual Move ({guest_id} -> {target_table_id})",
            "createdAt": ts,
        },
    )

    return json_response(
        200,
        {
            "version": next_version,
            "snapshot": next_snapshot,
            "violations": violations,
            "rivalEdges": rival_edges,
            "diff": diff,
        },
    )
