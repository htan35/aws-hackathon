"""
Constraint solver for Shaadi Seating Solver.
Pure Python stdlib only.

Strategies:
- greedy_warmth_first: deterministic constructive baseline
- sa_multineighborhood: simulated annealing with 3-neighborhood moves
- sa_conflict_repair: SA seeded differently with heavier targeted repair

Uses incremental delta scoring for SA moves.
"""
from __future__ import annotations

import math
import random
import time
from copy import deepcopy
from typing import Any

# Penalty constants (keep in sync with CLAUDE.md)
HARD = 100_000
ADJACENT_RIVAL = 50_000
RESERVE_OPEN = 800
FAMILY_SPLIT = 250
ELDERLY_COLD = 220  # strong enough to evacuate cold zones even with churn cost
REGULAR_DRAUGHT = 3
MOVE_REGULAR = 40
MOVE_ELDERLY = 350
MOVE_WHEELCHAIR = 450

ELDERLY_WARM_THRESHOLD = 8
REGULAR_DRAUGHT_THRESHOLD = 5


def _ceil_div(a: int, b: int) -> int:
    return (a + b - 1) // b


class SolverError(ValueError):
    pass


def _guest_units(g: dict) -> int:
    return 2 if g.get("wheelchair") else 1


def _is_elderly(g: dict) -> bool:
    return g.get("age_group") == "elderly"


def validate_feasibility(venue: dict, guests: list[dict]) -> dict[str, Any]:
    """Return {ok: bool, errors: [...], stats: {...}}."""
    tables = venue["tables"]
    errors: list[str] = []
    by_id = {g["id"]: g for g in guests}

    ids = [g["id"] for g in guests]
    if len(ids) != len(set(ids)):
        errors.append("Duplicate guest IDs")

    total_guests = len(guests)
    total_seats = sum(int(t.get("seat_capacity", 10)) for t in tables)
    total_space = sum(int(t.get("space_capacity", 12)) for t in tables)
    total_wc_slots = sum(int(t.get("max_wheelchairs", 0)) for t in tables if t.get("is_accessible"))
    required_wc = sum(1 for g in guests if g.get("wheelchair"))
    required_units = sum(_guest_units(g) for g in guests)

    if total_guests > total_seats:
        errors.append(f"Guest count {total_guests} exceeds total seats {total_seats}")
    if required_units > total_space:
        errors.append(f"Required space units {required_units} exceeds total space {total_space}")
    if required_wc > total_wc_slots:
        errors.append(f"Required wheelchair users {required_wc} exceeds accessible wheelchair slots {total_wc_slots}")

    for g in guests:
        if g.get("wheelchair") and g.get("age_group") == "child":
            errors.append(f"Child wheelchair guest not supported: {g['id']}")
        for cid in g.get("conflict_ids", []):
            if cid == g["id"]:
                errors.append(f"Self-conflict: {g['id']}")
            if cid not in by_id:
                errors.append(f"Conflict references unknown guest {cid} from {g['id']}")
            else:
                other = by_id[cid]
                if other.get("family_id") == g.get("family_id"):
                    errors.append(f"Same-family rival pair: {g['id']} ({g.get('family_id')}) vs {cid}")
                if g["id"] not in other.get("conflict_ids", []):
                    errors.append(f"Asymmetric conflict: {g['id']} lists {cid} but not vice versa")

    seen_tables = set()
    for t in tables:
        tid = t["id"]
        if tid in seen_tables:
            errors.append(f"Duplicate table id {tid}")
        seen_tables.add(tid)

    return {
        "ok": len(errors) == 0,
        "errors": errors,
        "stats": {
            "total_guests": total_guests,
            "total_seats": total_seats,
            "total_space": total_space,
            "required_units": required_units,
            "required_wheelchairs": required_wc,
            "available_wheelchair_slots": total_wc_slots,
        },
    }


def _build_table_index(tables: list[dict]) -> dict[str, dict]:
    return {t["id"]: t for t in tables}


def _family_sizes(guests: list[dict]) -> dict[str, int]:
    out: dict[str, int] = {}
    for g in guests:
        fid = g.get("family_id", "_none")
        out[fid] = out.get(fid, 0) + 1
    return out


def _min_family_tables(size: int) -> int:
    return _ceil_div(size, 10)


def _empty_breakdown() -> dict[str, int]:
    return {}


def _add_bd(bd: dict[str, int], k: str, v: int) -> None:
    if v:
        bd[k] = bd.get(k, 0) + v


def evaluate_full(venue: dict, guests: list[dict], assignment: dict[str, str],
                  mode: str = "initial", prev_assignment: dict[str, str] | None = None) -> dict[str, Any]:
    """Ground-truth full evaluation of an assignment."""
    prev = prev_assignment or {}
    tables = venue["tables"]
    t_by_id = _build_table_index(tables)
    g_by_id = {g["id"]: g for g in guests}
    fam_sizes = _family_sizes(guests)

    table_guests: dict[str, list[str]] = {t["id"]: [] for t in tables}
    unseated: list[str] = []
    for g in guests:
        tid = assignment.get(g["id"])
        if not tid or tid not in t_by_id:
            unseated.append(g["id"])
            continue
        table_guests[tid].append(g["id"])

    hard = 0
    soft = 0
    breakdown: dict[str, int] = {}

    def add(bucket: str, amount: int, hard_flag: bool):
        nonlocal hard, soft
        if amount == 0:
            return
        breakdown[bucket] = breakdown.get(bucket, 0) + amount
        if hard_flag:
            hard += amount
        else:
            soft += amount

    for t in tables:
        tid = t["id"]
        gids = table_guests[tid]
        count = len(gids)
        wc = sum(1 for gid in gids if g_by_id[gid].get("wheelchair"))
        regular = count - wc
        units = regular + 2 * wc
        seat_cap = int(t.get("seat_capacity", 10))
        space_cap = int(t.get("space_capacity", 12))
        max_wc = int(t.get("max_wheelchairs", 2)) if t.get("is_accessible") else 0

        if count > seat_cap:
            add("overflow_seats", HARD * (count - seat_cap), True)
        if units > space_cap:
            add("overflow_space", HARD * (units - space_cap), True)
        if wc > 0 and not t.get("is_accessible"):
            add("wheelchair_inaccessible", HARD * wc, True)
        if wc > max_wc:
            add("wheelchair_over_max", HARD * (wc - max_wc), True)

        if t.get("is_reserve") and count > 0:
            add("reserve_open", RESERVE_OPEN, False)

        heat = int(t.get("heat_score", 5))
        for gid in gids:
            g = g_by_id[gid]
            if _is_elderly(g):
                if heat < ELDERLY_WARM_THRESHOLD:
                    add("elderly_cold", ELDERLY_COLD * (ELDERLY_WARM_THRESHOLD - heat), False)
            else:
                if heat < REGULAR_DRAUGHT_THRESHOLD:
                    add("regular_draught", REGULAR_DRAUGHT * (REGULAR_DRAUGHT_THRESHOLD - heat), False)

        for i in range(len(gids)):
            gi = g_by_id[gids[i]]
            conflicts = set(gi.get("conflict_ids", []))
            for j in range(i + 1, len(gids)):
                if gids[j] in conflicts:
                    add("rival_same_table", HARD, True)

    # Adjacent-table rivals (count each guest-pair once)
    seen_pairs: set[tuple[str, str]] = set()
    for t in tables:
        tid = t["id"]
        gids_a = table_guests[tid]
        for nid in t.get("neighbors", []):
            if nid <= tid:
                continue
            gids_b = table_guests.get(nid, [])
            if not gids_a or not gids_b:
                continue
            set_b = set(gids_b)
            for gid in gids_a:
                g = g_by_id[gid]
                for cid in g.get("conflict_ids", []):
                    if cid in set_b:
                        pair = tuple(sorted((gid, cid)))
                        if pair in seen_pairs:
                            continue
                        seen_pairs.add(pair)
                        add("rival_adjacent", ADJACENT_RIVAL, True)

    # Family split
    fam_tables: dict[str, set[str]] = {}
    for g in guests:
        tid = assignment.get(g["id"])
        if not tid or tid not in t_by_id:
            continue
        fam_tables.setdefault(g.get("family_id", "_none"), set()).add(tid)
    for fid, tset in fam_tables.items():
        size = fam_sizes.get(fid, 0)
        min_t = _min_family_tables(size)
        if len(tset) > min_t:
            add("family_split", FAMILY_SPLIT * (len(tset) - min_t), False)

    if unseated:
        add("unseated", HARD * len(unseated), True)

    # Pinned table violations
    pinned = {t["id"] for t in tables if t.get("is_pinned")}
    for tid in pinned:
        prev_set = {gid for gid, ptid in prev.items() if ptid == tid}
        cur_set = set(table_guests.get(tid, []))
        if prev_set != cur_set:
            diff = len(prev_set.symmetric_difference(cur_set))
            add("pinned_violation", HARD * diff, True)

    # Churn
    if mode == "incremental" and prev:
        for g in guests:
            gid = g["id"]
            prev_tid = prev.get(gid)
            cur_tid = assignment.get(gid)
            if prev_tid and cur_tid and prev_tid != cur_tid:
                if g.get("wheelchair"):
                    add("move_wheelchair", MOVE_WHEELCHAIR, False)
                elif _is_elderly(g):
                    add("move_elderly", MOVE_ELDERLY, False)
                else:
                    add("move_regular", MOVE_REGULAR, False)

    total = hard + soft
    hard_violations = sum(v for k, v in breakdown.items() if k in (
        "overflow_seats", "overflow_space", "wheelchair_inaccessible", "wheelchair_over_max",
        "rival_same_table", "rival_adjacent", "unseated", "pinned_violation"))
    return {
        "total": total,
        "hard": hard,
        "soft": soft,
        "breakdown": breakdown,
        "unseated": unseated,
        "hard_violations": hard_violations,
    }


