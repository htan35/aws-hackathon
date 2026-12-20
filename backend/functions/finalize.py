"""Step Functions Task: Pick best worker, compute diff, commit version, release lock."""
from __future__ import annotations

from copy import deepcopy
from typing import Any

from functions._http import (
    ClientError,
    bucket_name,
    evaluate_rival_edges,
    is_conditional_check_failed,
    now_iso,
    table_name,
)
from shared.ddb import get_json, put_item, put_json, update_item
from shared.solver import compute_diff


def _pick_best_worker(worker_results: list[dict[str, Any]]) -> dict[str, Any] | None:
    survivors = [
        w for w in (worker_results or [])
        if w.get("status") == "COMPLETED" and w.get("candidateKey")
    ]
    if not survivors:
        return None
    return min(
        survivors,
        key=lambda w: (
            0 if int(w.get("hardViolations", 1)) == 0 else 1,
            int(w.get("hardViolations", 10**9)),
            int(w.get("totalPenalty", 10**9)),
            int(w.get("runtimeMs", 10**9)),
        ),
    )


def _release_lock(tbl: str, plan_id: str, run_id: str, ts: str) -> None:
    try:
        update_item(
            tbl,
            key={"PK": f"PLAN#{plan_id}", "SK": "META"},
            update_expression="SET isSolving = :false, lockExpiresAt = :zero, updatedAt = :now",
            expr_attr_values={":false": False, ":zero": 0, ":now": ts, ":runId": run_id},
            condition_expression="activeRunId = :runId",
        )
    except ClientError as exc:
        if exc.response.get("Error", {}).get("Code") != "ConditionalCheckFailedException":
            raise


def handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    plan_id = event["planId"]
    run_id = event["runId"]
    input_key = event["inputKey"]
    next_version = int(event["nextVersion"])
    trigger_label = event.get("triggerLabel", "Solve")
    worker_results = event.get("workerResults") or []

    tbl = table_name()
    bkt = bucket_name()
    ts = now_iso()

    winner = _pick_best_worker(worker_results)
    if not winner:
        _release_lock(tbl, plan_id, run_id, ts)
        update_item(
            tbl,
            key={"PK": f"RUN#{run_id}", "SK": "STATUS"},
            update_expression="SET #st = :failed, errorMessage = :err, workerResults = :wr, updatedAt = :now",
            expr_attr_names={"#st": "status"},
            expr_attr_values={
                ":failed": "FAILED",
                ":err": "All solver workers failed",
                ":wr": worker_results,
                ":now": ts,
            },
        )
        return {"status": "FAILED", "planId": plan_id, "runId": run_id}

    input_snap = get_json(bkt, input_key)
    winner_data = get_json(bkt, winner["candidateKey"])

    prev_assignment = dict(input_snap.get("previousAssignment") or {})
    new_assignment = dict(winner_data["assignment"])
    guests = input_snap["guests"]
    venue = input_snap["venue"]

    diff = compute_diff(prev_assignment, new_assignment, guests, venue)
    diff["rivalEdges"] = evaluate_rival_edges(venue, guests, new_assignment)
    diff["winningWorkerId"] = winner["workerId"]
    diff["evaluation"] = winner_data.get("evaluation")

    next_snapshot = deepcopy(input_snap)
    next_snapshot["version"] = next_version
    next_snapshot["previousAssignment"] = new_assignment

    state_key = f"plans/{plan_id}/state-v{next_version}.json"
    diff_key = f"plans/{plan_id}/diff-v{next_version}.json"
    put_json(bkt, state_key, next_snapshot)
    put_json(bkt, diff_key, diff)

    put_item(
        tbl,
        {
            "PK": f"PLAN#{plan_id}",
            "SK": f"VERSION#{next_version:04d}",
            "planId": plan_id,
            "version": next_version,
            "stateKey": state_key,
            "diffKey": diff_key,
            "triggerLabel": trigger_label,
            "runId": run_id,
            "winningWorkerId": winner["workerId"],
            "createdAt": ts,
        },
    )

    try:
        update_item(
            tbl,
            key={"PK": f"PLAN#{plan_id}", "SK": "META"},
            update_expression=(
                "SET activeVersion = :next, isSolving = :false, lockExpiresAt = :zero, "
                "heatersState = :heaters, updatedAt = :now"
            ),
            expr_attr_values={
                ":next": next_version,
                ":false": False,
                ":zero": 0,
                ":heaters": venue.get("heaters", {}),
                ":now": ts,
                ":runId": run_id,
            },
            condition_expression="activeRunId = :runId",
        )
    except ClientError as exc:
        if exc.response.get("Error", {}).get("Code") != "ConditionalCheckFailedException":
            raise

    update_item(
        tbl,
        key={"PK": f"RUN#{run_id}", "SK": "STATUS"},
        update_expression=(
            "SET #st = :completed, #ver = :next, stateKey = :sk, diffKey = :dk, "
            "winningWorkerId = :wid, workerResults = :wr, updatedAt = :now"
        ),
        expr_attr_names={"#st": "status", "#ver": "version"},
        expr_attr_values={
            ":completed": "COMPLETED",
            ":next": next_version,
            ":sk": state_key,
            ":dk": diff_key,
            ":wid": winner["workerId"],
            ":wr": worker_results,
            ":now": ts,
        },
    )

    return {
        "status": "COMPLETED",
        "planId": plan_id,
        "runId": run_id,
        "version": next_version,
        "winningWorkerId": winner["workerId"],
    }
