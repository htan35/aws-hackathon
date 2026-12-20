import { useState } from 'react';
import { ArrowRightLeft, Lock, LockOpen, Sparkles, Users } from 'lucide-react';
import type { TableStats } from '../lib/hallMath';
import type { TableInfo } from '../lib/types';

interface TableInspectorTabProps {
  selectedTable: TableStats | null;
  allTables: TableInfo[];
  hardViolations: number;
  isHistoricalView: boolean;
  isSolving: boolean;
  onTogglePin: (tableId: string, pinned: boolean) => void;
  onManualMove: (guestId: string, targetTableId: string) => void;
  onAutoFix: () => void;
}

export function TableInspectorTab({
  selectedTable,
  allTables,
  hardViolations,
  isHistoricalView,
  isSolving,
  onTogglePin,
  onManualMove,
  onAutoFix,
}: TableInspectorTabProps) {
  const [targetByGuest, setTargetByGuest] = useState<Record<string, string>>({});

  if (!selectedTable) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center p-6 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
        <Users className="mb-2 h-6 w-6 opacity-50" />
        Click any table on the floor plan to inspect seated guests, pin the table, or move a guest.
      </div>
    );
  }

  const { table, guests, count, spaceUnits, wheelchairCount, elderlyCount } = selectedTable;
  const mutDisabled = isHistoricalView || isSolving;

  return (
    <div className="flex flex-col gap-3">
      {/* Table Header */}
      <div
        className="rounded-lg border p-2.5"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-sm font-bold">
              <span>Table {table.id}</span>
              {table.is_reserve && (
                <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                  RESERVE
                </span>
              )}
              {table.is_accessible && (
                <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">
                  AISLE / WC
                </span>
              )}
            </div>
            <div className="mt-1 flex flex-wrap gap-2 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              <span>Seats: {count}/{table.seat_capacity}</span>
              <span>Space: {spaceUnits}/{table.space_capacity}</span>
              <span>Heat: {table.heat_score}/10</span>
              <span>Elderly: {elderlyCount}</span>
              <span>WC: {wheelchairCount}/{table.max_wheelchairs}</span>
            </div>
          </div>

          <button
            type="button"
            disabled={mutDisabled}
            onClick={() => onTogglePin(table.id, !table.is_pinned)}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-semibold cursor-pointer disabled:opacity-40 ${
              table.is_pinned
                ? 'border-amber-500/60 bg-amber-500/20 text-amber-300'
                : 'border-slate-600/50 hover:opacity-80'
            }`}
          >
            {table.is_pinned ? <Lock className="h-3.5 w-3.5" /> : <LockOpen className="h-3.5 w-3.5" />}
            {table.is_pinned ? 'Pinned' : 'Pin'}
          </button>
        </div>
      </div>

      {/* Inline Auto-Fix when violations exist */}
      {hardViolations > 0 && (
        <button
          type="button"
          disabled={mutDisabled}
          onClick={onAutoFix}
          className="flex items-center justify-center gap-1.5 rounded-lg bg-rose-500 px-3 py-2 text-xs font-bold text-white hover:bg-rose-400 disabled:opacity-40 cursor-pointer"
        >
          <Sparkles className="h-3.5 w-3.5" />
          Auto-Fix Violations (Step Functions)
        </button>
      )}

      {/* Seated Guests */}
      <div className="flex flex-col gap-1.5">
        <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
          Seated Guests ({guests.length})
        </div>
        {guests.length === 0 ? (
          <div className="rounded-md border p-3 text-xs" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}>
            No guests currently seated at {table.id}.
          </div>
        ) : (
          guests.map((g) => {
            const selectedTarget = targetByGuest[g.id] ?? '';
            return (
              <div
                key={g.id}
                className="flex flex-col gap-1.5 rounded-md border p-2 text-xs"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-semibold">{g.name}</div>
                    <div className="text-[10px] font-mono" style={{ color: 'var(--text-muted)' }}>
                      {g.id} · {g.family_id}
                    </div>
                  </div>
                  <div className="flex flex-wrap justify-end gap-1 shrink-0">
                    {g.age_group === 'elderly' && (
                      <span className="rounded bg-violet-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-violet-300">
                        Elderly
                      </span>
                    )}
                    {g.wheelchair && (
                      <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">
                        WC
                      </span>
                    )}
                    {g.is_vip && (
                      <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                        VIP
                      </span>
                    )}
                    {g.conflict_ids.length > 0 && (
                      <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-300">
                        Rival
                      </span>
                    )}
                  </div>
                </div>

                {/* Manual Move Controls */}
                <div className="flex items-center gap-1.5 pt-0.5">
                  <select
                    value={selectedTarget}
                    disabled={mutDisabled || table.is_pinned}
                    onChange={(e) =>
                      setTargetByGuest((prev) => ({ ...prev, [g.id]: e.target.value }))
                    }
                    className="flex-1 rounded border px-1.5 py-1 text-[11px] outline-none disabled:opacity-40"
                    style={{
                      backgroundColor: 'var(--bg-panel)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <option value="">Move to table...</option>
                    {allTables
                      .filter((other) => other.id !== table.id && !other.is_pinned)
                      .map((other) => (
                        <option key={other.id} value={other.id}>
                          {other.id} (Heat {other.heat_score}
                          {other.is_accessible ? ', WC' : ''}
                          {other.is_reserve ? ', Reserve' : ''})
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    disabled={mutDisabled || table.is_pinned || !selectedTarget}
                    onClick={() => {
                      if (selectedTarget) {
                        onManualMove(g.id, selectedTarget);
                        setTargetByGuest((prev) => ({ ...prev, [g.id]: '' }));
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-semibold hover:opacity-90 disabled:opacity-40 cursor-pointer"
                    style={{
                      backgroundColor: 'var(--bg-panel)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <ArrowRightLeft className="h-3 w-3" />
                    Move
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
