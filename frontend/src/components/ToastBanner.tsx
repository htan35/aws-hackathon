import { AlertTriangle, CheckCircle2, Plus, RefreshCw, X } from 'lucide-react';
import { describeDeficit, type BannerError, type SuccessNotice } from '../hooks/usePlanner';

interface ToastBannerProps {
  error: BannerError | null;
  notice: SuccessNotice | null;
  onDismissNotice: () => void;
  onCreateNew: () => void;
  isHistoricalView: boolean;
  activeVersion?: number;
  viewingVersion?: number;
  onDismiss: () => void;
  onRefresh: () => void;
  onJumpToLatest: () => void;
}

export function ToastBanner({
  error,
  notice,
  onDismissNotice,
  onCreateNew,
  isHistoricalView,
  activeVersion,
  viewingVersion,
  onDismiss,
  onRefresh,
  onJumpToLatest,
}: ToastBannerProps) {
  if (!error && !notice && !isHistoricalView) return null;

  return (
    <div className="flex flex-col gap-1.5 px-4 pt-2">
      {isHistoricalView && activeVersion !== undefined && (
        <div className="flex items-center justify-between rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-300">
          <span>
            Viewing historical snapshot <strong>v{viewingVersion}</strong> (latest is{' '}
            <strong>v{activeVersion}</strong>). Mutations are locked until you return to latest.
          </span>
          <button
            type="button"
            onClick={onJumpToLatest}
            className="rounded bg-amber-500 px-2.5 py-0.5 font-semibold text-slate-950 hover:bg-amber-400 cursor-pointer"
          >
            Jump to Latest (v{activeVersion})
          </button>
        </div>
      )}

      {notice && !error && (
        <div className="flex items-start justify-between gap-3 rounded-lg border border-emerald-500/50 bg-emerald-500/15 px-3 py-2 text-xs text-emerald-100">
          <div className="flex items-start gap-2">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <div>
              <span className="font-semibold">{notice.title}. </span>
              <span>{notice.message}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onDismissNotice}
            aria-label="Dismiss"
            className="rounded p-0.5 hover:bg-emerald-800/40 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div className="flex items-start justify-between gap-3 rounded-lg border border-rose-500/50 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <div>
              <span className="font-semibold text-rose-100">{error.title}: </span>
              <span>{error.message}</span>
              {error.deficits && Object.keys(error.deficits).length > 0 && (
                <div className="mt-1 flex flex-wrap gap-2">
                  {Object.entries(error.deficits).map(([k, v]) => (
                    <span
                      key={k}
                      className="rounded bg-rose-950/70 px-2 py-0.5 font-mono text-[11px] text-rose-200"
                    >
                      {describeDeficit(k, v)}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {error.canCreateNew && (
              <button
                type="button"
                onClick={onCreateNew}
                className="inline-flex items-center gap-1 rounded border border-rose-400/40 bg-rose-900/40 px-2 py-0.5 text-[11px] font-medium hover:bg-rose-800/50 cursor-pointer"
              >
                <Plus className="h-3 w-3" />
                New hall
              </button>
            )}
            {error.canRefresh && (
              <button
                type="button"
                onClick={onRefresh}
                className="inline-flex items-center gap-1 rounded border border-rose-400/40 bg-rose-900/40 px-2 py-0.5 text-[11px] font-medium hover:bg-rose-800/50 cursor-pointer"
              >
                <RefreshCw className="h-3 w-3" />
                Refresh
              </button>
            )}
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Dismiss error"
              className="rounded p-0.5 hover:bg-rose-800/40 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