# -------------------- Incremental scoring state for SA --------------------

class ScoreState:
    """Holds mutable assignment state for delta scoring."""
    def __init__(self, venue: dict, guests: list[dict], assignment: dict[str, str],
                 mode: str, prev_assignment: dict[str, str] | None):
        self.mode = mode
        self.prev = dict(prev_assignment or {})
        self.tables = venue["tables"]
        self.t_by_id = _build_table_index(self.tables)
        self.g_by_id = {g["id"]: g for g in guests}
        self.guests = guests
        self.fam_sizes = _family_sizes(guests)
        self.assignment: dict[str, str] = dict(assignment)
        # table -> list of guest ids
        self.table_guests: dict[str, list[str]] = {t["id"]: [] for t in self.tables}
        for g in guests:
            tid = self.assignment.get(g["id"])
            if tid in self.table_guests:
                self.table_guests[tid].append(g["id"])
        # family -> {table: count}
        self.fam_table_counts: dict[str, dict[str, int]] = {}
        for g in guests:
            tid = self.assignment.get(g["id"])
            if not tid or tid not in self.t_by_id:
                continue
            fid = g.get("family_id", "_none")
            d = self.fam_table_counts.setdefault(fid, {})
            d[tid] = d.get(tid, 0) + 1

        # Precompute conflict sets
        self.conflicts: dict[str, set[str]] = {g["id"]: set(g.get("conflict_ids", [])) for g in guests}
        # Pinned tables
        self.pinned_tables = {t["id"] for t in self.tables if t.get("is_pinned")}

        # base score components
        self.total = 0
        self.hard = 0
        self.soft = 0
        self.breakdown: dict[str, int] = {}
        self._recompute_full()

    def _reset_bd(self):
        self.breakdown = {}
        self.hard = 0
        self.soft = 0
        self.total = 0

    def _add(self, k: str, v: int, hard_flag: bool):
        if not v:
            return
        self.breakdown[k] = self.breakdown.get(k, 0) + v
        if hard_flag:
            self.hard += v
        else:
            self.soft += v
        self.total += v

    def _table_local(self, tid: str) -> tuple[int, int, dict[str, int]]:
        t = self.t_by_id[tid]
        gids = self.table_guests[tid]
        hard = 0
        soft = 0
        bd: dict[str, int] = {}
        count = len(gids)
        wc = 0
        for gid in gids:
            if self.g_by_id[gid].get("wheelchair"):
                wc += 1
        regular = count - wc
        units = regular + 2 * wc
        seat_cap = int(t.get("seat_capacity", 10))
        space_cap = int(t.get("space_capacity", 12))
        max_wc = int(t.get("max_wheelchairs", 2)) if t.get("is_accessible") else 0

        def a(k, v, h):
            nonlocal hard, soft
            if not v: return
            bd[k] = bd.get(k, 0) + v
            if h: hard += v
            else: soft += v

        if count > seat_cap:
            a("overflow_seats", HARD * (count - seat_cap), True)
        if units > space_cap:
            a("overflow_space", HARD * (units - space_cap), True)
        if wc > 0 and not t.get("is_accessible"):
            a("wheelchair_inaccessible", HARD * wc, True)
        if wc > max_wc:
            a("wheelchair_over_max", HARD * (wc - max_wc), True)
        if t.get("is_reserve") and count > 0:
            a("reserve_open", RESERVE_OPEN, False)
        heat = int(t.get("heat_score", 5))
        for gid in gids:
            g = self.g_by_id[gid]
            if _is_elderly(g):
                if heat < ELDERLY_WARM_THRESHOLD:
                    a("elderly_cold", ELDERLY_COLD * (ELDERLY_WARM_THRESHOLD - heat), False)
            else:
                if heat < REGULAR_DRAUGHT_THRESHOLD:
                    a("regular_draught", REGULAR_DRAUGHT * (REGULAR_DRAUGHT_THRESHOLD - heat), False)
        # same-table rivals
        for i in range(len(gids)):
            ci = self.conflicts.get(gids[i], set())
            for j in range(i + 1, len(gids)):
                if gids[j] in ci:
                    a("rival_same_table", HARD, True)
        # pinned
        if tid in self.pinned_tables:
            prev_set = {gid for gid, ptid in self.prev.items() if ptid == tid}
            cur_set = set(gids)
            if prev_set != cur_set:
                a("pinned_violation", HARD * len(prev_set.symmetric_difference(cur_set)), True)
        # churn
        if self.mode == "incremental" and self.prev:
            for gid in gids:
                prev_tid = self.prev.get(gid)
                if prev_tid and prev_tid != tid:
                    g = self.g_by_id[gid]
                    if g.get("wheelchair"):
                        a("move_wheelchair", MOVE_WHEELCHAIR, False)
                    elif _is_elderly(g):
                        a("move_elderly", MOVE_ELDERLY, False)
                    else:
                        a("move_regular", MOVE_REGULAR, False)
        return hard + soft, hard, bd

    def _adjacent_rival_penalty_for_table(self, tid: str) -> int:
        # Count adjacent rival pairs where one side is tid and other is neighbor > tid? No - for delta we need
        # total adjacent penalty attributable to edges incident to tid (counted once per pair).
        pen = 0
        gids_a = self.table_guests[tid]
        if not gids_a:
            return 0
        t = self.t_by_id[tid]
        for nid in t.get("neighbors", []):
            gids_b = self.table_guests.get(nid, [])
            if not gids_b:
                continue
            # count pair once: only when tid < nid
            if tid >= nid:
                continue
            set_b = set(gids_b)
            for gid in gids_a:
                ci = self.conflicts.get(gid)
                if not ci:
                    continue
                # intersection count
                for cid in ci:
                    if cid in set_b:
                        pen += ADJACENT_RIVAL
        # also count where tid > nid? no, handled by other side; but for a local delta of tid we need edges both ways
        # We'll handle by summing edges incident to tid with tid<nid plus tid>nid.
        return pen

    def _adjacent_rival_penalty_incident(self, tid: str) -> int:
        pen = 0
        gids_a = self.table_guests[tid]
        if not gids_a:
            return 0
        t = self.t_by_id[tid]
        for nid in t.get("neighbors", []):
            gids_b = self.table_guests.get(nid, [])
            if not gids_b:
                continue
            set_b = set(gids_b)
            for gid in gids_a:
                ci = self.conflicts.get(gid)
                if not ci:
                    continue
                for cid in ci:
                    if cid in set_b:
                        pen += ADJACENT_RIVAL
        return pen

    def _family_split_penalty_for(self, fid: str) -> int:
        counts = self.fam_table_counts.get(fid)
        if not counts:
            return 0
        used = sum(1 for v in counts.values() if v > 0)
        min_t = _min_family_tables(self.fam_sizes.get(fid, 0))
        if used > min_t:
            return FAMILY_SPLIT * (used - min_t)
        return 0

    def _total_adjacent_rival_penalty(self) -> int:
        pen = 0
        seen = set()
        for t in self.tables:
            tid = t["id"]
            gids_a = self.table_guests[tid]
            if not gids_a:
                continue
            for nid in t.get("neighbors", []):
                if nid <= tid:
                    continue
                gids_b = self.table_guests.get(nid, [])
                if not gids_b:
                    continue
                set_b = set(gids_b)
                for gid in gids_a:
                    ci = self.conflicts.get(gid)
                    if not ci:
                        continue
                    for cid in ci:
                        if cid in set_b:
                            pair = (gid, cid) if gid < cid else (cid, gid)
                            if pair in seen:
                                continue
                            seen.add(pair)
                            pen += ADJACENT_RIVAL
        return pen

    def _recompute_full(self):
        self._reset_bd()
        # per-table
        for t in self.tables:
            tid = t["id"]
            _, _, bd = self._table_local(tid)
            for k, v in bd.items():
                self._add(k, v, k in ("overflow_seats","overflow_space","wheelchair_inaccessible","wheelchair_over_max","rival_same_table","pinned_violation"))

        # adjacent rivals
        adj = self._total_adjacent_rival_penalty()
        if adj:
            self._add("rival_adjacent", adj, True)

        # family split
        for fid in self.fam_table_counts:
            pen = self._family_split_penalty_for(fid)
            if pen:
                self._add("family_split", pen, False)

        # unseated
        unseated = [g["id"] for g in self.guests if self.assignment.get(g["id"]) not in self.t_by_id]
        if unseated:
            self._add("unseated", HARD * len(unseated), True)

    def score(self) -> int:
        return self.total

    def snapshot(self) -> dict[str, Any]:
        return {
            "total": self.total,
            "hard": self.hard,
            "soft": self.soft,
            "breakdown": dict(self.breakdown),
        }

    # ---- move application ----
    def can_place(self, gid: str, tid: str) -> bool:
        # respect pinned: cannot move guest out of or into pinned table except to restore original? simpler: block any move touching pinned table
        if tid in self.pinned_tables:
            # only allow if guest was originally there
            if self.prev.get(gid) != tid:
                # but if prev didn't have it, block
                if self.prev.get(gid) is None:
                    return False
                # allow if restoring? still easier block pinned table involvement in SA
                return False
        return True

    def is_pinned_table(self, tid: str) -> bool:
        return tid in self.pinned_tables

    def move_guest(self, gid: str, new_tid: str) -> bool:
        """Move a single guest. Returns False if blocked (pinned)."""
        old_tid = self.assignment.get(gid)
        if old_tid == new_tid:
            return True
        if old_tid in self.pinned_tables or new_tid in self.pinned_tables:
            return False
        if new_tid not in self.t_by_id:
            return False
        # apply
        if old_tid and old_tid in self.table_guests:
            lst = self.table_guests[old_tid]
            try:
                lst.remove(gid)
            except ValueError:
                pass
        self.table_guests[new_tid].append(gid)
        self.assignment[gid] = new_tid
        # update family counts
        fid = self.g_by_id[gid].get("family_id", "_none")
        d = self.fam_table_counts.setdefault(fid, {})
        if old_tid:
            d[old_tid] = d.get(old_tid, 0) - 1
            if d[old_tid] <= 0:
                d.pop(old_tid, None)
        d[new_tid] = d.get(new_tid, 0) + 1
        return True

    def swap_guests(self, g1: str, g2: str) -> bool:
        t1 = self.assignment.get(g1)
        t2 = self.assignment.get(g2)
        if not t1 or not t2 or t1 == t2:
            return False
        if t1 in self.pinned_tables or t2 in self.pinned_tables:
            return False
        # perform swap as two moves but without intermediate pinned issue
        # manual update
        l1 = self.table_guests[t1]
        l2 = self.table_guests[t2]
        try:
            l1.remove(g1); l2.remove(g2)
        except ValueError:
            return False
        l1.append(g2); l2.append(g1)
        self.assignment[g1] = t2
        self.assignment[g2] = t1
        # family counts
        f1 = self.g_by_id[g1].get("family_id", "_none")
        f2 = self.g_by_id[g2].get("family_id", "_none")
        d1 = self.fam_table_counts.setdefault(f1, {})
        d2 = self.fam_table_counts.setdefault(f2, {})
        d1[t1] = d1.get(t1, 0) - 1
        if d1[t1] <= 0: d1.pop(t1, None)
        d1[t2] = d1.get(t2, 0) + 1
        d2[t2] = d2.get(t2, 0) - 1
        if d2[t2] <= 0: d2.pop(t2, None)
        d2[t1] = d2.get(t1, 0) + 1
        return True

    def delta_swap(self, g1: str, g2: str) -> int | None:
        """Return delta (new_total - old_total) for swapping g1,g2, or None if invalid."""
        t1 = self.assignment.get(g1)
        t2 = self.assignment.get(g2)
        if not t1 or not t2 or t1 == t2:
            return None
        if t1 in self.pinned_tables or t2 in self.pinned_tables:
            return None
        # affected tables: t1, t2 and their neighbors (for adjacent rival edges)
        affected_tables = {t1, t2}
        for nid in self.t_by_id[t1].get("neighbors", []):
            affected_tables.add(nid)
        for nid in self.t_by_id[t2].get("neighbors", []):
            affected_tables.add(nid)
        affected_families = {self.g_by_id[g1].get("family_id", "_none"), self.g_by_id[g2].get("family_id", "_none")}

        old_local = 0
        for tid in affected_tables:
            sc, _, _ = self._table_local(tid)
            old_local += sc
        # adjacent rival edges: to avoid double counting we compute incident-pair sum then divide? Easier: compute global adj penalty delta via affected edges.
        old_adj = self._adjacent_penalty_for_tables(affected_tables)
        old_fam = sum(self._family_split_penalty_for(fid) for fid in affected_families)

        # apply
        self.swap_guests(g1, g2)

        new_local = 0
        for tid in affected_tables:
            sc, _, _ = self._table_local(tid)
            new_local += sc
        new_adj = self._adjacent_penalty_for_tables(affected_tables)
        new_fam = sum(self._family_split_penalty_for(fid) for fid in affected_families)

        delta = (new_local + new_adj + new_fam) - (old_local + old_adj + old_fam)
        # revert
        self.swap_guests(g1, g2)  # swap back
        return delta

    def _adjacent_penalty_for_tables(self, table_ids: set[str]) -> int:
        # sum penalties of edges where at least one endpoint is in table_ids, but count each edge once
        pen = 0
        seen_edges: set[tuple[str, str]] = set()
        for tid in table_ids:
            t = self.t_by_id.get(tid)
            if not t: continue
            gids_a = self.table_guests.get(tid, [])
            if not gids_a: continue
            for nid in t.get("neighbors", []):
                if nid not in self.t_by_id:
                    continue
                # count edge once
                edge = (tid, nid) if tid < nid else (nid, tid)
                if edge in seen_edges:
                    continue
                # include edge if either endpoint in table_ids (always true here) - but we want union over affected tables
                if edge[0] not in table_ids and edge[1] not in table_ids:
                    continue
                seen_edges.add(edge)
                gids_b = self.table_guests.get(nid, [])
                if not gids_b: continue
                set_b = set(gids_b)
                for gid in gids_a:
                    ci = self.conflicts.get(gid)
                    if not ci: continue
                    for cid in ci:
                        if cid in set_b:
                            pen += ADJACENT_RIVAL
        return pen

    def delta_move(self, gid: str, new_tid: str) -> int | None:
        old_tid = self.assignment.get(gid)
        if not old_tid or old_tid == new_tid:
            return None
        if old_tid in self.pinned_tables or new_tid in self.pinned_tables:
            return None
        if new_tid not in self.t_by_id:
            return None

        affected_tables = {old_tid, new_tid}
        for nid in self.t_by_id[old_tid].get("neighbors", []):
            affected_tables.add(nid)
        for nid in self.t_by_id[new_tid].get("neighbors", []):
            affected_tables.add(nid)
        fid = self.g_by_id[gid].get("family_id", "_none")
        affected_families = {fid}

        old_local = sum(self._table_local(tid)[0] for tid in affected_tables)
        old_adj = self._adjacent_penalty_for_tables(affected_tables)
        old_fam = sum(self._family_split_penalty_for(f) for f in affected_families)

        # apply
        if not self.move_guest(gid, new_tid):
            return None

        new_local = sum(self._table_local(tid)[0] for tid in affected_tables)
        new_adj = self._adjacent_penalty_for_tables(affected_tables)
        new_fam = sum(self._family_split_penalty_for(f) for f in affected_families)

        delta = (new_local + new_adj + new_fam) - (old_local + old_adj + old_fam)
        # revert
        self.move_guest(gid, old_tid)
        return delta

    def apply_swap(self, g1: str, g2: str) -> bool:
        t1 = self.assignment.get(g1)
        t2 = self.assignment.get(g2)
        if not t1 or not t2 or t1 == t2:
            return False
        if t1 in self.pinned_tables or t2 in self.pinned_tables:
            return False
        affected_tables = {t1, t2}
        for nid in self.t_by_id[t1].get("neighbors", []):
            affected_tables.add(nid)
        for nid in self.t_by_id[t2].get("neighbors", []):
            affected_tables.add(nid)
        affected_families = {self.g_by_id[g1].get("family_id", "_none"), self.g_by_id[g2].get("family_id", "_none")}

        old_local = sum(self._table_local(tid)[0] for tid in affected_tables)
        old_adj = self._adjacent_penalty_for_tables(affected_tables)
        old_fam = sum(self._family_split_penalty_for(fid) for fid in affected_families)

        ok = self.swap_guests(g1, g2)
        if not ok:
            return False

        new_local = sum(self._table_local(tid)[0] for tid in affected_tables)
        new_adj = self._adjacent_penalty_for_tables(affected_tables)
        new_fam = sum(self._family_split_penalty_for(fid) for fid in affected_families)

        delta = (new_local + new_adj + new_fam) - (old_local + old_adj + old_fam)
        # update totals incrementally (approx via delta). For safety we just set via recompute of globals? No - easier to maintain total as total+delta.
        # But our total also includes components not in affected set. This is fine because others unchanged.
        self.total += delta
        # hard/soft/breakdown would drift; recompute lazily is expensive. We'll recompute breakdown/ hard/soft fully on demand.
        # For SA acceptance we only need total. For final result we recompute_full.
        return True

    def apply_move(self, gid: str, new_tid: str) -> bool:
        old_tid = self.assignment.get(gid)
        if not old_tid or old_tid == new_tid or new_tid not in self.t_by_id:
            return False
        if old_tid in self.pinned_tables or new_tid in self.pinned_tables:
            return False
        affected_tables = {old_tid, new_tid}
        for nid in self.t_by_id[old_tid].get("neighbors", []):
            affected_tables.add(nid)
        for nid in self.t_by_id[new_tid].get("neighbors", []):
            affected_tables.add(nid)
        fid = self.g_by_id[gid].get("family_id", "_none")
        affected_families = {fid}
        old_local = sum(self._table_local(tid)[0] for tid in affected_tables)
        old_adj = self._adjacent_penalty_for_tables(affected_tables)
        old_fam = sum(self._family_split_penalty_for(f) for f in affected_families)
        if not self.move_guest(gid, new_tid):
            return False
        new_local = sum(self._table_local(tid)[0] for tid in affected_tables)
        new_adj = self._adjacent_penalty_for_tables(affected_tables)
        new_fam = sum(self._family_split_penalty_for(f) for f in affected_families)
        self.total += (new_local + new_adj + new_fam) - (old_local + old_adj + old_fam)
        return True
