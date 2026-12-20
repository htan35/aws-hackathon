import { CheckCircle2, CircleAlert, Crosshair, ShieldCheck, Sparkles, XCircle } from 'lucide-react';
import type { ChangeSummary, ConstraintCheck } from '../lib/constraints';

interface ConstraintsTabProps {
  checks: ConstraintCheck[];
  change: ChangeSummary | null;
  changeLabel: string | null;
  reasons: string[];
  hasSolved: boolean;
  focusedId: string | null;
  onFocus: (id: string | null) => void;
  onAutoFix: () => void;
  canAutoFix: boolean;
}

export function ConstraintsTab({
  checks,
  change,
  changeLabel,
  reasons,
  hasSolved,
  focusedId,
  onFocus,
  onAutoFix,
  canAutoFix,
}: ConstraintsTabProps) {
  if (checks.length === 0) {
    return (
      <div className="p-4 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
        Create a hall to see which seating rules are being met.
      </div>
    );
  }

  const hard = checks.filter((c) => c.kind === 'hard');
  const soft = checks.filter((c) => c.kind === 'soft');
  const hardOk = hard.every((c) => c.ok);
  const warm = checks.find((c) => c.id === 'warmth');
  const warmPct = warm && warm.total > 0 ? warm.pass / warm.total : 1;
  const stable = change ? change.moved + change.unchanged === 0 || change.stabilityPct >= 95 : hasSolved;
  const stars = [hardOk && hasSolved, warmPct >= 0.9 && hasSolved, stable && hardOk];
  const score = hasSolved
    ? Math.round(
        checks.reduce((acc, c) => acc + (c.total ? c.pass / c.total : 1) * (c.kind === 'hard' ? 3 : 1), 0) /
          checks.reduce((acc, c) => acc + (c.kind === 'hard' ? 3 : 1), 0) *
          1000,
      )
    : 0;

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-xl border border-amber-500/50 bg-gradient-to-br from-amber-500/15 to-rose-500/10 p-3 text-center">
        <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
          Hall score
        </div>
        <div className="font-mono text-3xl font-black">
          {score}
          <span className="text-sm font-semibold" style={{ color: 'var(--text-muted)' }}>
            /1000
          </span>
        </div>
        <div className="mt-1 flex justify-center gap-1 text-2xl">
          {stars.map((on, i) => (
            <span key={i} className={on ? 'star-on' : 'opacity-25 grayscale'}>
              ⭐
            </span>
          ))}
        </div>
        <div className="mt-1 grid grid-cols-3 gap-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>
          <span>No rule broken</span>
          <span>Grandparents warm</span>
          <span>Calm re-plans</span>
        </div>
        {!hardOk && hasSolved && (
          <button
            type="button"
            disabled={!canAutoFix}
            onClick={onAutoFix}
            className="mt-2 w-full rounded-lg bg-rose-500 px-3 py-2 text-xs font-bold text-white hover:bg-rose-400 disabled:opacity-40 cursor-pointer"
          >
            🛠️ Let the solver fix it
          </button>
        )}
      </div>

      {!hasSolved && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-200">
          Nobody is seated yet: this is the raw guest list. Press <strong>Solve seating on AWS</strong> to
          run three solvers in parallel and watch these rules turn green.
        </div>
      )}

      {change && (
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-2.5 text-xs">
          <div className="mb-1 flex items-center gap-1.5 font-semibold text-emerald-300">
            <Sparkles className="h-3.5 w-3.5" />
            Last change{changeLabel ? `: ${changeLabel}` : ''}
          </div>
          <div className="grid grid-cols-3 gap-1.5 text-center">
            <div>
              <div className="font-mono text-base font-bold">{change.newlySeated}</div>
              <div style={{ color: 'var(--text-muted)' }}>newly seated</div>
            </div>
            <div>
              <div className="font-mono text-base font-bold">{change.moved}</div>
              <div style={{ color: 'var(--text-muted)' }}>moved</div>
            </div>
            <div>
              <div className="font-mono text-base font-bold">
                {change.moved + change.unchanged === 0 ? 'n/a' : `${change.stabilityPct}%`}
              </div>
              <div style={{ color: 'var(--text-muted)' }}>untouched</div>
            </div>
          </div>
          {reasons.length > 0 && (
            <ul className="mt-2 list-disc space-y-0.5 pl-4" style={{ color: 'var(--text-secondary)' }}>
              {reasons.slice(0, 3).map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          )}
          <div className="mt-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            Changed tables glow amber on the floor plan.
          </div>
        </div>
      )}

      <div
        className={`flex items-center gap-2 rounded-lg border p-2.5 text-xs font-semibold ${
          hardOk ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300' : 'border-rose-500/50 bg-rose-500/10 text-rose-300'
        }`}
      >
        {hardOk ? <ShieldCheck className="h-4 w-4" /> : <CircleAlert className="h-4 w-4" />}
        {hardOk ? 'All must-have rules satisfied' : `${hard.filter((c) => !c.ok).length} must-have rule(s) broken`}
      </div>

      <Section title="Must-have rules (never broken)" checks={hard} focusedId={focusedId} onFocus={onFocus} />
      <Section title="Comfort goals (optimised)" checks={soft} focusedId={focusedId} onFocus={onFocus} />

      <div className="text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
        Tap a rule to light up its tables on the floor plan. Every number here is recomputed in your
        browser from the saved seating, independently of the solver.
      </div>
    </div>
  );
}

