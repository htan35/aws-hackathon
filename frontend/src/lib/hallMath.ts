import type { DiffPayload, EvaluationResult, Guest, RivalEdge, Snapshot, TableInfo } from './types';

export interface TableStats {
  table: TableInfo;
  guests: Guest[];
  count: number;
  elderlyCount: number;
  wheelchairCount: number;
  spaceUnits: number;
  hasConflict: boolean;
  isModified: boolean;
}

export interface HallMetrics {
  seatedCount: number;
  totalGuests: number;
  warmthPct: number;
  elderlyTotal: number;
  elderlyWarm: number;
  hardConflicts: number;
  hardViolations: number;
  movedCount: number;
  newlySeatedCount: number;
}

export function computeRivalEdgesClient(snapshot: Snapshot): RivalEdge[] {
  const assignment = snapshot.previousAssignment || {};
  const tablesById = new Map(snapshot.venue.tables.map((t) => [t.id, t]));
  const neighborsById = new Map(snapshot.venue.tables.map((t) => [t.id, new Set(t.neighbors)]));
  const seen = new Set<string>();
  const edges: RivalEdge[] = [];

  for (const g of snapshot.guests) {
    const tidA = assignment[g.id];
    if (!tidA || !tablesById.has(tidA)) continue;
    for (const cid of g.conflict_ids || []) {
      const tidB = assignment[cid];
      if (!tidB || !tablesById.has(tidB)) continue;
      const [a, b] = g.id < cid ? [g.id, cid] : [cid, g.id];
      const key = `${a}|${b}`;
      if (seen.has(key)) continue;

      if (tidA === tidB) {
        seen.add(key);
        edges.push({ guestA: a, guestB: b, tableA: tidA, tableB: tidB, kind: 'same_table' });
      } else if (neighborsById.get(tidA)?.has(tidB)) {
        seen.add(key);
        edges.push({ guestA: a, guestB: b, tableA: tidA, tableB: tidB, kind: 'adjacent_table' });
      }
    }
  }
  return edges;
}

export function getChangedTableIds(diff: DiffPayload | null): Set<string> {
  const changed = new Set<string>();
  if (!diff) return changed;
  for (const m of diff.moved || []) {
    if (m.from) changed.add(m.from);
    if (m.to) changed.add(m.to);
  }
  for (const n of diff.newly_seated || []) {
    if (n.to) changed.add(n.to);
  }
  return changed;
}

export function buildTableStatsMap(
  snapshot: Snapshot,
  rivalEdges: RivalEdge[],
  changedTables: Set<string>,
): Map<string, TableStats> {
  const assignment = snapshot.previousAssignment || {};
  const guestsByTable = new Map<string, Guest[]>();
  for (const t of snapshot.venue.tables) {
    guestsByTable.set(t.id, []);
  }
  for (const g of snapshot.guests) {
    const tid = assignment[g.id];
    if (tid && guestsByTable.has(tid)) {
      guestsByTable.get(tid)!.push(g);
    }
  }

  const conflictTables = new Set<string>();
  for (const e of rivalEdges) {
    conflictTables.add(e.tableA);
    conflictTables.add(e.tableB);
  }

  const out = new Map<string, TableStats>();
  for (const t of snapshot.venue.tables) {
    const guests = guestsByTable.get(t.id) ?? [];
    const wc = guests.filter((g) => g.wheelchair).length;
    const elderly = guests.filter((g) => g.age_group === 'elderly').length;
    const spaceUnits = guests.length - wc + wc * 2;
    out.set(t.id, {
      table: t,
      guests,
      count: guests.length,
      elderlyCount: elderly,
      wheelchairCount: wc,
      spaceUnits,
      hasConflict: conflictTables.has(t.id),
      isModified: changedTables.has(t.id),
    });
  }
  return out;
}

export function computeHallMetrics(
  snapshot: Snapshot,
  diff: DiffPayload | null,
  rivalEdges: RivalEdge[],
  manualViolations: EvaluationResult | null,
): HallMetrics {
  const assignment = snapshot.previousAssignment || {};
  const tablesById = new Map(snapshot.venue.tables.map((t) => [t.id, t]));
  let seatedCount = 0;
  let elderlyTotal = 0;
  let elderlyWarm = 0;

  for (const g of snapshot.guests) {
    const tid = assignment[g.id];
    const tbl = tid ? tablesById.get(tid) : undefined;
    if (tbl) seatedCount += 1;
    if (g.age_group === 'elderly') {
      elderlyTotal += 1;
      if (tbl && tbl.heat_score >= 8) {
        elderlyWarm += 1;
      }
    }
  }

  const warmthPct = elderlyTotal > 0 ? Math.round((elderlyWarm / elderlyTotal) * 1000) / 10 : 100;
  const hardViolations =
    manualViolations?.hard_violations ?? diff?.evaluation?.hard_violations ?? rivalEdges.length;

  return {
    seatedCount,
    totalGuests: snapshot.guests.length,
    warmthPct,
    elderlyTotal,
    elderlyWarm,
    hardConflicts: rivalEdges.length,
    hardViolations,
    movedCount: diff?.moved_count ?? 0,
    newlySeatedCount: diff?.newly_seated_count ?? 0,
  };
}

export function heatFillColor(heat: number, isDark: boolean): string {
  if (heat >= 9) return isDark ? 'rgba(249, 115, 22, 0.34)' : 'rgba(249, 115, 22, 0.28)';
  if (heat >= 8) return isDark ? 'rgba(245, 158, 11, 0.28)' : 'rgba(245, 158, 11, 0.24)';
  if (heat >= 6) return isDark ? 'rgba(234, 179, 8, 0.16)' : 'rgba(234, 179, 8, 0.16)';
  if (heat >= 4) return isDark ? 'rgba(56, 189, 248, 0.16)' : 'rgba(56, 189, 248, 0.16)';
  return isDark ? 'rgba(59, 130, 246, 0.28)' : 'rgba(59, 130, 246, 0.22)';
}

export function heatStrokeColor(heat: number): string {
  if (heat >= 9) return '#f97316';
  if (heat >= 8) return '#f59e0b';
  if (heat >= 6) return '#eab308';
  if (heat >= 4) return '#38bdf8';
  return '#3b82f6';
}
