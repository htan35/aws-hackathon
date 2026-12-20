"""Step Functions Task: Pre-flight constraint feasibility validation."""
from __future__ import annotations

from typing import Any

from functions._http import bucket_name
from shared.ddb import get_json
from shared.solver import validate_feasibility


def handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    snapshot = get_json(bucket_name(), event["inputKey"])
    res = validate_feasibility(snapshot["venue"], snapshot["guests"])
    stats = res.get("stats", {})
    errors = res.get("errors", [])

    deficits: dict[str, int] = {}
    if not res["ok"]:
        seat_def = int(stats.get("total_guests", 0)) - int(stats.get("total_seats", 0))
        space_def = int(stats.get("required_units", 0)) - int(stats.get("total_space", 0))
        wc_def = int(stats.get("required_wheelchairs", 0)) - int(stats.get("available_wheelchair_slots", 0))
        if seat_def > 0:
            deficits["seatDeficit"] = seat_def
        if space_def > 0:
            deficits["spaceDeficit"] = space_def
        if wc_def > 0:
            deficits["wheelchairDeficit"] = wc_def

    return {
        "feasible": bool(res["ok"]),
        "reason": "; ".join(errors) if errors else "OK",
        "deficits": deficits,
    }