function Section({
  title,
  checks,
  focusedId,
  onFocus,
}: {
  title: string;
  checks: ConstraintCheck[];
  focusedId: string | null;
  onFocus: (id: string | null) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
        {title}
      </div>
      {checks.map((c) => {
        const focused = focusedId === c.id;
        const pct = c.total > 0 ? Math.round((c.pass / c.total) * 100) : 100;
        const tone = c.ok ? 'emerald' : c.kind === 'hard' ? 'rose' : 'amber';
        const bar = tone === 'emerald' ? 'bg-emerald-500' : tone === 'rose' ? 'bg-rose-500' : 'bg-amber-500';
        return (
          <button
            key={c.id}
            type="button"
            onClick={() => onFocus(focused ? null : c.id)}
            className={`flex flex-col gap-1 rounded-lg border p-2.5 text-left text-xs transition cursor-pointer ${
              focused ? 'border-sky-400 ring-1 ring-sky-400/60' : 'hover:opacity-90'
            }`}
            style={focused ? { backgroundColor: 'var(--bg-elevated)' } : { backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-semibold">
                {c.ok ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                ) : c.kind === 'hard' ? (
                  <XCircle className="h-4 w-4 shrink-0 text-rose-400" />
                ) : (
                  <CircleAlert className="h-4 w-4 shrink-0 text-amber-400" />
                )}
                {c.title}
              </span>
              <span className="font-mono text-[11px] font-semibold">
                {c.pass}/{c.total}
              </span>
            </div>
            <div style={{ color: 'var(--text-secondary)' }}>{c.rule}</div>
            {c.note && (
              <div className="text-[11px] italic" style={{ color: 'var(--text-muted)' }}>
                {c.note}
              </div>
            )}
            <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ backgroundColor: 'var(--border-subtle)' }}>
              <div className={`h-full ${bar}`} style={{ width: `${pct}%` }} />
            </div>
            {focused && (
              <div className="mt-1 flex flex-col gap-0.5" style={{ color: 'var(--text-secondary)' }}>
                <span className="flex items-center gap-1 text-sky-300">
                  <Crosshair className="h-3 w-3" />
                  {c.focusTables.length > 0
                    ? `Highlighting ${c.focusTables.length} table${c.focusTables.length === 1 ? '' : 's'}`
                    : 'Nothing to highlight'}
                </span>
                {c.failures.map((f, i) => (
                  <span key={i} className="font-mono text-[11px]">
                    • {f}
                  </span>
                ))}
              </div>
            )}
          </button>
        );
      })}
    </div>
  );
}
