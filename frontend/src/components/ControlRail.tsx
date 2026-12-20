import {
  Accessibility,
  Download,
  Flame,
  Play,
  Plus,
  Search,
  Sparkles,
  Swords,
  ThermometerSnowflake,
  UserPlus,
} from 'lucide-react';
import type { StartSolveMutation } from '../lib/types';

export interface OverlayState {
  heatmap: boolean;
  wheelchair: boolean;
  rivals: boolean;
}

interface ControlRailProps {
  hasPlan: boolean;
  isLoading: boolean;
  isSolving: boolean;
  isHistoricalView: boolean;
  activeVersion: number;
  overlays: OverlayState;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onToggleOverlay: (key: keyof OverlayState) => void;
  onCreatePlan: () => void;
  onStartSolve: (mode: 'initial' | 'incremental', mutation?: StartSolveMutation) => void;
  onExportCsv: () => void;
}

export function ControlRail({
  hasPlan,
  isLoading,
  isSolving,
  isHistoricalView,
  activeVersion,
  overlays,
  searchQuery,
  onSearchChange,
  onToggleOverlay,
  onCreatePlan,
  onStartSolve,
  onExportCsv,
}: ControlRailProps) {
  const mutDisabled = !hasPlan || isLoading || isSolving || isHistoricalView;

  return (
    <aside
      className="flex w-64 shrink-0 flex-col justify-between gap-3 overflow-y-auto border-r p-3"
      style={{
        backgroundColor: 'var(--bg-panel)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div className="flex flex-col gap-3">
        {/* Hall Actions */}
        <div className="flex flex-col gap-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
            Hall &amp; Solver
          </div>
          <button
            type="button"
            disabled={isLoading || isSolving}
            onClick={onCreatePlan}
            className="flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition hover:opacity-90 disabled:opacity-45 cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <Plus className="h-3.5 w-3.5 text-emerald-400" />
            New 400-Guest Hall
          </button>

          <button
            type="button"
            disabled={mutDisabled}
            onClick={() => onStartSolve('initial')}
            className="flex items-center justify-center gap-2 rounded-lg bg-amber-500 px-3 py-2 text-xs font-bold text-slate-950 transition hover:bg-amber-400 disabled:opacity-40 cursor-pointer"
          >
            <Play className="h-3.5 w-3.5" />
            Initial Solve (Step Functions)
          </button>
          {isHistoricalView && (
            <div className="text-[11px] text-amber-400">
              Locked on historical view (latest is v{activeVersion}).
            </div>
          )}
        </div>

        {/* Chaos Triggers */}
        <div className="flex flex-col gap-1.5 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
            <Sparkles className="h-3 w-3 text-amber-400" />
            Chaos Triggers
          </div>

          <button
            type="button"
            disabled={mutDisabled}
            onClick={() => onStartSolve('incremental', { type: 'rsvp_verma' })}
            className="flex items-center gap-2 rounded-md border px-2.5 py-2 text-left text-xs font-medium transition hover:opacity-90 disabled:opacity-40 cursor-pointer"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            <UserPlus className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span>+8 Verma Family RSVP</span>
          </button>

          <button
            type="button"
            disabled={mutDisabled}
            onClick={() =>
              onStartSolve('incremental', {
                type: 'heater_failure',
                payload: { heater_id: 'heater_A' },
              })
            }
            className="flex items-center gap-2 rounded-md border px-2.5 py-2 text-left text-xs font-medium transition hover:opacity-90 disabled:opacity-40 cursor-pointer"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            <ThermometerSnowflake className="h-3.5 w-3.5 shrink-0 text-sky-400" />
            <span>Fail Heater A (Zone A)</span>
          </button>

          <button
            type="button"
            disabled={mutDisabled}
            onClick={() => onStartSolve('incremental', { type: 'uncle_feud' })}
            className="flex items-center gap-2 rounded-md border px-2.5 py-2 text-left text-xs font-medium transition hover:opacity-90 disabled:opacity-40 cursor-pointer"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            <Swords className="h-3.5 w-3.5 shrink-0 text-rose-400" />
            <span>Add Uncle Feud</span>
          </button>
        </div>

        {/* Overlays */}
        <div className="flex flex-col gap-1.5 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
            Canvas Overlays
          </div>

          <label className="flex items-center justify-between rounded-md px-2 py-1 text-xs cursor-pointer hover:opacity-90">
            <span className="flex items-center gap-2">
              <Flame className="h-3.5 w-3.5 text-amber-400" />
              Heatmap
            </span>
            <input
              type="checkbox"
              checked={overlays.heatmap}
              onChange={() => onToggleOverlay('heatmap')}
              className="accent-amber-500"
            />
          </label>

          <label className="flex items-center justify-between rounded-md px-2 py-1 text-xs cursor-pointer hover:opacity-90">
            <span className="flex items-center gap-2">
              <Accessibility className="h-3.5 w-3.5 text-sky-400" />
              Wheelchair Aisles
            </span>
            <input
              type="checkbox"
              checked={overlays.wheelchair}
              onChange={() => onToggleOverlay('wheelchair')}
              className="accent-sky-500"
            />
          </label>

          <label className="flex items-center justify-between rounded-md px-2 py-1 text-xs cursor-pointer hover:opacity-90">
            <span className="flex items-center gap-2">
              <Swords className="h-3.5 w-3.5 text-rose-400" />
              Rival Sightlines
            </span>
            <input
              type="checkbox"
              checked={overlays.rivals}
              onChange={() => onToggleOverlay('rivals')}
              className="accent-rose-500"
            />
          </label>
        </div>

        {/* Guest Search */}
        <div className="flex flex-col gap-1.5 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
            Find Guest / Family
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5" style={{ color: 'var(--text-muted)' }} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Name, Verma, F01..."
              className="w-full rounded-md border py-1.5 pl-8 pr-2 text-xs outline-none focus:border-amber-500"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
          </div>
        </div>
      </div>

      {/* Export */}
      <button
        type="button"
        disabled={!hasPlan}
        onClick={onExportCsv}
        className="flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold hover:opacity-90 disabled:opacity-40 cursor-pointer"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
      >
        <Download className="h-3.5 w-3.5 text-sky-400" />
        Export Manifest CSV
      </button>
    </aside>
  );
}
