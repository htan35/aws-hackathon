"""POST /plans/{planId}/solve - Acquire optimistic lock and start Step Functions workflow."""
from __future__ import annotations

import json
import os
import uuid
from typing import Any

from functions._http import (
    ClientError,
    apply_pinned_to_venue,
    bucket_name,
    error_response,
    format_trigger_label,
    is_conditional_check_failed,
    json_response,
    now_epoch,
    now_iso,
    parse_body,
    path_param,
    table_name,
)
from shared.ddb import get_item, get_json, put_item, put_json, update_item
from shared.generator import apply_mutation


def _sfn_client():
    import boto3  # type: ignore

    return boto3.client("stepfunctions")


def _release_lock_on_error(tbl: str, plan_id: str, run_id: str, reason: str) -> None:
    ts = now_iso()
    try:
        update_item(
            tbl,
            key={"PK": f"PLAN#{plan_id}", "SK": "META"},
            update_expression="SET isSolving = :false, lockExpiresAt = :zero, updatedAt = :now",
            expr_attr_values={":false": False, ":zero": 0, ":now": ts, ":runId": run_id},
            condition_expression="activeRunId = :runId",
        )
    except Exception:
        pass
    try:
        update_item(
            tbl,
            key={"PK": f"RUN#{run_id}", "SK": "STATUS"},
            update_expression="SET #st = :failed, errorMessage = :err, updatedAt = :now",
            expr_attr_names={"#st": "status"},
            expr_attr_values={":failed": "FAILED", ":err": reason, ":now": ts},
        )
    except Exception:
        pass


def handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    try:
        plan_id = path_param(event, "planId")
        body = parse_body(event)
    except Exception as exc:
        return error_response(400, f"Invalid request: {exc}")

    mode = body.get("mode", "initial")
    if mode not in ("initial", "incremental"):
        return error_response(400, "mode must be 'initial' or 'incremental'")

    if "expectedVersion" not in body:
        return error_response(400, "expectedVersion is required")
    try:
        expected_version = int(body["expectedVersion"])
    except (TypeError, ValueError):
        return error_response(400, "expectedVersion must be an integer")

    mutation = body.get("mutation")
    run_id = f"run-{uuid.uuid4().hex[:12]}"
    next_version = expected_version + 1
    trigger_label = format_trigger_label(mode, mutation)
    tbl = table_name()
    bkt = bucket_name()
    now_ep = now_epoch()
    lock_expires_at = now_ep + 60
    ts = now_iso()

    try:
        meta = update_item(
            tbl,
            key={"PK": f"PLAN#{plan_id}", "SK": "META"},
            update_expression=(
                "SET isSolving = :true, activeRunId = :runId, "
                "lockExpiresAt = :lockExp, updatedAt = :nowIso"
            ),
            expr_attr_values={
                ":expected": expected_version,
                ":false": False,
                ":true": True,
                ":now": now_ep,
                ":runId": run_id,
                ":lockExp": lock_expires_at,
                ":nowIso": ts,
            },
            condition_expression=(
                "activeVersion = :expected AND "
                "(isSolving = :false OR attribute_not_exists(lockExpiresAt) OR lockExpiresAt < :now)"
            ),
        )
    except ClientError as exc:
        if exc.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
            return error_response(
                409,
                "Version mismatch or solve already in progress",
                expectedVersion=expected_version,
            )
        raise

    try:
        ver_item = get_item(tbl, {"PK": f"PLAN#{plan_id}", "SK": f"VERSION#{expected_version:04d}"})
        if not ver_item:
            raise RuntimeError(f"Missing VERSION#{expected_version:04d} for plan {plan_id}")

        snapshot = get_json(bkt, ver_item["stateKey"])
        if mutation:
            snapshot = apply_mutation(snapshot, mutation)

        pinned_ids = list(meta.get("pinnedTableIds", []))
        snapshot["pinnedTableIds"] = pinned_ids
        apply_pinned_to_venue(snapshot.get("venue", {}), pinned_ids)

        input_key = f"plans/{plan_id}/state-input-r{run_id}.json"
        put_json(bkt, input_key, snapshot)

        run_item = {
            "PK": f"RUN#{run_id}",
            "SK": "STATUS",
            "runId": run_id,
            "planId": plan_id,
            "status": "RUNNING",
            "mode": mode,
            "expectedVersion": expected_version,
            "nextVersion": next_version,
            "triggerLabel": trigger_label,
            "inputKey": input_key,
            "createdAt": ts,
            "updatedAt": ts,
        }
        put_item(tbl, run_item)

        sfn_input = {
            "planId": plan_id,
            "runId": run_id,
            "mode": mode,
            "inputKey": input_key,
            "expectedVersion": expected_version,
            "nextVersion": next_version,
            "triggerLabel": trigger_label,
        }
        sfn_resp = _sfn_client().start_execution(
            stateMachineArn=os.environ["STATE_MACHINE_ARN"],
            name=run_id,
            input=json.dumps(sfn_input),
        )
        execution_arn = sfn_resp["executionArn"]
    except Exception as exc:
        _release_lock_on_error(tbl, plan_id, run_id, str(exc))
        return error_response(500, f"Failed to start solve: {exc}")

    return json_response(
        202,
        {
            "runId": run_id,
            "executionArn": execution_arn,
            "nextVersion": next_version,
            "triggerLabel": trigger_label,
        },
    )