# -------------------- Greedy constructive --------------------

def _guest_sort_key(g: dict) -> tuple:
    # wheelchair+elderly first, then elderly, then wheelchair, then vip, then family
    return (
        0 if (g.get("wheelchair") and _is_elderly(g)) else 1,
        0 if g.get("wheelchair") else 1,
        0 if _is_elderly(g) else 1,
        0 if g.get("is_vip") else 1,
        g.get("family_id", ""),
        g.get("id", ""),
    )


def build_greedy(venue: dict, guests: list[dict], mode: str = "initial",
                 prev_assignment: dict[str, str] | None = None) -> dict[str, str]:
    prev = prev_assignment or {}
    tables = venue["tables"]
    t_by_id = _build_table_index(tables)

    # Table state
    state: dict[str, dict[str, Any]] = {}
    for t in tables:
        state[t["id"]] = {
            "count": 0,
            "wc": 0,
            "units": 0,
            "guests": [],
            "families": set(),
        }

    assignment: dict[str, str] = {}

    # In incremental mode, keep previous assignments for guests that still exist
    guest_ids = {g["id"] for g in guests}
    pinned_tables = {t["id"] for t in tables if t.get("is_pinned")}

    def can_fit(g: dict, tid: str) -> bool:
        t = t_by_id[tid]
        st = state[tid]
        wc = 1 if g.get("wheelchair") else 0
        units_add = 2 if g.get("wheelchair") else 1
        if st["count"] + 1 > int(t.get("seat_capacity", 10)):
            return False
        if st["units"] + units_add > int(t.get("space_capacity", 12)):
            return False
        if wc:
            if not t.get("is_accessible"):
                return False
            if st["wc"] + wc > int(t.get("max_wheelchairs", 2)):
                return False
        # conflict check (same table only for greedy)
        for other_id in st["guests"]:
            if other_id in set(g.get("conflict_ids", [])):
                return False
        return True

    def place(g: dict, tid: str):
        assignment[g["id"]] = tid
        st = state[tid]
        st["guests"].append(g["id"])
        st["count"] += 1
        if g.get("wheelchair"):
            st["wc"] += 1
            st["units"] += 2
        else:
            st["units"] += 1
        st["families"].add(g.get("family_id"))

    # Seed from previous assignment in incremental mode
    if mode == "incremental" and prev:
        # Keep pinned tables exactly as before; keep others as before too (we'll repair/move later via SA/greedy insert)
        for g in guests:
            gid = g["id"]
            prev_tid = prev.get(gid)
            if prev_tid and prev_tid in t_by_id:
                # only keep if fits (should fit, but be safe) and respect pinned logic
                if can_fit(g, prev_tid):
                    place(g, prev_tid)
                else:
                    # force place anyway to preserve; will be repaired later
                    place(g, prev_tid)

    # For initial mode or unseated guests, place them
    unseated = [g for g in guests if g["id"] not in assignment]
    # Sort: families together, hard-to-place first
    # Group unseated by family
    fam_groups: dict[str, list[dict]] = {}
    for g in unseated:
        fam_groups.setdefault(g.get("family_id", "_none"), []).append(g)
    # Sort families by (has_wheelchair_elderly desc, has_elderly desc, size desc)
    def fam_key(fid: str):
        members = fam_groups[fid]
        has_wc_elderly = any(m.get("wheelchair") and _is_elderly(m) for m in members)
        has_wc = any(m.get("wheelchair") for m in members)
        has_elderly = any(_is_elderly(m) for m in members)
        return (0 if has_wc_elderly else 1, 0 if has_wc else 1, 0 if has_elderly else 1, -len(members), fid)
    sorted_fams = sorted(fam_groups.keys(), key=fam_key)

    # Order tables by preference
    def table_pref(t: dict) -> tuple:
        # non-reserve, accessible-first only not needed globally; use heat desc
        return (
            1 if t.get("is_reserve") else 0,
            -int(t.get("heat_score", 5)),
            0 if t.get("is_accessible") else 1,
            t.get("id", ""),
        )
    sorted_tables = sorted(tables, key=table_pref)

    def table_pref_for_guest(g: dict) -> list[dict]:
        needs_access = bool(g.get("wheelchair"))
        is_eld = _is_elderly(g)
        def key(t: dict):
            accessible_ok = (t.get("is_accessible") if needs_access else True)
            # prefer accessible when needed, else don't penalize
            access_rank = 0 if (t.get("is_accessible") == needs_access) else (1 if needs_access else 0)
            heat = int(t.get("heat_score", 5))
            reserve = 1 if t.get("is_reserve") else 0
            if needs_access:
                return (0 if t.get("is_accessible") else 1, reserve, -heat, t["id"])
            if is_eld:
                return (reserve, -heat, t["id"])
            # regular: prefer mid-warm non-reserve, leave hottest for elderly
            warmth_band = 0 if heat >= 7 else (1 if heat >= 5 else 2)
            return (reserve, warmth_band, -heat, t["id"])
        return sorted(tables, key=key)

    # Place family blocks
    for fid in sorted_fams:
        members = sorted(fam_groups[fid], key=_guest_sort_key)

        # attempt to place whole family together on best-fitting table
        hardest = members[0]
        best_tid = None
        best_score = None
        for t in table_pref_for_guest(hardest):
            tid = t["id"]
            if all(can_fit(m, tid) for m in members):
                heat = int(t.get("heat_score", 5))
                sc = (1 if t.get("is_reserve") else 0, -heat if any(_is_elderly(m) for m in members) else 0, state[tid]["count"])
                if best_score is None or sc < best_score:
                    best_score = sc
                    best_tid = tid
        if best_tid:
            for m in members:
                place(m, best_tid)
            continue

        # Otherwise place members one by one
        for m in members:
            placed = False
            fam_tids = [tid for tid, st0 in state.items() if fid in st0["families"]]
            candidate_tids = []
            seen = set()
            for ftid in fam_tids:
                for tid2 in [ftid] + t_by_id[ftid].get("neighbors", []):
                    if tid2 in seen:
                        continue
                    seen.add(tid2)
                    candidate_tids.append(tid2)
            for t in table_pref_for_guest(m):
                if t["id"] not in seen:
                    candidate_tids.append(t["id"])
                    seen.add(t["id"])
            for tid in candidate_tids:
                if can_fit(m, tid):
                    place(m, tid)
                    placed = True
                    break
            if not placed:
                # last resort: any table with physical space ignoring conflicts
                for t in sorted(tables, key=lambda x: (1 if x.get("is_reserve") else 0, state[x["id"]]["count"])):
                    tid = t["id"]
                    stt = state[tid]
                    wc = 1 if m.get("wheelchair") else 0
                    units_add = 2 if m.get("wheelchair") else 1
                    if stt["count"] + 1 <= int(t.get("seat_capacity", 10)) and stt["units"] + units_add <= int(t.get("space_capacity", 12)):
                        if wc and (not t.get("is_accessible") or stt["wc"] + wc > int(t.get("max_wheelchairs", 2))):
                            continue
                        place(m, tid)
                        placed = True
                        break
            if not placed:
                # absolute last resort: pick table with most remaining space (even if reserve), else first
                best = None
                best_room = -1
                for t in tables:
                    stt = state[t["id"]]
                    room = int(t.get("seat_capacity", 10)) - stt["count"]
                    if room > best_room:
                        best_room = room
                        best = t["id"]
                place(m, best or sorted_tables[0]["id"])

    return assignment
