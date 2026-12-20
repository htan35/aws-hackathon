import { useEffect, useState } from 'react';
import { ArenaScorecardTab } from './components/ArenaScorecardTab';
import { ControlRail, type OverlayState } from './components/ControlRail';
import { DiffTimelineTab } from './components/DiffTimelineTab';
import { FloorPlanCanvas } from './components/FloorPlanCanvas';
import { TableInspectorTab } from './components/TableInspectorTab';
import { ToastBanner } from './components/ToastBanner';
import { TopMetricsBar } from './components/TopMetricsBar';
import { usePlanner } from './hooks/usePlanner';

type InspectorTab = 'table' | 'arena' | 'diff';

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

  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [selectedTableId, setSelectedTableId] = useState<string | null>('T01');
  const [activeTab, setActiveTab] = useState<InspectorTab>('table');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [overlays, setOverlays] = useState<OverlayState>({
    heatmap: true,
    wheelchair: true,
    rivals: true,
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  const handleToggleOverlay = (key: keyof OverlayState) => {
    setOverlays((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const selectedTableStats = selectedTableId ? tableStats.get(selectedTableId) ?? null : null;

  return (
    <div
      className="flex h-screen w-screen flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--bg-app)', color: 'var(--text-primary)' }}
    >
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

      <ToastBanner
        error={error}
        isHistoricalView={isHistoricalView}
        activeVersion={meta?.activeVersion}
        viewingVersion={viewingVersion}
        onDismiss={clearError}
        onRefresh={handleRefresh}
        onJumpToLatest={handleJumpToLatest}
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <ControlRail
          hasPlan={Boolean(planId && snapshot)}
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
          isDark={theme === 'dark'}
          onSelectTable={(tid) => {
            setSelectedTableId(tid);
            setActiveTab('table');
          }}
          onCreatePlan={handleCreatePlan}
        />

        <aside
          className="flex w-80 shrink-0 flex-col border-l"
          style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="grid grid-cols-3 border-b text-xs font-semibold" style={{ borderColor: 'var(--border-subtle)' }}>
            {(
              [
                ['table', 'Table'],
                ['arena', 'Arena (3 SFN)'],
                ['diff', 'Diff & Timeline'],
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
