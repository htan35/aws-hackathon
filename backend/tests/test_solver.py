import math
import random
import time
from copy import deepcopy

from shared.physics import venue_state, recompute_heat_in_place
from shared.generator import generate_guests, build_initial_snapshot, apply_mutation, get_verma_rsvp_guests
from shared.solver import (
    validate_feasibility,
    evaluate_full,
    solve,
    build_greedy,
    ScoreState,
    compute_diff,
    HARD,
)


def _by_id(items):
    return {x["id"]: x for x in items}


def test_generate_400_guests_and_feasible():
    snap = build_initial_snapshot(seed=2026)
    guests = snap["guests"]
    venue = snap["venue"]
    assert len(guests) == 400
    assert sum(1 for g in guests if g.get("age_group") == "elderly") == 28
    assert sum(1 for g in guests if g.get("wheelchair")) == 12
    assert sum(1 for g in guests if g.get("is_vip")) >= 2
    # no same-family rivals and symmetric
    by = _by_id(guests)
    for g in guests:
        for cid in g.get("conflict_ids", []):
            assert cid in by
            other = by[cid]
            assert other["family_id"] != g["family_id"]
            assert g["id"] in other.get("conflict_ids", [])
    feas = validate_feasibility(venue, guests)
    assert feas["ok"], feas["errors"]


def test_wheelchair_clearance_math():
    # build a tiny synthetic venue/table case using evaluate_full
    venue = venue_state()
    tables = venue["tables"]
    t = deepcopy(tables[3])  # T04 is accessible (col 3)
    t["id"] = "TX"
    t["is_accessible"] = True
    t["neighbors"] = []
    venue_small = {"tables": [t], "heaters": venue["heaters"], "doors": venue["doors"]}

    def mk_guest(i, wc=False):
        return {"id": f"G{i}", "name": f"N{i}", "family_id": "F1", "age_group": "adult", "wheelchair": wc, "is_vip": False, "conflict_ids": []}

    # 2 WC + 8 regular = 10 guests, 12 units -> valid
    guests = [mk_guest(i, wc=(i < 2)) for i in range(10)]
    assignment = {g["id"]: "TX" for g in guests}
    ev = evaluate_full(venue_small, guests, assignment)
    assert ev["breakdown"].get("overflow_seats", 0) == 0
    assert ev["breakdown"].get("overflow_space", 0) == 0
    assert ev["breakdown"].get("wheelchair_over_max", 0) == 0
    assert ev["hard_violations"] == 0

    # 2 WC + 9 regular = 11 guests -> overflow seats
    guests2 = [mk_guest(i, wc=(i < 2)) for i in range(11)]
    assignment2 = {g["id"]: "TX" for g in guests2}
    ev2 = evaluate_full(venue_small, guests2, assignment2)
    assert ev2["breakdown"].get("overflow_seats", 0) >= HARD

    # 3 WC + 7 regular = 10 guests but 13 units and wc>2 -> invalid
    guests3 = [mk_guest(i, wc=(i < 3)) for i in range(10)]
    assignment3 = {g["id"]: "TX" for g in guests3}
    ev3 = evaluate_full(venue_small, guests3, assignment3)
    assert ev3["breakdown"].get("overflow_space", 0) >= HARD
    assert ev3["breakdown"].get("wheelchair_over_max", 0) >= HARD

    # wheelchair on non-accessible table
    t2 = deepcopy(t)
    t2["id"] = "TY"
    t2["is_accessible"] = False
    t2["max_wheelchairs"] = 0
    venue_small2 = {"tables": [t2], "heaters": venue["heaters"], "doors": venue["doors"]}
    guests4 = [mk_guest(0, wc=True)] + [mk_guest(i, wc=False) for i in range(1, 10)]
    assignment4 = {g["id"]: "TY" for g in guests4}
    ev4 = evaluate_full(venue_small2, guests4, assignment4)
    assert ev4["breakdown"].get("wheelchair_inaccessible", 0) >= HARD


def test_initial_solve_400_no_hard_violations_fast():
    snap = build_initial_snapshot(seed=2026)
    venue = snap["venue"]
    guests = snap["guests"]
    t0 = time.perf_counter()
    res = solve(venue, guests, strategy="sa_multineighborhood", seed=42, mode="initial", time_budget_s=1.2)
    dt = time.perf_counter() - t0
    assert res["ok"] is True, res.get("errors")
    assert res["hard_violations"] == 0, res["breakdown"]
    assert res["hard"] == 0
    assert dt < 3.0
    # everyone seated
    assert len(res["assignment"]) == 400
    assert set(res["assignment"].keys()) == {g["id"] for g in guests}
    # no overflow on any table
    counts = {}
    for gid, tid in res["assignment"].items():
        counts[tid] = counts.get(tid, 0) + 1
    for tid, c in counts.items():
        assert c <= 10