# -------------------- SA / repair --------------------

def _all_guest_ids(guests: list[dict]) -> list[str]:
    return [g["id"] for g in guests]


def _pick_conflicting_guest(state: ScoreState, rng: random.Random) -> str | None:
    # Find guests involved in hard violations: overflow tables, same-table/adj rivals, wheelchair issues, unseated (none here), cold elderly
    candidates: list[str] = []
    # same-table and adjacent rivals / capacity issues
    for t in state.tables:
        tid = t["id"]
        gids = state.table_guests[tid]
        if not gids:
            continue
        count = len(gids)
        wc = sum(1 for gid in gids if state.g_by_id[gid].get("wheelchair"))
        units = (count - wc) + 2 * wc
        seat_cap = int(t.get("seat_capacity", 10))
        space_cap = int(t.get("space_capacity", 12))
        max_wc = int(t.get("max_wheelchairs", 2)) if t.get("is_accessible") else 0
        if count > seat_cap or units > space_cap or (wc > 0 and not t.get("is_accessible")) or wc > max_wc:
            candidates.extend(gids)
        # same-table rivals
        for i in range(len(gids)):
            ci = state.conflicts.get(gids[i], set())
            for j in range(i + 1, len(gids)):
                if gids[j] in ci:
                    candidates.append(gids[i]); candidates.append(gids[j])
        # cold elderly
        heat = int(t.get("heat_score", 5))
        if heat < ELDERLY_WARM_THRESHOLD:
            for gid in gids:
                if _is_elderly(state.g_by_id[gid]):
                    candidates.append(gid)
    # adjacent rivals
    for t in state.tables:
        tid = t["id"]
        for nid in t.get("neighbors", []):
            if nid <= tid: continue
            for gid in state.table_guests[tid]:
                ci = state.conflicts.get(gid)
                if not ci: continue
                for cid in ci:
                    if cid in state.table_guests.get(nid, []):
                        candidates.append(gid); candidates.append(cid)
    if not candidates:
        return None
    return rng.choice(candidates)


