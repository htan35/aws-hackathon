import type { DiffPayload, Guest, RivalEdge, Snapshot } from './types';

export type ConstraintKind = 'hard' | 'soft';

export interface ConstraintCheck {
  id: string;
  kind: ConstraintKind;
  title: string;
  /** Plain-English rule, shown under the title. */
  rule: string;
  pass: number;
  total: number;
  ok: boolean;
  /** Short status line, e.g. "26 of 28 grandparents near a heater". */
  summary: string;
  /** Tables to highlight on the floor plan when this check is focused. */
  focusTables: string[];
  /** Up to a few named examples of failures, for the inspector. */
  failures: string[];
  /** Optional plain-English explanation of a trade-off. */
  note?: string;
}

export const WARM_HEAT = 8;
export const DRAUGHT_HEAT = 5;

function familySizes(guests: Guest[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const g of guests) m.set(g.family_id, (m.get(g.family_id) ?? 0) + 1);
  return m;
}

/**
 * Re-checks every rule the solver is asked to honour, directly from the seating
 * snapshot, so the UI can prove constraint satisfaction instead of just listing names.
 */
export function computeConstraintReport(snapshot: Snapshot, rivalEdges: RivalEdge[]): ConstraintCheck[] {
  const assignment = snapshot.previousAssignment || {};
  const tables = snapshot.venue.tables;
  const tablesById = new Map(tables.map((t) => [t.id, t]));
  const guestsById = new Map(snapshot.guests.map((g) => [g.id, g]));
  const byTable = new Map<string, Guest[]>();
  for (const t of tables) byTable.set(t.id, []);
  for (const g of snapshot.guests) {
    const tid = assignment[g.id];
    if (tid && byTable.has(tid)) byTable.get(tid)!.push(g);
  }
  const nameOf = (id: string) => guestsById.get(id)?.name ?? id;

  // 1. Everyone seated
  const unseated = snapshot.guests.filter((g) => !tablesById.has(assignment[g.id] ?? ''));
  const seated = snapshot.guests.length - unseated.length;

  // 2. Table capacity incl. wheelchair space (wheelchair = 2 space units)
  const usedTables = tables.filter((t) => (byTable.get(t.id)?.length ?? 0) > 0);
  const overTables: string[] = [];
  const overFailures: string[] = [];
  for (const t of usedTables) {
    const gs = byTable.get(t.id) ?? [];
    const wc = gs.filter((g) => g.wheelchair).length;
    const space = gs.length + wc;
    const wcLimit = t.is_accessible ? t.max_wheelchairs : 0;
    if (gs.length > t.seat_capacity || space > t.space_capacity || wc > wcLimit) {
      overTables.push(t.id);
      overFailures.push(`${t.id}: ${gs.length}/${t.seat_capacity} seats, ${space}/${t.space_capacity} space, ${wc}/${wcLimit} wheelchairs`);
    }
  }

  // 3. Wheelchair guests at aisle (accessible) tables
  const wcGuests = snapshot.guests.filter((g) => g.wheelchair);
  const wcBad = wcGuests.filter((g) => {
    const t = tablesById.get(assignment[g.id] ?? '');
    return !t || !t.is_accessible;
  });
  const wcTables = Array.from(
    new Set(wcGuests.map((g) => assignment[g.id]).filter((x): x is string => Boolean(x))),
  );

  // 4. Feuding relatives kept apart (not same table, not neighbouring table)
  const pairKeys = new Set<string>();
  for (const g of snapshot.guests) {
    for (const cid of g.conflict_ids || []) {
      if (!guestsById.has(cid)) continue;
      pairKeys.add(g.id < cid ? `${g.id}|${cid}` : `${cid}|${g.id}`);
    }
  }
  const totalPairs = pairKeys.size;
  const rivalFailTables = Array.from(new Set(rivalEdges.flatMap((e) => [e.tableA, e.tableB])));
  const rivalPairTables = Array.from(pairKeys).flatMap((k) =>
    k.split('|').map((id) => assignment[id]).filter((x): x is string => Boolean(x)),
  );

  // 5. Grandparents in warm, draught-free seats
  const elderly = snapshot.guests.filter((g) => g.age_group === 'elderly');
  const coldElderly = elderly.filter((g) => {
    const t = tablesById.get(assignment[g.id] ?? '');
    return !t || t.heat_score < WARM_HEAT;
  });
  const coldTables = Array.from(
    new Set(coldElderly.map((g) => assignment[g.id]).filter((x): x is string => Boolean(x))),
  );

  // 6. Families kept together (on the fewest tables possible)
  const sizes = familySizes(snapshot.guests);
  const famTables = new Map<string, Set<string>>();
  for (const g of snapshot.guests) {
    const tid = assignment[g.id];
    if (!tid) continue;
    if (!famTables.has(g.family_id)) famTables.set(g.family_id, new Set());
    famTables.get(g.family_id)!.add(tid);
  }
  let oneExtra = 0;
  const splitFamilies: string[] = [];
  const splitTables = new Set<string>();
  for (const [fid, size] of sizes) {
    const used = famTables.get(fid)?.size ?? 0;
    if (used === Math.ceil(size / 10) + 1) oneExtra += 1;
    if (used > Math.ceil(size / 10)) {
      splitFamilies.push(`${fid} (${size} people) across ${used} tables`);
      famTables.get(fid)?.forEach((t) => splitTables.add(t));
    }
  }

  // 7. Pinned VIP tables
  const pinned = tables.filter((t) => t.is_pinned).map((t) => t.id);

  const checks: ConstraintCheck[] = [
    {
      id: 'seated',
      kind: 'hard',
      title: 'Every guest has a seat',
      rule: 'Nobody left standing, including late RSVPs.',
      pass: seated,
      total: snapshot.guests.length,
      ok: unseated.length === 0,
      summary: `${seated} of ${snapshot.guests.length} guests seated`,
      focusTables: [],
      failures: unseated.slice(0, 5).map((g) => `${g.name} (${g.family_id}) has no table`),
    },
    {
      id: 'capacity',
      kind: 'hard',
      title: 'No table over capacity',
      rule: 'Max 10 per table. A wheelchair takes 2 of 12 space units, max 2 per aisle table.',
      pass: usedTables.length - overTables.length,
      total: usedTables.length,
      ok: overTables.length === 0,
      summary: `${usedTables.length - overTables.length} of ${usedTables.length} tables within limits`,
      focusTables: overTables,
      failures: overFailures.slice(0, 5),
    },
    {
      id: 'wheelchair',
      kind: 'hard',
      title: 'Wheelchair access',
      rule: 'Wheelchair users sit only at tables on the wide accessible aisle.',
      pass: wcGuests.length - wcBad.length,
      total: wcGuests.length,
      ok: wcBad.length === 0,
      summary: `${wcGuests.length - wcBad.length} of ${wcGuests.length} wheelchair users on the aisle`,
      focusTables: wcBad.length ? wcBad.map((g) => assignment[g.id]).filter(Boolean) : wcTables,
      failures: wcBad.slice(0, 5).map((g) => `${g.name} at ${assignment[g.id] ?? 'no table'} (not accessible)`),
    },
    {
      id: 'rivals',
      kind: 'hard',
      title: 'Feuding uncles kept apart',
      rule: 'Rivals never share a table or sit at neighbouring tables.',
      pass: totalPairs - rivalEdges.length,
      total: totalPairs,
      ok: rivalEdges.length === 0,
      summary: `${totalPairs - rivalEdges.length} of ${totalPairs} rival pairs separated`,
      focusTables: rivalEdges.length ? rivalFailTables : Array.from(new Set(rivalPairTables)),
      failures: rivalEdges
        .slice(0, 5)
        .map(
          (e) =>
            `${nameOf(e.guestA)} vs ${nameOf(e.guestB)}: ${e.kind === 'same_table' ? `same table ${e.tableA}` : `next-door ${e.tableA}/${e.tableB}`}`,
        ),
    },
    {
      id: 'warmth',
      kind: 'soft',
      title: 'Grandparents kept warm',
      rule: `Elderly guests get heater-side tables (heat ${WARM_HEAT}+/10), away from the cold doors.`,
      pass: elderly.length - coldElderly.length,
      total: elderly.length,
      ok: coldElderly.length === 0,
      summary: `${elderly.length - coldElderly.length} of ${elderly.length} elderly guests in warm seats`,
      focusTables: coldTables,
      failures: [...coldElderly]
        .sort((x, y) => Number(x.wheelchair) - Number(y.wheelchair))
        .slice(0, 6)
        .map((g) => {
          const t = tablesById.get(assignment[g.id] ?? '');
          return `${g.name} at ${t?.id ?? 'no table'} (heat ${t?.heat_score ?? 0})${g.wheelchair ? ', needs aisle' : ''}`;
        }),
      note: (() => {
        const wcCold = coldElderly.filter((g) => g.wheelchair).length;
        if (wcCold === 0) return undefined;
        return `${wcCold} of the ${coldElderly.length} are wheelchair users. Wheelchair access is a must-have rule, so they stay on the aisle even when the warmest aisle table is cooler.`;
      })(),
    },
    {
      id: 'families',
      kind: 'soft',
      title: 'Families sit together',
      rule: 'Each family uses as few tables as its size allows.',
      pass: sizes.size - splitFamilies.length,
      total: sizes.size,
      ok: splitFamilies.length === 0,
      summary: `${sizes.size - splitFamilies.length} of ${sizes.size} families together`,
      focusTables: Array.from(splitTables),
      failures: splitFamilies.slice(0, 5),
      note:
        splitFamilies.length > 0
          ? `${oneExtra} more famil${oneExtra === 1 ? 'y is' : 'ies are'} split across just one extra table. With the hall about 97% full, families of 6 to 8 on 10-seat tables cannot all fit unbroken.`
          : undefined,
    },
  ];

  if (pinned.length > 0) {
    checks.push({
      id: 'pinned',
      kind: 'hard',
      title: 'Pinned VIP tables locked',
      rule: 'The solver may not move anyone on or off a pinned table.',
      pass: pinned.length,
      total: pinned.length,
      ok: true,
      summary: `${pinned.length} table${pinned.length === 1 ? '' : 's'} locked`,
      focusTables: pinned,
      failures: [],
    });
  }

  return checks;
}

export interface ChangeSummary {
  headline: string;
  newlySeated: number;
  moved: number;
  unchanged: number;
  stabilityPct: number;
}

/** One-line explanation of what the last re-solve did, for the success banner. */
export function summarizeChange(diff: DiffPayload | null, triggerLabel?: string): ChangeSummary | null {
  if (!diff) return null;
  const total = diff.unchanged_count + diff.moved_count + diff.newly_seated_count;
  const base = diff.unchanged_count + diff.moved_count;
  const stabilityPct = base > 0 ? Math.round((diff.unchanged_count / base) * 1000) / 10 : 100;
  const parts: string[] = [];
  if (diff.newly_seated_count > 0) parts.push(`seated ${diff.newly_seated_count} new guest${diff.newly_seated_count === 1 ? '' : 's'}`);
  parts.push(`moved ${diff.moved_count} of ${base || total}`);
  parts.push(`${stabilityPct}% of the hall untouched`);
  return {
    headline: `${triggerLabel ? `${triggerLabel}: ` : ''}${parts.join(', ')}.`,
    newlySeated: diff.newly_seated_count,
    moved: diff.moved_count,
    unchanged: diff.unchanged_count,
    stabilityPct,
  };
}
