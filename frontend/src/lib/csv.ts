import type { Snapshot } from './types';

function escapeCsvCell(raw: string | number | boolean | null | undefined): string {
  let str = raw === null || raw === undefined ? '' : String(raw);
  if (/^[=+\-@]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function downloadManifestCsv(planId: string, version: number, snapshot: Snapshot): void {
  const tablesById = new Map(snapshot.venue.tables.map((t) => [t.id, t]));
  const assignment = snapshot.previousAssignment || {};

  const header = [
    'TableId',
    'ZoneType',
    'HeatScore',
    'Accessible',
    'Pinned',
    'GuestId',
    'GuestName',
    'FamilyId',
    'AgeGroup',
    'Wheelchair',
    'VIP',
  ];

  const rows = [...snapshot.guests]
    .sort((a, b) => {
      const ta = assignment[a.id] ?? 'ZZZ';
      const tb = assignment[b.id] ?? 'ZZZ';
      if (ta !== tb) return ta.localeCompare(tb);
      return a.id.localeCompare(b.id);
    })
    .map((g) => {
      const tid = assignment[g.id] ?? 'UNSEATED';
      const tbl = tablesById.get(tid);
      const zone = tbl?.is_reserve ? 'Reserve' : tbl ? 'MainHall' : 'Unseated';
      return [
        tid,
        zone,
        tbl?.heat_score ?? '',
        tbl?.is_accessible ? 'Yes' : 'No',
        tbl?.is_pinned ? 'Yes' : 'No',
        g.id,
        g.name,
        g.family_id,
        g.age_group,
        g.wheelchair ? 'Yes' : 'No',
        g.is_vip ? 'Yes' : 'No',
      ]
        .map(escapeCsvCell)
        .join(',');
    });

  const csvContent = [header.map(escapeCsvCell).join(','), ...rows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `shaadi-seating-${planId}-v${version}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
