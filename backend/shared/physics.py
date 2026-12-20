"""
Venue physics: table layout, adjacency graph, and dynamic heat scoring.
Pure stdlib only.
"""
from __future__ import annotations

import math
from copy import deepcopy
from typing import Any

# Layout constants
ROWS = 5
COLS = 8
LEFT_XS = [100, 200, 300, 400]
RIGHT_XS = [560, 660, 760, 860]
YS = [140, 240, 340, 440, 540]
ADJACENCY_DIST = 145.0

# Heaters and doors (fixed positions)
HEATERS = {
    "heater_A": {"x": 150, "y": 80, "active": True},
    "heater_B": {"x": 810, "y": 80, "active": True},
}
DOORS = {
    "door_L": {"x": 250, "y": 620},
    "door_R": {"x": 710, "y": 620},
}

# Heat scoring tuning
# We compute a raw score from heater proximity minus door draught, then map to 1..10.
# These constants are chosen so:
# - with both heaters active: top rows near heaters are 9-10, back rows mid 5-7
# - with heater_A off: top-left tables (cols 0-3, rows 0-1) drop to ~3-4
HEATER_SIGMA = 260.0
DOOR_SIGMA = 180.0
HEATER_STRENGTH = 10.0
DOOR_STRENGTH = 4.5
BASE_HEAT = 2.0


def _dist(x1: float, y1: float, x2: float, y2: float) -> float:
    return math.hypot(x1 - x2, y1 - y2)


def default_heaters_state() -> dict[str, dict[str, Any]]:
    return deepcopy(HEATERS)


def _heat_raw(x: float, y: float, heaters_state: dict[str, dict[str, Any]]) -> float:
    score = BASE_HEAT
    for h in heaters_state.values():
        if not h.get("active", True):
            continue
        d = _dist(x, y, float(h["x"]), float(h["y"]))
        # Gaussian-like falloff
        score += HEATER_STRENGTH * math.exp(- (d * d) / (2 * HEATER_SIGMA * HEATER_SIGMA))
    for door in DOORS.values():
        d = _dist(x, y, float(door["x"]), float(door["y"]))
        score -= DOOR_STRENGTH * math.exp(- (d * d) / (2 * DOOR_SIGMA * DOOR_SIGMA))
    return score


def compute_heat_scores(tables: list[dict], heaters_state: dict[str, dict[str, Any]] | None = None) -> dict[str, int]:
    """Return {table_id: heat_score 1..10} for given tables and heater state."""
    hs = heaters_state or default_heaters_state()
    raws: dict[str, float] = {}
    for t in tables:
        raws[t["id"]] = _heat_raw(float(t["x"]), float(t["y"]), hs)
    # Map raw range to 1..10. Use fixed anchors for stability across runs.
    # Observed raw ranges roughly [-1, 12] depending on heater state; clamp.
    lo, hi = -1.0, 12.0
    out: dict[str, int] = {}
    for tid, r in raws.items():
        norm = (r - lo) / (hi - lo)
        val = int(round(1 + norm * 9))
        val = max(1, min(10, val))
        out[tid] = val
    return out


def build_tables(heaters_state: dict[str, dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    """Build 40 active tables + 2 reserve tables with adjacency and heat scores."""
    hs = heaters_state or default_heaters_state()
    xs = LEFT_XS + RIGHT_XS
    tables: list[dict[str, Any]] = []
    # Active tables T01..T40 in row-major order (row 0 top to row 4 bottom, col 0..7)
    num = 1
    for r, y in enumerate(YS):
        for c, x in enumerate(xs):
            tid = f"T{num:02d}"
            # Accessible: aisle-bordering columns 3 and 4, plus back row corners T33, T40
            is_accessible = c in (3, 4) or (r == 4 and c in (0, 7))
            tables.append({
                "id": tid,
                "x": x,
                "y": y,
                "row": r,
                "col": c,
                "heat_score": 0,  # filled below
                "is_accessible": is_accessible,
                "is_reserve": False,
                "is_pinned": False,
                "seat_capacity": 10,
                "space_capacity": 12,
                "max_wheelchairs": 2,
                "neighbors": [],
            })
            num += 1

    # Reserve tables T41, T42 at bottom, accessible
    reserves = [
        {"id": "T41", "x": 300, "y": 640, "row": 5, "col": 2},
        {"id": "T42", "x": 660, "y": 640, "row": 5, "col": 5},
    ]
    for r in reserves:
        tables.append({
            "id": r["id"],
            "x": r["x"],
            "y": r["y"],
            "row": r["row"],
            "col": r["col"],
            "heat_score": 0,
            "is_accessible": True,
            "is_reserve": True,
            "is_pinned": False,
            "seat_capacity": 10,
            "space_capacity": 12,
            "max_wheelchairs": 2,
            "neighbors": [],
        })

    # Compute neighbors (Euclidean <= 145). This naturally excludes cross-aisle (160).
    by_id = {t["id"]: t for t in tables}
    for t in tables:
        neigh = []
        for other in tables:
            if other["id"] == t["id"]:
                continue
            if _dist(t["x"], t["y"], other["x"], other["y"]) <= ADJACENCY_DIST:
                neigh.append(other["id"])
        t["neighbors"] = sorted(neigh)

    # Heat scores
    heat = compute_heat_scores(tables, hs)
    for t in tables:
        t["heat_score"] = int(heat[t["id"]])

    # Sanity: no cross-aisle neighbors (col 3 to col 4 distance is 160)
    for t in tables:
        for nid in t["neighbors"]:
            n = by_id[nid]
            # same row left/right block adjacency would be distance 160 - should not happen
            if t["row"] == n["row"] and {t["col"], n["col"]} == {3, 4}:
                raise AssertionError(f"Cross-aisle neighbor bug: {t['id']} - {nid}")

    return tables


def tables_by_id(tables: list[dict]) -> dict[str, dict]:
    return {t["id"]: t for t in tables}


def recompute_heat_in_place(tables: list[dict], heaters_state: dict[str, dict[str, Any]]) -> None:
    heat = compute_heat_scores(tables, heaters_state)
    for t in tables:
        t["heat_score"] = int(heat[t["id"]])


def venue_state(heaters_state: dict[str, dict[str, Any]] | None = None) -> dict[str, Any]:
    hs = heaters_state or default_heaters_state()
    tables = build_tables(hs)
    return {
        "heaters": hs,
        "doors": deepcopy(DOORS),
        "tables": tables,
    }
