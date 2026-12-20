"""
Deterministic seeded generator for 400 Indian wedding guests + chaos mutations.
Pure stdlib only.
"""
from __future__ import annotations

import random
from copy import deepcopy
from typing import Any

# Name pools (Indian)
ELDERLY_MALE = ["Dada Harish", "Dada Ramesh", "Nana Suresh", "Tau Omprakash", "Baba Krishan", "Nana Vinod", "Dada Mahesh", "Tau Baldev"]
ELDERLY_FEMALE = ["Dadi Kamla", "Dadi Shanti", "Nani Lata", "Tai Savitri", "Bua Pushpa", "Nani Usha", "Dadi Raj", "Tai Kamini"]
MALE = ["Amit", "Rohit", "Vikas", "Sanjay", "Rahul", "Anil", "Deepak", "Manoj", "Arjun", "Karan", "Vivek", "Nitin", "Pankaj", "Sumit", "Gaurav", "Ravi", "Sandeep", "Ajay", "Raj", "Mohit"]
FEMALE = ["Sunita", "Pooja", "Neha", "Ritu", "Kavita", "Anita", "Priya", "Seema", "Meena", "Nisha", "Asha", "Shalini", "Komal", "Radhika", "Sapna", "Divya", "Jyoti", "Sneha", "Kiran", "Rekha"]
SURNAMES = ["Sharma", "Verma", "Gupta", "Singh", "Agarwal", "Jain", "Mehta", "Kapoor", "Malhotra", "Bansal", "Khanna", "Chopra", "Arora", "Saxena", "Yadav", "Mishra", "Joshi", "Tiwari", "Pandey", "Goyal",
            "Chauhan", "Reddy", "Nair", "Iyer", "Kulkarni", "Desai", "Patel", "Shah", "Bhatt", "Trivedi", "Dubey", "Sethi", "Bhatia", "Gill", "Sandhu", "Kaur", "Dhillon", "Sodhi", "Luthra", "Sarin",
            "Mathur", "Srivastava", "Rastogi", "Goel", "Mittal", "Bajaj", "Ahuja", "Kohli", "Oberoi", "Tandon", "Anand", "Grover", "Juneja", "Wadhwa", "Puri", "Sehgal", "Chawla", "Khullar", "Madaan", "Duggal",
            "Bedi", "Sibal", "Talwar", "Bhalla"]


def _make_guest(gid: str, name: str, family_id: str, age_group: str, wheelchair: bool, is_vip: bool = False) -> dict[str, Any]:
    return {
        "id": gid,
        "name": name,
        "family_id": family_id,
        "age_group": age_group,  # 'elderly' | 'adult' | 'child'
        "wheelchair": bool(wheelchair),
        "is_vip": bool(is_vip),
        "conflict_ids": [],
    }