def _try_targeted_repair(state: ScoreState, rng: random.Random) -> bool:
    gid = _pick_conflicting_guest(state, rng)
    if not gid:
        return False
    g = state.g_by_id[gid]
    cur_tid = state.assignment.get(gid)
    if not cur_tid:
        return False

    tables = state.tables
    candidates = list(tables)
    rng.shuffle(candidates)

    def dest_key(t):
        heat = int(t.get("heat_score", 5))
        reserve = 1 if t.get("is_reserve") else 0
        needs_access = g.get("wheelchair")
        access_bad = 1 if (needs_access and not t.get("is_accessible")) else 0
        heat_score = -heat if _is_elderly(g) else 0
        # also prefer tables with space (for move)
        has_space = 0 if len(state.table_guests[t["id"]]) < int(t.get("seat_capacity", 10)) else 1
        return (access_bad, reserve, has_space, heat_score)
    candidates.sort(key=dest_key)

    best_delta = 0
    best_action = None

    # try moves to good destinations
    for t in candidates[:20]:
        tid = t["id"]
        if tid == cur_tid:
            continue
        delta = state.delta_move(gid, tid)
        if delta is None:
            continue
        if delta < best_delta:
            best_delta = delta
            best_action = ("move", tid)

    # try swaps - for cold elderly, prefer swapping with young on warm tables
    victim_pool: list[str] = []
    if _is_elderly(g):
        cur_heat = int(state.t_by_id[cur_tid].get("heat_score", 5))
        if cur_heat < ELDERLY_WARM_THRESHOLD:
            # target young on warm tables
            for t in tables:
                if int(t.get("heat_score", 5)) < ELDERLY_WARM_THRESHOLD:
                    continue
                if g.get("wheelchair") and not t.get("is_accessible"):
                    continue
                for other in state.table_guests[t["id"]]:
                    o = state.g_by_id[other]
                    if _is_elderly(o):
                        continue
                    if g.get("wheelchair") and o.get("wheelchair"):
                        # swapping two wheelchairs is fine but less helpful
                        pass
                    if (not g.get("wheelchair")) and o.get("wheelchair"):
                        # don't displace wheelchair user to maybe non-accessible
                        continue
                    victim_pool.append(other)
    if not victim_pool:
        victim_list = [x for x in _all_guest_ids(state.guests) if x != gid]
        rng.shuffle(victim_list)
        victim_pool = victim_list[:50]
    else:
        rng.shuffle(victim_pool)
        victim_pool = victim_pool[:60]

    for other in victim_pool:
        delta = state.delta_swap(gid, other)
        if delta is None:
            continue
        if delta < best_delta:
            best_delta = delta
            best_action = ("swap", other)

    if best_action and best_delta < 0:
        if best_action[0] == "move":
            return state.apply_move(gid, best_action[1])
        else:
            return state.apply_swap(gid, best_action[1])
    return False


