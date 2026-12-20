"""Step Functions Task: Run a single solver strategy and write candidate to S3."""
from __future__ import annotations

import time
from typing import Any

from functions._http import bucket_name
from shared.ddb import get_json, put_json
from shared.solver import evaluate_full, solve


def handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    bkt = bucket_name()
    snapshot = get_json(bkt, event["inputKey"])

    run_id = event["runId"]
    mode = event.get("mode", "initial")
    worker_id = event["workerId"]
    worker_index = int(event["workerIndex"])
    strategy = event["strategy"]
    seed = int(event.get("seed", 42))
    time_budget_s = float(event.get("timeBudgetS", 1.5))

    prev_assignment = snapshot.get("previousAssignment") or {}
    t0 = time.perf_counter()
    res = solve(
        snapshot["venue"],
        snapshot["guests"],
        strategy=strategy,
        seed=seed,
        mode=mode,
        prev_assignment=prev_assignment,
        time_budget_s=time_budget_s,
    )
    runtime_ms = int(round((time.perf_counter() - t0) * 1000))

    assignment = res.get("assignment") or {}
    ev = evaluate_full(
        snapshot["venue"],
        snapshot["guests"],
        assignment,
        mode=mode,
        prev_assignment=prev_assignment,
    )

    candidate_key = f"runs/{run_id}/worker-{worker_index}.json"
    candidate_payload = {
        "workerId": worker_id,
        "workerIndex": worker_index,
        "strategy": strategy,
        "seed": seed,
        "status": res.get("status", "COMPLETED"),
        "assignment": assignment,
        "evaluation": ev,
        "warmthPct": res.get("warmth_pct", 0.0),
        "movedCount": res.get("moved_count", 0),
        "tableSummary": res.get("table_summary", {}),
        "runtimeMs": runtime_ms,
    }
    put_json(bkt, candidate_key, candidate_payload)

    return {
        "workerId": worker_id,
        "workerIndex": worker_index,
        "strategy": strategy,
        "status": "COMPLETED" if assignment else "FAILED",
        "hardViolations": int(ev["hard_violations"]),
        "totalPenalty": int(ev["total"]),
        "warmthPct": float(res.get("warmth_pct", 0.0)),
        "movedCount": int(res.get("moved_count", 0)),
        "runtimeMs": runtime_ms,
        "candidateKey": candidate_key,
    }