def generate_guests(seed: int = 2026) -> list[dict[str, Any]]:
    """Generate exactly 400 guests across ~65 families.

    Distribution (deterministic):
    - 400 total
    - 28 elderly (>=1 per several families, includes some wheelchair users)
    - 12 wheelchair users total (all elderly or adult, none child), placed in accessible-friendly families
    - 10 symmetric rival pairs across different families (20 guests involved)
    - 1 VIP family (bride/groom parents) marked is_vip
    - Family sizes range 4-8, summing to 400
    """
    rng = random.Random(seed)

    # Build family sizes summing to 400 across 65 families.
    # Start with base 6 each = 390, then distribute +10.
    family_sizes = [6] * 65
    for i in range(10):
        family_sizes[i] += 1  # 10 families of 7, rest 6 => total 400
    # Shuffle sizes deterministically but keep stable by seed
    rng.shuffle(family_sizes)
    # Ensure first family is VIP and size 6 (bride/groom parents family)
    # and a few specific sizes for realism
    family_sizes[0] = 6

    families: list[dict[str, Any]] = []
    for i, size in enumerate(family_sizes):
        fid = f"F{i+1:02d}"
        surname = SURNAMES[i % len(SURNAMES)]
        families.append({"id": fid, "surname": surname, "size": size})

    # Adjust to exact 400 just in case
    total = sum(f["size"] for f in families)
    if total != 400:
        # fix by tweaking last family
        families[-1]["size"] += (400 - total)
    assert sum(f["size"] for f in families) == 400

    guests: list[dict[str, Any]] = []
    gid_num = 1

    # Pre-decide which global guest indices (within generation order) become elderly/wheelchair.
    # We'll assign attributes per family.
    # Plan: 28 elderly total, 12 wheelchair total.
    # Wheelchair users: 8 elderly + 4 adult = 12. All must be in families that can sit at accessible tables (no constraint on family, but fine).
    # Distribute elderly across families: first 28 families get 1 elderly each.
    elderly_family_ids = {f["id"] for f in families[:28]}
    # Wheelchair: pick 12 specific slots (8 among elderly families, 4 among non-elderly families but as adults)
    wheelchair_elderly_families = [f["id"] for f in families[:8]]  # elderly + wheelchair
    wheelchair_adult_families = [f["id"] for f in families[30:34]]  # adult + wheelchair

    vip_family_id = families[0]["id"]  # F01

    for fam in families:
        fid = fam["id"]
        surname = fam["surname"]
        size = fam["size"]
        # Determine composition for this family
        remaining = size
        members: list[dict[str, Any]] = []

        # 1 elderly if in elderly_family_ids
        has_elderly = fid in elderly_family_ids
        elderly_is_wc = fid in wheelchair_elderly_families
        adult_wc = 1 if fid in wheelchair_adult_families else 0

        if has_elderly:
            # pick name
            if len(members) % 2 == 0:
                name = f"{rng.choice(ELDERLY_MALE)} {surname}"
            else:
                name = f"{rng.choice(ELDERLY_FEMALE)} {surname}"
            # make some female names
            if rng.random() < 0.5:
                name = f"{rng.choice(ELDERLY_FEMALE)} {surname}"
            else:
                name = f"{rng.choice(ELDERLY_MALE)} {surname}"
            members.append(("elderly", elderly_is_wc))
            remaining -= 1

        # adult wheelchair(s)
        for _ in range(adult_wc):
            if remaining <= 0:
                break
            members.append(("adult", True))
            remaining -= 1

        # Ensure at least 2 adults in every family (for realism) if possible
        adults_to_add = min(remaining, max(2, remaining - 1))
        # but keep 0-2 children
        num_children = 0
        if remaining >= 4:
            num_children = rng.choice([1, 2])
        elif remaining == 3:
            num_children = rng.choice([0, 1])
        num_adults = remaining - num_children
        for _ in range(num_adults):
            members.append(("adult", False))
        for _ in range(num_children):
            members.append(("child", False))

        # Safety: if we somehow mismatched size, pad/trim
        while len(members) < size:
            members.append(("adult", False))
        if len(members) > size:
            # trim from non-elderly/non-wheelchair end
            for i in range(len(members) - 1, -1, -1):
                if len(members) == size:
                    break
                ag, wc = members[i]
                if ag != "elderly" and not wc:
                    members.pop(i)
            while len(members) > size:
                members.pop()

        # Create guest objects
        # Shuffle member order slightly for realism but deterministic
        # Keep elderly first for readability
        members.sort(key=lambda m: (0 if m[0] == "elderly" else (1 if m[0] == "adult" else 2), 0 if m[1] else 1))

        for idx, (age_group, wc) in enumerate(members):
            if age_group == "elderly":
                base = rng.choice(ELDERLY_MALE if rng.random() < 0.5 else ELDERLY_FEMALE)
            elif age_group == "child":
                base = rng.choice(MALE + FEMALE)
            else:
                base = rng.choice(MALE if rng.random() < 0.5 else FEMALE)
            name = f"{base} {surname}"
            is_vip = (fid == vip_family_id and idx < 2)  # bride/groom parents (2 VIPs)
            guests.append(_make_guest(
                gid=f"G{gid_num:03d}",
                name=name,
                family_id=fid,
                age_group=age_group,
                wheelchair=wc,
                is_vip=is_vip,
            ))
            gid_num += 1

    # Trim/pad to exact 400 (should already be exact)
    assert len(guests) == 400, f"Expected 400 guests, got {len(guests)}"

    # Fix counts precisely: ensure exactly 28 elderly and exactly 12 wheelchair.
    elderly_idxs = [i for i, g in enumerate(guests) if g["age_group"] == "elderly"]
    wc_idxs = [i for i, g in enumerate(guests) if g["wheelchair"]]

    # Adjust elderly count
    if len(elderly_idxs) > 28:
        # demote some elderly (non-wheelchair, non-vip) to adult
        for i in elderly_idxs:
            if len([j for j, g in enumerate(guests) if g["age_group"] == "elderly"]) <= 28:
                break
            g = guests[i]
            if not g["wheelchair"] and not g["is_vip"]:
                g["age_group"] = "adult"
    elif len(elderly_idxs) < 28:
        for i, g in enumerate(guests):
            if len([j for j, x in enumerate(guests) if x["age_group"] == "elderly"]) >= 28:
                break
            if g["age_group"] == "adult" and not g["wheelchair"] and not g["is_vip"]:
                g["age_group"] = "elderly"
                # give elderly-style name prefix
                surname = g["name"].split()[-1]
                g["name"] = f"{rng.choice(ELDERLY_MALE + ELDERLY_FEMALE)} {surname}"

    # Adjust wheelchair count
    wc_idxs = [i for i, g in enumerate(guests) if g["wheelchair"]]
    if len(wc_idxs) > 12:
        for i in wc_idxs:
            if len([j for j, g in enumerate(guests) if g["wheelchair"]]) <= 12:
                break
            guests[i]["wheelchair"] = False
    elif len(wc_idxs) < 12:
        for i, g in enumerate(guests):
            if len([j for j, x in enumerate(guests) if x["wheelchair"]]) >= 12:
                break
            if not g["wheelchair"] and g["age_group"] in ("adult", "elderly") and not g["is_vip"]:
                g["wheelchair"] = True

    # Final validation of counts
    n_elderly = sum(1 for g in guests if g["age_group"] == "elderly")
    n_wc = sum(1 for g in guests if g["wheelchair"])
    n_vip = sum(1 for g in guests if g["is_vip"])
    assert n_elderly == 28, f"elderly count {n_elderly}"
    assert n_wc == 12, f"wheelchair count {n_wc}"
    assert n_vip >= 2, f"vip count {n_vip}"
    assert len(guests) == 400

    # Assign 10 symmetric rival pairs across different families.
    # Pick 20 guests from different families (adults preferred) to be rivals.
    # Avoid VIPs and avoid wheelchair users for simplicity/stability.
    candidates_by_family: dict[str, list[str]] = {}
    for g in guests:
        if g["is_vip"] or g["wheelchair"] or g["age_group"] == "child":
            continue
        candidates_by_family.setdefault(g["family_id"], []).append(g["id"])
    # pick one candidate per family from 20 different families
    fam_ids = sorted(candidates_by_family.keys())
    rng.shuffle(fam_ids)
    chosen: list[str] = []
    for fid in fam_ids:
        chosen.append(candidates_by_family[fid][0])
        if len(chosen) >= 20:
            break
    assert len(chosen) >= 20
    chosen = chosen[:20]
    rng.shuffle(chosen)
    pairs = [(chosen[i], chosen[i + 1]) for i in range(0, 20, 2)]
    # apply symmetric conflicts
    guest_by_id = {g["id"]: g for g in guests}
    for a, b in pairs:
        ga, gb = guest_by_id[a], guest_by_id[b]
        assert ga["family_id"] != gb["family_id"], "rivals must be across families"
        if b not in ga["conflict_ids"]:
            ga["conflict_ids"].append(b)
        if a not in gb["conflict_ids"]:
            gb["conflict_ids"].append(a)

    # Safety check: no same-family rivals
    for g in guests:
        for cid in g["conflict_ids"]:
            other = guest_by_id.get(cid)
            if other:
                assert other["family_id"] != g["family_id"], f"same-family rival: {g['id']} {cid}"

    # Sort conflict ids for determinism
    for g in guests:
        g["conflict_ids"] = sorted(set(g["conflict_ids"]))

    return guests