def _family_block_move(state: ScoreState, rng: random.Random) -> bool:
    """Try moving all members of a family from one table to another (or swapping blocks)."""
    fam_ids = list(state.fam_table_counts.keys())
    if not fam_ids:
        return False
    fid = rng.choice(fam_ids)
    counts = state.fam_table_counts.get(fid, {})
    src_tables = [tid for tid, c in counts.items() if c > 0]
    if not src_tables:
        return False
    src = rng.choice(src_tables)
    if state.is_pinned_table(src):
        return False
    members = [gid for gid in state.table_guests[src] if state.g_by_id[gid].get("family_id") == fid]
    if not members:
        return False
    dest_candidates = [t["id"] for t in state.tables if t["id"] != src and not state.is_pinned_table(t["id"])]
    rng.shuffle(dest_candidates)
    for dest in dest_candidates[:25]:
        t_dest = state.t_by_id[dest]
        dest_gids = state.table_guests[dest]
        count = len(dest_gids)
        wc = sum(1 for gid in dest_gids if state.g_by_id[gid].get("wheelchair"))
        units = (count - wc) + 2 * wc
        add_count = len(members)
        add_wc = sum(1 for gid in members if state.g_by_id[gid].get("wheelchair"))
        add_units = (add_count - add_wc) + 2 * add_wc
        if count + add_count > int(t_dest.get("seat_capacity", 10)):
            continue
        if units + add_units > int(t_dest.get("space_capacity", 12)):
            continue
        if wc + add_wc > 0 and not t_dest.get("is_accessible"):
            continue
        if wc + add_wc > int(t_dest.get("max_wheelchairs", 2) if t_dest.get("is_accessible") else 0):
            continue
        before = state.total
        moved = []
        success = True
        for gid in list(members):
            d = state.delta_move(gid, dest)
            if d is None:
                success = False
                break
            state.apply_move(gid, dest)
            moved.append(gid)
        after = state.total
        if success and after < before:
            return True
        for gid in reversed(moved):
            state.apply_move(gid, src)
    return False


def simulated_annealing(state: ScoreState, rng: random.Random, time_budget_s: float,
                        max_iters: int = 120000, heavy_repair: bool = False) -> dict[str, Any]:
    start = time.perf_counter()
    best_assignment = dict(state.assignment)
    state._recompute_full()
    best_score = state.total
    best_hard = state.hard

    T0 = 2500.0
    T1 = 1.0
    iters = 0
    accepted = 0
    improved = 0

    guest_ids = _all_guest_ids(state.guests)
    table_ids = [t["id"] for t in state.tables]

    # Determinism: use iteration cap as primary bound; time as safety bound.
    # (time.perf_counter varies across machines/runs and caused flaky results)
    hard_iter_cap = max_iters
    time_check_every = 256

    while iters < hard_iter_cap:
        if (iters % time_check_every) == 0:
            elapsed = time.perf_counter() - start
            if elapsed >= time_budget_s:
                break
            progress = min(1.0, elapsed / max(0.001, time_budget_s))
        else:
            # approximate progress by iters for temperature schedule stability
            progress = min(1.0, iters / max(1, hard_iter_cap))
        temp = T0 * ((T1 / T0) ** progress)

        iters += 1
        r = rng.random()
        move_done = False
        delta = 0
        move_pair = None

        p_repair = 0.35 if heavy_repair else 0.25
        p_block = 0.35

        if r < p_repair:
            before = state.total
            did = _try_targeted_repair(state, rng)
            if did:
                delta = state.total - before
                move_done = True
            else:
                g1, g2 = rng.choice(guest_ids), rng.choice(guest_ids)
                if g1 != g2:
                    d = state.delta_swap(g1, g2)
                    if d is not None:
                        delta = d
                        move_done = "swap"
                        move_pair = (g1, g2)
        elif r < p_repair + p_block:
            before = state.total
            did = _family_block_move(state, rng)
            if did:
                delta = state.total - before
                move_done = True
            else:
                gid = rng.choice(guest_ids)
                tid = rng.choice(table_ids)
                d = state.delta_move(gid, tid)
                if d is not None:
                    delta = d
                    move_done = "move"
                    move_pair = (gid, tid)
        else:
            g1 = rng.choice(guest_ids)
            g2 = rng.choice(guest_ids)
            if g1 != g2:
                d = state.delta_swap(g1, g2)
                if d is not None:
                    delta = d
                    move_done = "swap"
                    move_pair = (g1, g2)

        if not move_done:
            continue

        if move_done is True:
            accepted += 1
            if state.total < best_score:
                state._recompute_full()
                if state.total < best_score:
                    best_score = state.total
                    best_hard = state.hard
                    best_assignment = dict(state.assignment)
                    improved += 1
            continue

        accept = False
        if delta <= 0:
            accept = True
        else:
            if temp > 1e-9:
                prob = math.exp(-delta / temp)
                if rng.random() < prob:
                    accept = True
        if accept:
            if move_done == "swap" and move_pair:
                g1, g2 = move_pair
                state.apply_swap(g1, g2)
            elif move_done == "move" and move_pair:
                gid, tid = move_pair
                state.apply_move(gid, tid)
            accepted += 1
            if state.total < best_score:
                if (accepted % 200) == 0:
                    state._recompute_full()
                if state.total < best_score:
                    best_score = state.total
                    best_assignment = dict(state.assignment)
                    improved += 1

        if (iters % 2000) == 0:
            state._recompute_full()
            if state.total < best_score:
                best_score = state.total
                best_hard = state.hard
                best_assignment = dict(state.assignment)

    # final recompute for best
    state.assignment = dict(best_assignment)
    state.table_guests = {t["id"]: [] for t in state.tables}
    state.fam_table_counts = {}
    for g in state.guests:
        tid = state.assignment.get(g["id"])
        if tid in state.table_guests:
            state.table_guests[tid].append(g["id"])
            fid = g.get("family_id", "_none")
            d = state.fam_table_counts.setdefault(fid, {})
            d[tid] = d.get(tid, 0) + 1
    state._recompute_full()
    return {
        "assignment": dict(state.assignment),
        "score": state.total,
        "hard": state.hard,
        "soft": state.soft,
        "breakdown": dict(state.breakdown),
        "iterations": iters,
        "accepted": accepted,
        "improved": improved,
        "elapsed_s": round(time.perf_counter() - start, 4),
    }