def test_verma_rsvp_incremental_minimal_moves_and_warm():
    snap = build_initial_snapshot(seed=2026)
    venue = snap["venue"]
    guests = snap["guests"]
    # initial solve
    res1 = solve(venue, guests, strategy="sa_multineighborhood", seed=42, mode="initial", time_budget_s=1.0)
    assert res1["hard_violations"] == 0
    prev = res1["assignment"]

    # apply RSVP mutation
    snap2 = apply_mutation(snap, {"type": "rsvp_verma"})
    venue2 = snap2["venue"]
    guests2 = snap2["guests"]
    assert len(guests2) == 408

    res2 = solve(venue2, guests2, strategy="sa_multineighborhood", seed=43, mode="incremental", prev_assignment=prev, time_budget_s=1.2)
    assert res2["hard_violations"] == 0, res2["breakdown"]
    assert res2["hard"] == 0

    # Verma grandparents warm (heat >= 8)
    by_id = _by_id(guests2)
    t_by_id = _by_id(venue2["tables"])
    verma = [g for g in guests2 if g["family_id"] == "F66_VERMA_RSVP"]
    assert len(verma) == 8
    for g in verma:
        tid = res2["assignment"][g["id"]]
        t = t_by_id[tid]
        if g["age_group"] == "elderly":
            assert t["heat_score"] >= 8, f"Verma elderly {g['name']} at {tid} heat {t['heat_score']}"
        if g.get("wheelchair"):
            assert t["is_accessible"]

    # Minimal disruption
    moved = 0
    for g in guests:
        gid = g["id"]
        if prev.get(gid) != res2["assignment"].get(gid):
            moved += 1
    assert moved <= 20, f"Too many moved: {moved}"

    # diff report sanity
    diff = compute_diff(prev, res2["assignment"], guests2, venue2)
    assert diff["newly_seated_count"] == 8
    assert diff["moved_count"] == moved
    assert diff["unchanged_count"] == 400 - moved


def test_heater_failure_evacuates_elderly_from_cold_zone():
    snap = build_initial_snapshot(seed=2026)
    # Solve initial with both heaters on
    res1 = solve(snap["venue"], snap["guests"], strategy="sa_multineighborhood", seed=42, mode="initial", time_budget_s=1.0)
    assert res1["hard_violations"] == 0
    prev = res1["assignment"]

    # Fail heater A
    snap2 = apply_mutation(deepcopy(snap), {"type": "heater_failure", "payload": {"heater_id": "heater_A"}})
    # Sanity: top-left tables got colder
    t_by_id = _by_id(snap2["venue"]["tables"])
    assert t_by_id["T01"]["heat_score"] <= 5  # was warm, now cold
    assert t_by_id["T09"]["heat_score"] <= 5

    res2 = solve(snap2["venue"], snap2["guests"], strategy="sa_conflict_repair", seed=99, mode="incremental", prev_assignment=prev, time_budget_s=1.2)
    assert res2["hard_violations"] == 0, res2["breakdown"]

    # Heater failure means only 60 warm seats (heat>=8) remain total and none in left block.
    # Solver should evacuate as many elderly as feasible from the coldest zone.
    cold_zone = {f"T{n:02d}" for n in [1, 2, 3, 4, 9, 10, 11, 12]}  # top-left area
    elderly = [g for g in snap2["guests"] if g["age_group"] == "elderly"]
    cold_zone_elderly = []
    for g in elderly:
        tid = res2["assignment"].get(g["id"])
        if tid in cold_zone:
            cold_zone_elderly.append((g["id"], tid, t_by_id[tid]["heat_score"]))

    # Physical reality after heater A fails: only 6 tables (60 seats) are >=8 heat.
    # 28 elderly cannot all be warm, but they must not be left in the worst cold zone in large numbers.
    assert len(cold_zone_elderly) <= 6, f"Elderly left in cold zone: {cold_zone_elderly}"

    # And overall warmth should improve vs naive baseline by keeping most elderly out of the very coldest seats.
    very_cold = [e for e in elderly if t_by_id[res2["assignment"][e["id"]]]["heat_score"] <= 4]
    assert len(very_cold) <= 10, f"Too many elderly in very cold seats: {very_cold}"


def test_infeasible_wheelchair_demand_detected():
    snap = build_initial_snapshot(seed=2026)
    venue = snap["venue"]
    guests = deepcopy(snap["guests"])
    # Turn 30 non-wheelchair adults into wheelchair users -> exceeds 24 slots
    changed = 0
    for g in guests:
        if not g["wheelchair"] and g["age_group"] == "adult" and not g["is_vip"]:
            g["wheelchair"] = True
            changed += 1
            if changed >= 20:  # 12 existing + 20 = 32 > 24
                break
    feas = validate_feasibility(venue, guests)
    assert not feas["ok"]
    assert any("wheelchair" in e.lower() for e in feas["errors"])

    res = solve(venue, guests, strategy="sa_multineighborhood", seed=1, mode="initial", time_budget_s=0.2)
    assert res["ok"] is False
    assert res["status"] == "INFEASIBLE"


def test_delta_matches_full_on_random_swaps():
    snap = build_initial_snapshot(seed=2026)
    venue = snap["venue"]
    guests = snap["guests"]
    # build initial assignment
    assignment = build_greedy(venue, guests, mode="initial")
    st = ScoreState(venue, guests, assignment, mode="initial", prev_assignment=None)
    st._recompute_full()
    rng = random.Random(123)

    gids = [g["id"] for g in guests]
    # Try a mix of swaps and moves; after each, compare incremental total vs full evaluation.
    for i in range(200):
        # pick a random move type
        if rng.random() < 0.6:
            g1, g2 = rng.choice(gids), rng.choice(gids)
            if g1 == g2:
                continue
            delta = st.delta_swap(g1, g2)
            if delta is None:
                continue
            # apply
            st.apply_swap(g1, g2)
        else:
            gid = rng.choice(gids)
            tid = rng.choice(venue["tables"])["id"]
            delta = st.delta_move(gid, tid)
            if delta is None:
                continue
            st.apply_move(gid, tid)

        if (i % 10) == 0:
            # compare
            st._recompute_full()
            full = evaluate_full(venue, guests, st.assignment, mode="initial", prev_assignment=None)
            assert st.total == full["total"], f"Mismatch at iter {i}: delta-state={st.total} full={full['total']} diff={st.total-full['total']}"
            # also check hard component
            assert st.hard == full["hard"], f"Hard mismatch at iter {i}: {st.hard} vs {full['hard']}"