def get_verma_rsvp_guests() -> list[dict[str, Any]]:
    """+8 Verma family: 2 elderly (non-wheelchair), 1 adult wheelchair user, 5 other adults. No conflicts.
    Total 8 guests = 2 elderly + 1 wheelchair + 5 adults (wheelchair is a separate person).
    """
    return [
        _make_guest("G401", "Dada Mohan Verma", "F66_VERMA_RSVP", "elderly", False, False),
        _make_guest("G402", "Dadi Sushila Verma", "F66_VERMA_RSVP", "elderly", False, False),
        _make_guest("G403", "Rakesh Verma", "F66_VERMA_RSVP", "adult", True, False),   # wheelchair
        _make_guest("G404", "Sunil Verma", "F66_VERMA_RSVP", "adult", False, False),
        _make_guest("G405", "Anju Verma", "F66_VERMA_RSVP", "adult", False, False),
        _make_guest("G406", "Pankaj Verma", "F66_VERMA_RSVP", "adult", False, False),
        _make_guest("G407", "Neetu Verma", "F66_VERMA_RSVP", "adult", False, False),
        _make_guest("G408", "Vimal Verma", "F66_VERMA_RSVP", "adult", False, False),
    ]


def apply_mutation(snapshot: dict[str, Any], mutation: dict[str, Any]) -> dict[str, Any]:
    """Apply a chaos mutation to a snapshot (venue+guests+conflicts) and return new snapshot.
    Mutations:
      - rsvp_verma: add 8 Verma guests
      - heater_failure: set heater_A.active False and recompute heat
      - uncle_feud: add a symmetric conflict between two seated adults from different families
    """
    from .physics import recompute_heat_in_place

    snap = deepcopy(snapshot)
    mtype = (mutation or {}).get("type")
    payload = (mutation or {}).get("payload") or {}

    if mtype == "rsvp_verma":
        existing = {g["id"] for g in snap["guests"]}
        new_guests = get_verma_rsvp_guests()
        for g in new_guests:
            if g["id"] not in existing:
                snap["guests"].append(g)
        # also append to conflicts list structure if present
        snap.setdefault("mutations", []).append({"type": "rsvp_verma", "added": [g["id"] for g in new_guests]})

    elif mtype == "heater_failure":
        heater_id = payload.get("heater_id", "heater_A")
        heaters = snap["venue"]["heaters"]
        if heater_id in heaters:
            heaters[heater_id]["active"] = False
        recompute_heat_in_place(snap["venue"]["tables"], heaters)
        snap.setdefault("mutations", []).append({"type": "heater_failure", "heater_id": heater_id})

    elif mtype == "uncle_feud":
        # Add a conflict between two specific guests if provided, else pick two adults
        # from different families who are currently assigned to same or adjacent tables.
        a = payload.get("guest_a")
        b = payload.get("guest_b")
        guests = snap["guests"]
        by_id = {g["id"]: g for g in guests}
        if not a or not b or a not in by_id or b not in by_id:
            # pick deterministically: first two adults from different families, non-vip, no existing conflict
            adults = [g for g in guests if g["age_group"] == "adult" and not g["is_vip"] and not g["wheelchair"]]
            pick = None
            for i in range(len(adults)):
                for j in range(i + 1, len(adults)):
                    ga, gb = adults[i], adults[j]
                    if ga["family_id"] == gb["family_id"]:
                        continue
                    if gb["id"] in ga.get("conflict_ids", []):
                        continue
                    pick = (ga["id"], gb["id"])
                    break
                if pick:
                    break
            if pick:
                a, b = pick
        if a and b and a in by_id and b in by_id:
            ga, gb = by_id[a], by_id[b]
            if ga["family_id"] != gb["family_id"]:
                if b not in ga["conflict_ids"]:
                    ga["conflict_ids"].append(b)
                if a not in gb["conflict_ids"]:
                    gb["conflict_ids"].append(a)
                ga["conflict_ids"] = sorted(set(ga["conflict_ids"]))
                gb["conflict_ids"] = sorted(set(gb["conflict_ids"]))
                snap.setdefault("mutations", []).append({"type": "uncle_feud", "guest_a": a, "guest_b": b})
    else:
        # unknown mutation: no-op but record
        snap.setdefault("mutations", []).append({"type": mtype or "none"})

    return snap


def build_initial_snapshot(seed: int = 2026, heaters_state: dict[str, Any] | None = None) -> dict[str, Any]:
    from .physics import venue_state
    venue = venue_state(heaters_state)
    guests = generate_guests(seed=seed)
    # Build a conflicts summary list (pairs) for convenience
    seen = set()
    conflicts = []
    by_id = {g["id"]: g for g in guests}
    for g in guests:
        for cid in g.get("conflict_ids", []):
            if cid not in by_id:
                continue
            key = tuple(sorted((g["id"], cid)))
            if key in seen:
                continue
            seen.add(key)
            conflicts.append({"a": key[0], "b": key[1], "type": "rival"})
    return {
        "version": 1,
        "venue": venue,
        "guests": guests,
        "conflicts": conflicts,
        "previousAssignment": {},
        "pinnedTableIds": [],
    }