# -------------------- Public solve API --------------------

def solve(venue: dict, guests: list[dict], strategy: str = "sa_multineighborhood",
          seed: int = 42, mode: str = "initial", prev_assignment: dict[str, str] | None = None,
          time_budget_s: float = 1.5) -> dict[str, Any]:
    prev = prev_assignment or {}
    # Work on copies to avoid mutating caller
    venue = deepcopy(venue)
    guests = deepcopy(guests)

    # Ensure table neighbor lists exist
    t_by_id = _build_table_index(venue["tables"])
    for t in venue["tables"]:
        t.setdefault("neighbors", [])
        t.setdefault("is_pinned", False)

    # Validate feasibility first
    feas = validate_feasibility(venue, guests)
    if not feas["ok"]:
        return {
            "ok": False,
            "status": "INFEASIBLE",
            "strategy": strategy,
            "seed": seed,
            "mode": mode,
            "errors": feas["errors"],
            "stats": feas["stats"],
            "assignment": {},
        }

    rng = random.Random(seed)

    # Build initial assignment
    if strategy == "greedy_warmth_first":
        assignment = build_greedy(venue, guests, mode=mode, prev_assignment=prev)
        # small repair pass: try to fix any hard violations by local swaps
        st = ScoreState(venue, guests, assignment, mode, prev)
        st._recompute_full()
        # quick deterministic repair
        repair_rng = random.Random(seed + 1)
        _quick_repair(st, repair_rng, time_budget_s=min(0.4, time_budget_s))
        assignment = dict(st.assignment)
        st._recompute_full()
        result_eval = evaluate_full(venue, guests, assignment, mode=mode, prev_assignment=prev)
        return _package_result(True, "COMPLETED", strategy, seed, mode, venue, guests, assignment, result_eval, prev, {
            "iterations": 0, "accepted": 0, "improved": 0, "elapsed_s": 0.0
        }, feas)

    # SA strategies
    if mode == "incremental" and prev:
        # seed from previous assignment, but ensure all guests present
        assignment = dict(prev)
        # make sure only existing guests
        guest_ids = {g["id"] for g in guests}
        assignment = {gid: tid for gid, tid in assignment.items() if gid in guest_ids and tid in t_by_id}
        # place any unseated (new RSVPs) greedily
        missing = [g for g in guests if g["id"] not in assignment]
        if missing:
            # use greedy to place missing, starting from current assignment
            # build a partial state
            # temporarily place missing with greedy on top
            # easiest: run greedy in incremental mode to fill gaps
            assignment = build_greedy(venue, guests, mode="incremental", prev_assignment=assignment)
    else:
        assignment = build_greedy(venue, guests, mode="initial", prev_assignment=None)

    st = ScoreState(venue, guests, assignment, mode, prev)
    st._recompute_full()

    heavy_repair = strategy == "sa_conflict_repair"
    sa = simulated_annealing(st, rng, time_budget_s=time_budget_s, heavy_repair=heavy_repair)

    # Post-SA targeted repair passes (especially important for incremental heater/rsvp cases)
    st2 = ScoreState(venue, guests, sa["assignment"], mode, prev)
    st2._recompute_full()
    repair_rng = random.Random(seed + 17)
    _quick_repair(st2, repair_rng, time_budget_s=0.2)
    _warmth_repair(st2, repair_rng, time_budget_s=0.6)
    _quick_repair(st2, repair_rng, time_budget_s=0.15)
    _warmth_repair(st2, repair_rng, time_budget_s=0.4)

    sa_eval = evaluate_full(venue, guests, sa["assignment"], mode=mode, prev_assignment=prev)
    post_eval = evaluate_full(venue, guests, st2.assignment, mode=mode, prev_assignment=prev)
    if post_eval["total"] <= sa_eval["total"]:
        assignment = dict(st2.assignment)
        result_eval = post_eval
    else:
        assignment = sa["assignment"]
        result_eval = sa_eval

    # if SA somehow worsened (shouldn't), fall back to greedy
    # (not expected)
    status = "COMPLETED" if result_eval["hard_violations"] == 0 else "COMPLETED_WITH_VIOLATIONS"
    return _package_result(result_eval["hard_violations"] == 0, status, strategy, seed, mode, venue, guests, assignment, result_eval, prev, sa, feas)


def _quick_repair(state: ScoreState, rng: random.Random, time_budget_s: float = 0.3):
    start = time.perf_counter()
    guest_ids = _all_guest_ids(state.guests)
    for _ in range(8000):
        if time.perf_counter() - start > time_budget_s:
            break
        state._recompute_full()
        if state.hard == 0:
            break
        did = _try_targeted_repair(state, rng)
        if did:
            continue
        g1, g2 = rng.choice(guest_ids), rng.choice(guest_ids)
        if g1 == g2:
            continue
        d = state.delta_swap(g1, g2)
        if d is not None and d < 0:
            state.apply_swap(g1, g2)
    state._recompute_full()


def _warmth_repair(state: ScoreState, rng: random.Random, time_budget_s: float = 0.4) -> None:
    """Targeted pass: move/swap elderly out of cold tables into warmer ones when beneficial."""
    start = time.perf_counter()

    def cold_elderly():
        out = []
        for g in state.guests:
            if not _is_elderly(g):
                continue
            tid = state.assignment.get(g["id"])
            if not tid:
                continue
            heat = int(state.t_by_id[tid].get("heat_score", 5))
            if heat < ELDERLY_WARM_THRESHOLD:
                out.append((ELDERLY_WARM_THRESHOLD - heat, heat, g["id"], tid))
        # worst (coldest) first
        out.sort(reverse=True)
        return out

    passes = 0
    improved = True
    while improved and (time.perf_counter() - start) < time_budget_s:
        improved = False
        passes += 1
        candidates = cold_elderly()
        if not candidates:
            break
        for _, cur_heat, gid, cur_tid in candidates:
            if (time.perf_counter() - start) >= time_budget_s:
                break
            g = state.g_by_id[gid]
            best_delta = 0
            best_action = None

            # consider all warmer destinations, even if still below threshold (e.g. 5 -> 7)
            dest_tables = [t for t in state.tables if int(t.get("heat_score", 5)) > cur_heat and t["id"] != cur_tid]
            dest_tables.sort(key=lambda t: (-int(t.get("heat_score", 5)), 1 if t.get("is_reserve") else 0))

            # 1) direct move
            for t in dest_tables:
                tid = t["id"]
                if state.is_pinned_table(tid):
                    continue
                if g.get("wheelchair") and not t.get("is_accessible"):
                    continue
                d = state.delta_move(gid, tid)
                if d is not None and d < best_delta:
                    best_delta = d
                    best_action = ("move", tid)

            # 2) swap with non-elderly (prefer swapping with someone on warmest table)
            for t in dest_tables:
                tid = t["id"]
                if g.get("wheelchair") and not t.get("is_accessible"):
                    continue
                for other in state.table_guests[tid]:
                    o = state.g_by_id[other]
                    if _is_elderly(o):
                        continue
                    if o.get("wheelchair") and not state.t_by_id[cur_tid].get("is_accessible"):
                        continue
                    d = state.delta_swap(gid, other)
                    if d is not None and d < best_delta:
                        best_delta = d
                        best_action = ("swap", other)

            if best_action and best_delta < 0:
                if best_action[0] == "move":
                    ok = state.apply_move(gid, best_action[1])
                else:
                    ok = state.apply_swap(gid, best_action[1])
                if ok:
                    improved = True
        if passes > 10:
            break
    state._recompute_full()


