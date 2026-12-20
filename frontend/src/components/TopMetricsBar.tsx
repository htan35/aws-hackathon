import { useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  Flame,
  Loader2,
  Moon,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Users,
} from 'lucide-react';
import type { HallMetrics } from '../lib/hallMath';
import type { RunStatusResponse } from '../lib/types';

interface TopMetricsBarProps {
  planId: string | null;
  activeVersion: number;
  viewingVersion: number;
  metrics: HallMetrics | null;
  executionArn: string | null;
  lastRun: RunStatusResponse | null;
  isSolving: boolean;
  solvingLabel: string;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

export function TopMetricsBar({
  planId,
  activeVersion,
  viewingVersion,
  metrics,
  executionArn,
  lastRun,
  isSolving,
  solvingLabel,
  theme,
  onToggleTheme,
}: TopMetricsBarProps) {
  const [copied, setCopied] = useState(false);

  const shortExecId = executionArn ? executionArn.split(':').pop() ?? executionArn : null;

  const handleCopyArn = () => {
    if (!executionArn) return;
    void navigator.clipboard?.writeText(executionArn).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <header
      className="flex h-13 shrink-0 items-center justify-between gap-3 border-b px-4"
      style={{
        backgroundColor: 'var(--bg-panel)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-amber-500/20 text-amber-400 font-bold text-sm">
            ॐ
          </span>
          <div>
            <div className="text-sm font-bold tracking-tight leading-none">
              Shaadi Seating Solver
            </div>
            <div className="text-[11px] font-mono" style={{ color: 'var(--text-muted)' }}>
              {planId ? `${planId} · v${viewingVersion}${viewingVersion !== activeVersion ? `/${activeVersion}` : ''}` : 'No active hall'}
            </div>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2.5 overflow-x-auto">
        {metrics && (
          <>
            <div
              className="flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            >
              <Flame className="h-3.5 w-3.5 text-amber-400" />
              <span style={{ color: 'var(--text-secondary)' }}>Warmth:</span>
              <span className="font-mono font-semibold">{metrics.warmthPct}%</span>
              <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                ({metrics.elderlyWarm}/{metrics.elderlyTotal})
              </span>
            </div>

            <div
              className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs ${
                metrics.hardViolations > 0
                  ? 'border-rose-500/60 bg-rose-500/15 text-rose-300 animate-pulse'
                  : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
              }`}
            >
              {metrics.hardViolations > 0 ? (
                <ShieldAlert className="h-3.5 w-3.5" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5" />
              )}
              <span>Conflicts:</span>
              <span className="font-mono font-bold">{metrics.hardConflicts}</span>
            </div>

            <div
              className="flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            >
              <Users className="h-3.5 w-3.5 text-sky-400" />
              <span style={{ color: 'var(--text-secondary)' }}>Seated:</span>
              <span className="font-mono font-semibold">
                {metrics.seatedCount}/{metrics.totalGuests}
              </span>
            </div>

            <div
              className="flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            >
              <Activity className="h-3.5 w-3.5 text-violet-400" />
              <span style={{ color: 'var(--text-secondary)' }}>Moved:</span>
              <span className="font-mono font-semibold">{metrics.movedCount}</span>
            </div>
          </>
        )}
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {isSolving && (
          <div className="flex items-center gap-1.5 rounded-full border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-xs text-sky-300">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span className="max-w-44 truncate">{solvingLabel || 'Solving...'}</span>
          </div>
        )}

        {!isSolving && lastRun && (
          <span
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-mono font-semibold ${
              lastRun.status === 'COMPLETED'
                ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                : lastRun.status === 'RUNNING'
                  ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                  : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
            }`}
          >
            SFN {lastRun.status}
          </span>
        )}

        {executionArn && (
          <button
            type="button"
            onClick={handleCopyArn}
            title={`Copy Execution ARN: ${executionArn}`}
            className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-mono hover:opacity-80 cursor-pointer"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
            <span>{shortExecId?.slice(0, 14)}</span>
          </button>
        )}

        <button
          type="button"
          onClick={onToggleTheme}
          title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          className="inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium hover:opacity-80 cursor-pointer"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
        >
          {theme === 'dark' ? <Sun className="h-3.5 w-3.5 text-amber-400" /> : <Moon className="h-3.5 w-3.5 text-slate-600" />}
          <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
        </button>
      </div>
    </header>
  );
}
