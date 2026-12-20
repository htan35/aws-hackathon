import { History } from 'lucide-react';
import type { DiffPayload, VersionItem } from '../lib/types';

interface DiffTimelineTabProps {
  diff: DiffPayload | null;
  versions: VersionItem[];
  viewingVersion: number;
  activeVersion: number;
  onScrubVersion: (version: number) => void;
  onSelectTable: (tableId: string) => void;
}

export function DiffTimelineTab({
  diff,
  versions,
  viewingVersion,
  activeVersion,
  onScrubVersion,
  onSelectTable,
}: DiffTimelineTabProps) {
  const touchedTables = Array.from(
    new Set([
      ...(diff?.moved ?? []).flatMap((m) => [m.from, m.to]),
      ...(diff?.newly_seated ?? []).map((n) => n.to),
    ]),
  ).sort();

  return (
    <div className="flex flex-col gap-3">
      {/* Version Scrubber */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
          <History className="h-3.5 w-3.5" />
          Version Timeline
        </div>

        {versions.length === 0 ? (
          <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
            No versions recorded yet.
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            {versions.map((v) => {
              const isViewing = v.version === viewingVersion;
              const isLatest = v.version === activeVersion;
              return (
                <button
                  key={v.version}
                  type="button"
                  onClick={() => onScrubVersion(v.version)}
                  className={`flex items-center justify-between rounded-md border px-2.5 py-1.5 text-left text-xs cursor-pointer ${
                    isViewing ? 'border-amber-500 bg-amber-500/15' : 'hover:opacity-90'
                  }`}
                  style={
                    isViewing
                      ? undefined
                      : { backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }
                  }
                >
                  <div className="min-w-0">
                    <div className="font-semibold truncate">
                      v{v.version} · {v.triggerLabel}
                    </div>
                    {v.winningWorkerId && (
                      <div className="text-[10px] font-mono" style={{ color: 'var(--text-muted)' }}>
                        Winner: {v.winningWorkerId}
                      </div>
                    )}
                  </div>
                  {isLatest && (
                    <span className="ml-2 shrink-0 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                      LATEST
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Blast Radius / Diff */}
      <div className="flex flex-col gap-2 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
          Blast Radius &amp; Diff
        </div>

        {!diff ? (
          <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Initial seeded state (no solve diff yet).
          </div>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-1.5 text-center text-[11px]">
              <div className="rounded border p-1.5" style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}>
                <div className="font-mono text-sm font-bold">{diff.moved_count}</div>
                <div style={{ color: 'var(--text-muted)' }}>Moved</div>
              </div>
              <div className="rounded border p-1.5" style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}>
                <div className="font-mono text-sm font-bold">{diff.newly_seated_count}</div>
                <div style={{ color: 'var(--text-muted)' }}>New</div>
              </div>
              <div className="rounded border p-1.5" style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}>
                <div className="font-mono text-sm font-bold">{diff.unchanged_count}</div>
                <div style={{ color: 'var(--text-muted)' }}>Unchanged</div>
              </div>
            </div>

            {diff.reasons?.length > 0 && (
              <ul className="flex flex-col gap-1.5 text-xs">
                {diff.reasons.map((r, idx) => (
                  <li
                    key={idx}
                    className="rounded border p-2 leading-relaxed"
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                  >
                    {r}
                  </li>
                ))}
              </ul>
            )}

            {touchedTables.length > 0 && (
              <div className="flex flex-col gap-1">
                <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  Modified Tables (click to inspect):
                </div>
                <div className="flex flex-wrap gap-1">
                  {touchedTables.map((tid) => (
                    <button
                      key={tid}
                      type="button"
                      onClick={() => onSelectTable(tid)}
                      className="rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-300 hover:bg-amber-500/25 cursor-pointer"
                    >
                      {tid}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