def _package_result(ok: bool, status: str, strategy: str, seed: int, mode: str,
                    venue: dict, guests: list[dict], assignment: dict[str, str],
                    ev: dict[str, Any], prev: dict[str, str], sa: dict[str, Any],
                    feas: dict[str, Any]) -> dict[str, Any]:
    tables = venue["tables"]
    t_by_id = _build_table_index(tables)
    # build per-table summary
    table_summary = {}
    for t in tables:
        tid = t["id"]
        gids = [g["id"] for g in guests if assignment.get(g["id"]) == tid]
        g_by_id = {g["id"]: g for g in guests}
        wc = sum(1 for gid in gids if g_by_id[gid].get("wheelchair"))
        table_summary[tid] = {
            "count": len(gids),
            "wheelchairs": wc,
            "guest_ids": gids,
            "heat_score": t.get("heat_score"),
            "is_reserve": t.get("is_reserve"),
            "is_accessible": t.get("is_accessible"),
        }

    # warmth score (% of elderly seated at heat >= 8)
    elderly = [g for g in guests if _is_elderly(g)]
    warm_ok = 0
    for g in elderly:
        tid = assignment.get(g["id"])
        if tid and tid in t_by_id and int(t_by_id[tid].get("heat_score", 0)) >= ELDERLY_WARM_THRESHOLD:
            warm_ok += 1
    warmth_pct = round((warm_ok / len(elderly) * 100.0), 1) if elderly else 100.0

    # conflicts count (hard rival violations)
    rival_same = ev["breakdown"].get("rival_same_table", 0) // HARD
    rival_adj = ev["breakdown"].get("rival_adjacent", 0) // ADJACENT_RIVAL
    hard_conflicts = int(rival_same + rival_adj)

    # moved count
    moved = 0
    if prev:
        for g in guests:
            gid = g["id"]
            p = prev.get(gid)
            c = assignment.get(gid)
            if p and c and p != c:
                moved += 1

    return {
        "ok": ok,
        "status": status,
        "strategy": strategy,
        "seed": seed,
        "mode": mode,
        "assignment": assignment,
        "score": ev["total"],
        "hard": ev["hard"],
        "soft": ev["soft"],
        "hard_violations": ev["hard_violations"],
        "hard_conflicts": hard_conflicts,
        "breakdown": ev["breakdown"],
        "warmth_pct": warmth_pct,
        "moved_count": moved,
        "table_summary": table_summary,
        "feasibility": feas,
        "runtime": {
            "iterations": sa.get("iterations", 0),
            "accepted": sa.get("accepted", 0),
            "improved": sa.get("improved", 0),
            "elapsed_s": sa.get("elapsed_s", 0.0),
        },
    }


def compute_diff(prev_assignment: dict[str, str], new_assignment: dict[str, str],
                 guests: list[dict], venue: dict) -> dict[str, Any]:
    prev = prev_assignment or {}
    new = new_assignment or {}
    t_by_id = _build_table_index(venue.get("tables", []))
    g_by_id = {g["id"]: g for g in guests}

    moved: list[dict[str, Any]] = []
    newly_seated: list[dict[str, Any]] = []
    unchanged = 0

    for g in guests:
        gid = g["id"]
        p = prev.get(gid)
        n = new.get(gid)
        if p and n and p == n:
            unchanged += 1
        elif p and n and p != n:
            moved.append({
                "guest_id": gid,
                "name": g.get("name"),
                "family_id": g.get("family_id"),
                "from": p,
                "to": n,
                "age_group": g.get("age_group"),
                "wheelchair": g.get("wheelchair"),
            })
        elif (not p) and n:
            newly_seated.append({
                "guest_id": gid,
                "name": g.get("name"),
                "family_id": g.get("family_id"),
                "to": n,
                "age_group": g.get("age_group"),
                "wheelchair": g.get("wheelchair"),
            })

    # Group moved by family for human-readable reasons
    reasons: list[str] = []
    # Newly seated summary
    if newly_seated:
        by_fam: dict[str, list[dict]] = {}
        for m in newly_seated:
            by_fam.setdefault(m["family_id"], []).append(m)
        for fid, members in by_fam.items():
            names = [m["name"] for m in members[:3]]
            more = f" (+{len(members)-3} more)" if len(members) > 3 else ""
            # find target tables
            tables_used = sorted({m["to"] for m in members})
            elderly = sum(1 for m in members if m.get("age_group") == "elderly")
            wc = sum(1 for m in members if m.get("wheelchair"))
            bits = []
            if elderly: bits.append(f"{elderly} elderly")
            if wc: bits.append(f"{wc} wheelchair")
            detail = f" ({', '.join(bits)})" if bits else ""
            heat_note = ""
            # mention heat of primary table
            if tables_used:
                t = t_by_id.get(tables_used[0])
                if t:
                    heat_note = f" near warm zone (heat {t.get('heat_score')})" if int(t.get('heat_score',0)) >= 8 else f" at {tables_used[0]}"
            reasons.append(
                f"Seated {len(members)} new guests from {fid}{detail} at {', '.join(tables_used)}{heat_note}."
            )

    # Moved summary
    if moved:
        by_family: dict[str, list[dict]] = {}
        for m in moved:
            by_family.setdefault(m["family_id"], []).append(m)
        # create compact reasons (max 6)
        for fid, members in list(by_family.items())[:6]:
            from_tables = sorted({m["from"] for m in members})
            to_tables = sorted({m["to"] for m in members})
            elders = sum(1 for m in members if m.get("age_group") == "elderly")
            if elders > 0:
                reasons.append(
                    f"Moved {len(members)} guests of {fid} ({elders} elderly) from {', '.join(from_tables)} to {', '.join(to_tables)} to keep them warmer / resolve constraints."
                )
            else:
                reasons.append(
                    f"Moved {len(members)} guests of {fid} from {', '.join(from_tables)} to {', '.join(to_tables)} to make room and preserve family grouping."
                )
        remaining = len(by_family) - 6
        if remaining > 0:
            reasons.append(f"...and {remaining} more family group adjustments.")

    if not moved and not newly_seated:
        reasons.append("No guest movements; layout unchanged.")

    return {
        "unchanged_count": unchanged,
        "moved_count": len(moved),
        "newly_seated_count": len(newly_seated),
        "moved": moved,
        "newly_seated": newly_seated,
        "reasons": reasons,
    }
