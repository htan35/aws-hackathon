import { Award, Cpu } from 'lucide-react';
import type { RunStatusResponse } from '../lib/types';

interface ArenaScorecardTabProps {
  lastRun: RunStatusResponse | null;
}

export function ArenaScorecardTab({ lastRun }: ArenaScorecardTabProps) {
  const workers = lastRun?.workerResults ?? [];

  if (!lastRun || workers.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center p-6 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
        <Cpu className="mb-2 h-6 w-6 opacity-50" />
        Run a Step Functions solve to compare the 3 parallel solver workers (`greedy_warmth`,
        `sa_multineighborhood_a`, `sa_conflict_repair_b`).
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2.5">
      <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
        Run <span className="font-mono">{lastRun.runId}</span> · {lastRun.triggerLabel}
      </div>

      {workers.map((w) => {
        const isWinner = lastRun.winningWorkerId === w.workerId;
        const isFailed = w.status !== 'COMPLETED';
        return (
          <div
            key={w.workerId}
            className={`rounded-lg border p-2.5 text-xs ${
              isWinner ? 'border-amber-500/60 bg-amber-500/10' : ''
            }`}
            style={
              isWinner
                ? undefined
                : { backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }
            }
          >
            <div className="flex items-center justify-between gap-2">
              <div className="font-mono font-bold">{w.workerId}</div>
              <div className="flex items-center gap-1.5">
                {isWinner && (
                  <span className="inline-flex items-center gap-1 rounded bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-slate-950">
                    <Award className="h-3 w-3" />
                    WINNER
                  </span>
                )}
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                    isFailed
                      ? 'bg-rose-500/20 text-rose-300'
                      : 'bg-emerald-500/20 text-emerald-300'
                  }`}
                >
                  {w.status}
                </span>
              </div>
            </div>

            <div className="mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Strategy: <span className="font-mono">{w.strategy}</span>
            </div>

            {isFailed ? (
              <div className="mt-1.5 text-[11px] text-rose-300">Error: {w.error || 'Failed'}</div>
            ) : (
              <div className="mt-2 grid grid-cols-2 gap-1.5 text-[11px]">
                <div className="rounded px-2 py-1" style={{ backgroundColor: 'var(--bg-panel)' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Hard Violations: </span>
                  <span className="font-mono font-semibold">{w.hardViolations ?? 0}</span>
                </div>
                <div className="rounded px-2 py-1" style={{ backgroundColor: 'var(--bg-panel)' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Penalty: </span>
                  <span className="font-mono font-semibold">{w.totalPenalty ?? 0}</span>
                </div>
                <div className="rounded px-2 py-1" style={{ backgroundColor: 'var(--bg-panel)' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Warmth: </span>
                  <span className="font-mono font-semibold">{w.warmthPct ?? 0}%</span>
                </div>
                <div className="rounded px-2 py-1" style={{ backgroundColor: 'var(--bg-panel)' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Runtime: </span>
                  <span className="font-mono font-semibold">{w.runtimeMs ?? 0} ms</span>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
