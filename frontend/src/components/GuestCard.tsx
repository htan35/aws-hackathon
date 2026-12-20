import { Accessibility, Flame, MapPin, Swords, Users, X } from 'lucide-react';
import type { Snapshot } from '../lib/types';

interface GuestCardProps {
  snapshot: Snapshot;
  guestId: string;
  justMoved: boolean;
  onClose: () => void;
}

function dist(a: { x: number; y: number }, b: { x: number; y: number }) {
  return Math.round(Math.hypot(a.x - b.x, a.y - b.y));
}

/** Seat-level detail: who sits here and why the solver put them here. */
export function GuestCard({ snapshot, guestId, justMoved, onClose }: GuestCardProps) {
  const g = snapshot.guests.find((x) => x.id === guestId);
  if (!g) return null;
  const assignment = snapshot.previousAssignment || {};
  const tablesById = new Map(snapshot.venue.tables.map((t) => [t.id, t]));
  const t = tablesById.get(assignment[g.id] ?? '');
  const seatNo = t
    ? snapshot.guests.filter((x) => assignment[x.id] === t.id).findIndex((x) => x.id === g.id) + 1
    : 0;
  const family = snapshot.guests.filter((x) => x.family_id === g.family_id);
  const famHere = t ? family.filter((x) => assignment[x.id] === t.id).length : 0;

  const reasons: { icon: React.ReactNode; text: string; ok: boolean }[] = [];
  if (t) {
    if (g.age_group === 'elderly') {
      reasons.push({
        icon: <Flame className="h-3.5 w-3.5" />,
        ok: t.heat_score >= 8,
        text:
          t.heat_score >= 8
            ? `Grandparent: seated at a warm table (heat ${t.heat_score}/10), close to a heater and away from the cold doors.`
            : `Grandparent at heat ${t.heat_score}/10. ${g.wheelchair ? 'Wheelchair access comes first, so this aisle table is the warmest legal option.' : 'No warmer seat was free without breaking a must-have rule.'}`,
      });
    } else {
      reasons.push({
        icon: <Flame className="h-3.5 w-3.5" />,
        ok: true,
        text: `Table heat ${t.heat_score}/10. ${t.heat_score < 8 ? 'Younger guests take the cooler tables so grandparents can have the warm ones.' : 'Warm table.'}`,
      });
    }
    if (g.wheelchair) {
      reasons.push({
        icon: <Accessibility className="h-3.5 w-3.5" />,
        ok: t.is_accessible,
        text: t.is_accessible
          ? 'Wheelchair user: table is on the wide accessible aisle, with 2 seats of space reserved.'
          : 'Wheelchair user NOT on an accessible table.',
      });
    }
    for (const cid of g.conflict_ids) {
      const rival = snapshot.guests.find((x) => x.id === cid);
      const rt = tablesById.get(assignment[cid] ?? '');
      if (!rival || !rt) continue;
      const tooClose = rt.id === t.id || t.neighbors.includes(rt.id);
      reasons.push({
        icon: <Swords className="h-3.5 w-3.5" />,
        ok: !tooClose,
        text: tooClose
          ? `Feud with ${rival.name}, who is at ${rt.id}: too close!`
          : `Feud with ${rival.name}: kept apart at ${rt.id}, ${dist(t, rt)} units away (not a neighbouring table).`,
      });
    }
    reasons.push({
      icon: <Users className="h-3.5 w-3.5" />,
      ok: famHere > 1 || family.length === 1,
      text: `${famHere} of ${family.length} family members (${g.family_id}) at this table.`,
    });
  }

  return (
    <div className="mb-3 rounded-lg border border-sky-500/50 bg-sky-500/10 p-2.5 text-xs">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
            {t ? `Table ${t.id} · Seat #${seatNo}` : 'No seat yet'}
          </div>
          <div className="text-sm font-bold">{g.name}</div>
          <div className="mt-0.5 flex flex-wrap gap-1 text-[10px]">
            <span className="rounded bg-slate-500/20 px-1.5 py-0.5">{g.age_group}</span>
            {g.wheelchair && <span className="rounded bg-sky-500/20 px-1.5 py-0.5">wheelchair</span>}
            {g.conflict_ids.length > 0 && <span className="rounded bg-rose-500/20 px-1.5 py-0.5">has a feud</span>}
            {justMoved && <span className="rounded bg-amber-500/25 px-1.5 py-0.5">moved in last re-solve</span>}
          </div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close guest details" className="rounded p-0.5 hover:opacity-70 cursor-pointer">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      {t && (
        <div className="mt-2 flex flex-col gap-1.5">
          <div className="flex items-center gap-1 font-semibold">
            <MapPin className="h-3.5 w-3.5" /> Why this seat
          </div>
          {reasons.map((r, i) => (
            <div key={i} className={`flex items-start gap-1.5 ${r.ok ? '' : 'text-rose-400'}`}>
              <span className={`mt-0.5 shrink-0 ${r.ok ? 'text-emerald-400' : 'text-rose-400'}`}>{r.icon}</span>
              <span style={r.ok ? { color: 'var(--text-secondary)' } : undefined}>{r.text}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
