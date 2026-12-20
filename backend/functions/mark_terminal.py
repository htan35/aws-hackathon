"""Step Functions Task: Mark run INFEASIBLE or FAILED and release optimistic lock."""
from __future__ import annotations

from typing import Any

from functions._http import ClientError, is_conditional_check_failed, now_iso, table_name
from shared.ddb import update_item


def handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    plan_id = event["planId"]
    run_id = event["runId"]
    terminal_status = event.get("terminalStatus", "FAILED")
    reason = event.get("reason", "Unknown error")
    deficits = event.get("deficits")
    cause = event.get("cause")

    tbl = table_name()
    ts = now_iso()

    set_parts = ["#st = :status", "errorMessage = :reason", "updatedAt = :now"]
    expr_vals: dict[str, Any] = {
        ":status": terminal_status,
        ":reason": str(reason),
        ":now": ts,
    }
    if deficits is not None:
        set_parts.append("deficits = :deficits")
        expr_vals[":deficits"] = deficits
    if cause is not None:
        set_parts.append("errorCause = :cause")
        expr_vals[":cause"] = str(cause)

    update_item(
        tbl,
        key={"PK": f"RUN#{run_id}", "SK": "STATUS"},
        update_expression="SET " + ", ".join(set_parts),
        expr_attr_names={"#st": "status"},
        expr_attr_values=expr_vals,
    )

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

    return {
        "status": terminal_status,
        "planId": plan_id,
        "runId": run_id,
    }
