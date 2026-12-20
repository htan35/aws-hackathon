import { useEffect, useMemo, useState } from 'react';
import { Info, X } from 'lucide-react';
import { ArenaScorecardTab } from './components/ArenaScorecardTab';
import { ConstraintsTab } from './components/ConstraintsTab';
import { GuestCard } from './components/GuestCard';
import { computeConstraintReport, summarizeChange } from './lib/constraints';
import { ControlRail, type OverlayState } from './components/ControlRail';
import { DiffTimelineTab } from './components/DiffTimelineTab';
import { FloorPlanCanvas } from './components/FloorPlanCanvas';
import { TableInspectorTab } from './components/TableInspectorTab';
import { ToastBanner } from './components/ToastBanner';
import { TopMetricsBar } from './components/TopMetricsBar';
import { usePlanner } from './hooks/usePlanner';

type InspectorTab = 'rules' | 'table' | 'arena' | 'diff';

const INTRO_KEY = 'shaadi.introDismissed';

export function App() {
  const {
    planId,
    meta,
    viewingVersion,
    snapshot,
    diff,
    versions,
    lastRun,
    executionArn,
    rivalEdges,
    tableStats,
    metrics,
    isLoading,
    isSolving,
    solvingLabel,
    isHistoricalView,
    error,
    notice,
    clearNotice,
    clearError,
    handleCreatePlan,
    handleStartSolve,
    handleTogglePin,
    handleManualMove,
    handleScrubVersion,
    handleJumpToLatest,
    handleRefresh,
    handleExportCsv,
  } = usePlanner();

  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      const saved = window.localStorage.getItem('shaadi.theme');
      return saved === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });
  const [selectedTableId, setSelectedTableId] = useState<string | null>('T01');
  const [activeTab, setActiveTab] = useState<InspectorTab>('rules');
  const [selectedGuestId, setSelectedGuestId] = useState<string | null>(null);
  const [focusedCheck, setFocusedCheck] = useState<string | null>(null);
  const [showIntro, setShowIntro] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(INTRO_KEY) !== '1';
    } catch {
      return true;
    }
  });
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [overlays, setOverlays] = useState<OverlayState>({
    heatmap: true,
    wheelchair: true,
    rivals: true,
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      window.localStorage.setItem('shaadi.theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const handleToggleOverlay = (key: keyof OverlayState) => {
    setOverlays((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const checks = useMemo(
    () => (snapshot ? computeConstraintReport(snapshot, rivalEdges) : []),
    [snapshot, rivalEdges],
  );
  const hasSolved = Boolean(snapshot && Object.keys(snapshot.previousAssignment || {}).length > 0);
  const activeVersionItem = versions.find((v) => v.version === viewingVersion);
  const changeLabel = activeVersionItem?.triggerLabel ?? null;
  const change = summarizeChange(diff, changeLabel ?? undefined);
  const focusTables = useMemo(() => {
    const c = checks.find((x) => x.id === focusedCheck);
    return new Set(c?.focusTables ?? []);
  }, [checks, focusedCheck]);
  const changedGuests = useMemo(
    () => new Set([...(diff?.moved ?? []).map((m) => m.guest_id), ...(diff?.newly_seated ?? []).map((m) => m.guest_id)]),
    [diff],
  );
  const vermaAlreadyRsvpd = Boolean(snapshot?.guests.some((g) => g.family_id === 'F66_VERMA_RSVP'));
  const heaterAOff = snapshot?.venue.heaters?.heater_A?.active === false;

  const hardAllOk = checks.length > 0 && checks.filter((c) => c.kind === 'hard').every((c) => c.ok);
  const [celebrateKey, setCelebrateKey] = useState(0);
  useEffect(() => {
    if (notice && hardAllOk) setCelebrateKey((k) => k + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notice]);

  const dismissIntro = () => {
    setShowIntro(false);
    try {
      window.localStorage.setItem(INTRO_KEY, '1');
    } catch {
      // ignore
    }
  };

  const selectedTableStats = selectedTableId ? tableStats.get(selectedTableId) ?? null : null;

  return (
    <div
      className="flex min-h-screen w-full flex-col lg:h-screen lg:overflow-hidden"
      style={{ backgroundColor: 'var(--bg-app)', color: 'var(--text-primary)' }}
    >
      {celebrateKey > 0 && (
        <div key={celebrateKey} className="pointer-events-none fixed inset-0 z-50 overflow-hidden" aria-hidden="true">
          {Array.from({ length: 28 }).map((_, i) => (
            <span
              key={i}
              className="confetti"
              style={{ left: `${(i * 37) % 100}%`, animationDelay: `${(i % 7) * 0.12}s`, fontSize: `${16 + (i % 4) * 6}px` }}
            >
              {['🎉', '✨', '🌸', '🪔', '💐', '⭐'][i % 6]}
            </span>
          ))}
        </div>
      )}

      <TopMetricsBar
        planId={planId}
        activeVersion={meta?.activeVersion ?? 1}
        viewingVersion={viewingVersion}
        metrics={metrics}
        executionArn={executionArn}
        lastRun={lastRun}
        isSolving={isSolving}
        solvingLabel={solvingLabel}
        theme={theme}
        onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
      />

      {showIntro && snapshot && (
        <div
          className="mx-4 mt-2 flex items-start justify-between gap-3 rounded-lg border px-3 py-2 text-xs"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
        >
          <div className="flex items-start gap-2">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>
              <strong style={{ color: 'var(--text-primary)' }}>What you are looking at:</strong> a 400-guest
              winter wedding hall. The solver keeps grandparents near the heaters and away from the cold
              doors, puts wheelchair users on the accessible aisle, keeps feuding uncles off the same and
              neighbouring tables, and keeps families together. The <strong>Rules</strong> panel proves each rule from the live seating. Try a <strong>wedding-day surprise</strong> to
              see it re-plan in seconds while barely moving anyone.
            </span>
          </div>
          <button type="button" onClick={dismissIntro} aria-label="Dismiss intro" className="rounded p-0.5 hover:opacity-70 cursor-pointer">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <ToastBanner
        error={error}
        notice={notice}
        onDismissNotice={clearNotice}
        onCreateNew={() => {
          clearError();
          void handleCreatePlan();
        }}
        isHistoricalView={isHistoricalView}
        activeVersion={meta?.activeVersion}
        viewingVersion={viewingVersion}
        onDismiss={clearError}
        onRefresh={handleRefresh}
        onJumpToLatest={handleJumpToLatest}
      />

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row lg:overflow-hidden">
        <ControlRail
          hasPlan={Boolean(planId && snapshot)}
          hasSolved={hasSolved}
          vermaAlreadyRsvpd={vermaAlreadyRsvpd}
          heaterAOff={heaterAOff}
          isLoading={isLoading}
          isSolving={isSolving}
          isHistoricalView={isHistoricalView}
          activeVersion={meta?.activeVersion ?? 1}
          overlays={overlays}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onToggleOverlay={handleToggleOverlay}
          onCreatePlan={handleCreatePlan}
          onStartSolve={handleStartSolve}
          onExportCsv={handleExportCsv}
        />

        <FloorPlanCanvas
          snapshot={snapshot}
          tableStats={tableStats}
          rivalEdges={rivalEdges}
          overlays={overlays}
          selectedTableId={selectedTableId}
          searchQuery={searchQuery}
          focusTables={focusTables}
          changedGuests={changedGuests}
          selectedGuestId={selectedGuestId}
          onMoveGuest={(gid, tid) => void handleManualMove(gid, tid)}
          canDrag={hasSolved && !isSolving && !isLoading && !isHistoricalView}
          onSelectGuest={(gid, tid) => {
            setSelectedGuestId(gid);
            setSelectedTableId(tid);
            setActiveTab('table');
          }}
          isDark={theme === 'dark'}
          onSelectTable={(tid) => {
            setSelectedTableId(tid);
            setSelectedGuestId(null);
            setActiveTab('table');
          }}
          onCreatePlan={handleCreatePlan}
        />

        <aside
          className="flex w-full shrink-0 flex-col border-t lg:w-80 lg:border-l lg:border-t-0"
          style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="grid grid-cols-4 border-b text-xs font-semibold" style={{ borderColor: 'var(--border-subtle)' }}>
            {(
              [
                ['rules', 'Rules'],
                ['table', 'Table'],
                ['arena', '3 Solvers'],
                ['diff', 'History'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                className={`py-2.5 text-center transition cursor-pointer ${
                  activeTab === key ? 'border-b-2 border-amber-500 text-amber-400' : 'opacity-70 hover:opacity-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-3">
            {activeTab === 'rules' && (
              <ConstraintsTab
                checks={checks}
                change={change}
                changeLabel={changeLabel}
                reasons={diff?.reasons ?? []}
                hasSolved={hasSolved}
                focusedId={focusedCheck}
                onFocus={setFocusedCheck}
                onAutoFix={() => void handleStartSolve('incremental')}
                canAutoFix={!isSolving && !isLoading && !isHistoricalView}
              />
            )}

            {activeTab === 'table' && snapshot && selectedGuestId && (
              <GuestCard
                snapshot={snapshot}
                guestId={selectedGuestId}
                justMoved={changedGuests.has(selectedGuestId)}
                onClose={() => setSelectedGuestId(null)}
              />
            )}

            {activeTab === 'table' && (
              <TableInspectorTab
                selectedTable={selectedTableStats}
                allTables={snapshot?.venue.tables ?? []}
                hardViolations={metrics?.hardViolations ?? 0}
                isHistoricalView={isHistoricalView}
                isSolving={isSolving}
                onTogglePin={handleTogglePin}
                onManualMove={handleManualMove}
                onAutoFix={() => handleStartSolve('incremental')}
              />
            )}

            {activeTab === 'arena' && <ArenaScorecardTab lastRun={lastRun} />}

            {activeTab === 'diff' && (
              <DiffTimelineTab
                diff={diff}
                versions={versions}
                viewingVersion={viewingVersion}
                activeVersion={meta?.activeVersion ?? 1}
                onScrubVersion={handleScrubVersion}
                onSelectTable={(tid) => {
                  setSelectedTableId(tid);
                  setActiveTab('table');
                }}
              />
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

export default App;
