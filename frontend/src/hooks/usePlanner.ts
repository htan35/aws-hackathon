import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiError,
  createPlan,
  getPlan,
  getRun,
  listVersions,
  manualMove,
  startSolve,
  togglePin,
} from '../lib/api';
import { downloadManifestCsv } from '../lib/csv';
import {
  buildTableStatsMap,
  computeHallMetrics,
  computeRivalEdgesClient,
  getChangedTableIds,
} from '../lib/hallMath';
import type {
  DiffPayload,
  EvaluationResult,
  PlanMeta,
  RivalEdge,
  RunStatusResponse,
  Snapshot,
  StartSolveMutation,
  VersionItem,
} from '../lib/types';

const STORAGE_KEY = 'shaadi.activePlanId';
const POLL_INTERVAL_MS = 1000;
const POLL_TIMEOUT_MS = 90_000;
const COLD_START_HINT_MS = 8_000;
const MAX_POLL_NETWORK_RETRIES = 3;

export interface BannerError {
  title: string;
  message: string;
  status?: number;
  deficits?: Record<string, number>;
  canRefresh?: boolean;
  canCreateNew?: boolean;
}

export interface SuccessNotice {
  title: string;
  message: string;
}

const DEFICIT_LABELS: Record<string, string> = {
  seatDeficit: 'more seats needed',
  spaceDeficit: 'more space units needed (wheelchairs use 2)',
  wheelchairDeficit: 'more wheelchair-accessible spots needed',
};

export function describeDeficit(key: string, value: number): string {
  return `${value} ${DEFICIT_LABELS[key] ?? key}`;
}

function readInitialPlanId(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get('planId');
    if (fromUrl) return fromUrl;
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function persistPlanId(planId: string | null): void {
  try {
    const url = new URL(window.location.href);
    if (planId) {
      url.searchParams.set('planId', planId);
      window.localStorage.setItem(STORAGE_KEY, planId);
    } else {
      url.searchParams.delete('planId');
      window.localStorage.removeItem(STORAGE_KEY);
    }
    window.history.replaceState({}, '', url.toString());
  } catch {
    // Ignore storage/history errors
  }
}

export function usePlanner() {
  const [planId, setPlanId] = useState<string | null>(() => readInitialPlanId());
  const [meta, setMeta] = useState<PlanMeta | null>(null);
  const [viewingVersion, setViewingVersion] = useState<number>(1);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [diff, setDiff] = useState<DiffPayload | null>(null);
  const [versions, setVersions] = useState<VersionItem[]>([]);
  const [lastRun, setLastRun] = useState<RunStatusResponse | null>(null);
  const [executionArn, setExecutionArn] = useState<string | null>(null);
  const [manualViolations, setManualViolations] = useState<EvaluationResult | null>(null);
  const [serverRivalEdges, setServerRivalEdges] = useState<RivalEdge[] | null>(null);

  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isSolving, setIsSolving] = useState<boolean>(false);
  const [solvingLabel, setSolvingLabel] = useState<string>('');
  const [error, setError] = useState<BannerError | null>(null);
  const [notice, setNotice] = useState<SuccessNotice | null>(null);

  const pollTokenRef = useRef<number>(0);
  const pollAbortRef = useRef<AbortController | null>(null);

  const stopPolling = useCallback(() => {
    pollTokenRef.current += 1;
    if (pollAbortRef.current) {
      pollAbortRef.current.abort();
      pollAbortRef.current = null;
    }
  }, []);

  const toBannerError = useCallback((err: unknown, fallbackTitle: string): BannerError => {
    if (err instanceof ApiError) {
      if (err.status === 409) {
        return {
          title: 'Plan changed elsewhere',
          message:
            'Another solve is already running or this plan was updated in another tab. Refresh to load the latest version, then try again.',
          status: 409,
          canRefresh: true,
        };
      }
      if (err.status === 404) {
        return {
          title: 'Plan not found',
          message: 'This plan link has expired or does not exist. Create a new hall to start over.',
          status: 404,
          canCreateNew: true,
        };
      }
      if (err.status === 0) {
        return {
          title: 'Cannot reach the AWS API',
          message: `${err.message}. Check your connection and retry; the first call after a quiet period can take a few seconds while Lambda warms up.`,
          status: 0,
          canRefresh: true,
        };
      }
      return {
        title: fallbackTitle,
        message: err.status >= 500 ? `Server error (${err.status}): ${err.message}` : err.message,
        status: err.status,
        canRefresh: true,
      };
    }
    return {
      title: fallbackTitle,
      message: err instanceof Error ? err.message : 'Unexpected error',
      canRefresh: true,
    };
  }, []);

  const loadPlanAndVersions = useCallback(
    async (targetPlanId: string, version?: number) => {
      setIsLoading(true);
      setError(null);
      try {
        const [planRes, verRes] = await Promise.all([
          getPlan(targetPlanId, version),
          listVersions(targetPlanId),
        ]);
        setPlanId(targetPlanId);
        persistPlanId(targetPlanId);
        setMeta(planRes.meta);
        setViewingVersion(planRes.version);
        setSnapshot(planRes.snapshot);
        setDiff(planRes.diff);
        setVersions(verRes.versions);
        setManualViolations(planRes.diff?.evaluation ?? null);
        setServerRivalEdges(planRes.diff?.rivalEdges ?? null);
        // Restore the last solver race so the "3 Solvers" tab is populated on a fresh page load.
        const runId = planRes.meta?.activeRunId;
        if (runId) {
          getRun(runId)
            .then((run) => {
              if (run.status !== 'RUNNING') setLastRun((prev) => prev ?? run);
            })
            .catch(() => {
              // Non-critical: the arena tab simply stays empty.
            });
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (err instanceof ApiError && err.status === 404) {
          setPlanId(null);
          persistPlanId(null);
          setSnapshot(null);
          setMeta(null);
        }
        setError(toBannerError(err, 'Failed to load plan'));
      } finally {
        setIsLoading(false);
      }
    },
    [toBannerError],
  );

  useEffect(() => {
    if (planId) {
      void loadPlanAndVersions(planId);
    }
    return () => {
      stopPolling();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const pollRunUntilDone = useCallback(
    (targetPlanId: string, runId: string) => {
      stopPolling();
      const myToken = pollTokenRef.current;
      const startedAt = Date.now();
      let networkRetries = 0;
      let coldHintShown = false;

      const step = async () => {
        if (pollTokenRef.current !== myToken) return;
        if (Date.now() - startedAt > POLL_TIMEOUT_MS) {
          setIsSolving(false);
          setSolvingLabel('');
          setError({
            title: 'Still solving',
            message: 'The Step Functions run has not reported back within 90s. It may still finish; click Refresh to check.',
            canRefresh: true,
          });
          return;
        }

        const ctrl = new AbortController();
        pollAbortRef.current = ctrl;
        try {
          const run = await getRun(runId, ctrl.signal);
          if (pollTokenRef.current !== myToken) return;
          setLastRun(run);

          networkRetries = 0;
          if (run.status === 'RUNNING') {
            if (!coldHintShown && Date.now() - startedAt > COLD_START_HINT_MS) {
              coldHintShown = true;
              setSolvingLabel('Workers warming up (Lambda cold start)...');
            }
            window.setTimeout(() => {
              void step();
            }, POLL_INTERVAL_MS);
            return;
          }

          setIsSolving(false);
          setSolvingLabel('');

          if (run.status === 'COMPLETED') {
            await loadPlanAndVersions(targetPlanId);
            const d = run.diff;
            const secs = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
            if (d) {
              const base = d.unchanged_count + d.moved_count;
              const keptPct = base > 0 ? Math.round((d.unchanged_count / base) * 1000) / 10 : 100;
              const hard = d.evaluation?.hard_violations ?? 0;
              setNotice({
                title: `${run.triggerLabel} done in ${secs}s`,
                message:
                  run.mode === 'initial'
                    ? `Seated ${d.newly_seated_count + d.moved_count + d.unchanged_count} guests. ${hard === 0 ? 'All must-have rules satisfied.' : `${hard} must-have rule violation(s) remain.`} Winner: ${run.winningWorkerId ?? 'n/a'}.`
                    : `Seated ${d.newly_seated_count} new, moved only ${d.moved_count}, kept ${keptPct}% of guests in place. ${hard === 0 ? 'All must-have rules still satisfied.' : `${hard} must-have rule violation(s) remain.`}`,
              });
            }
          } else if (run.status === 'INFEASIBLE') {
            setError({
              title: 'No valid seating exists',
              message:
                (run.errorMessage || 'The pre-flight check found the rules cannot all be met.') +
                ' Nothing was changed: the previous plan is still active. Open reserve tables, unpin a table, or remove guests and try again.',
              deficits: run.deficits,
              canRefresh: true,
            });
            await loadPlanAndVersions(targetPlanId);
          } else {
            setError({
              title: 'Solve failed',
              message: `${run.errorMessage || 'Step Functions execution failed.'} The previous plan is still active.`,
              canRefresh: true,
            });
            await loadPlanAndVersions(targetPlanId);
          }
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          if (pollTokenRef.current !== myToken) return;
          if (networkRetries < MAX_POLL_NETWORK_RETRIES) {
            networkRetries += 1;
            window.setTimeout(() => {
              void step();
            }, POLL_INTERVAL_MS * 2 * networkRetries);
            return;
          }
          setIsSolving(false);
          setSolvingLabel('');
          setError(toBannerError(err, 'Lost contact with the solve'));
        }
      };

      void step();
    },
    [loadPlanAndVersions, stopPolling, toBannerError],
  );

  const handleCreatePlan = useCallback(async () => {
    stopPolling();
    setIsLoading(true);
    setIsSolving(false);
    setError(null);
    setNotice(null);
    setLastRun(null);
    setExecutionArn(null);
    try {
      const res = await createPlan(2026);
      setPlanId(res.planId);
      persistPlanId(res.planId);
      setMeta(res.meta);
      setViewingVersion(res.version);
      setSnapshot(res.snapshot);
      setDiff(null);
      setManualViolations(null);
      setServerRivalEdges(null);
      const verRes = await listVersions(res.planId);
      setVersions(verRes.versions);
    } catch (err) {
      setError(toBannerError(err, 'Failed to create 400-guest hall'));
    } finally {
      setIsLoading(false);
    }
  }, [stopPolling, toBannerError]);

  const handleStartSolve = useCallback(
    async (mode: 'initial' | 'incremental', mutation?: StartSolveMutation) => {
      if (!planId || !meta) return;
      if (viewingVersion !== meta.activeVersion) {
        setError({
          title: 'Viewing Historical Version',
          message: `You are viewing v${viewingVersion}. Jump to latest (v${meta.activeVersion}) before running a solve.`,
        });
        return;
      }

      setError(null);
      setNotice(null);
      setIsSolving(true);
      setSolvingLabel(
        mutation?.type === 'rsvp_verma'
          ? 'Seating 8 late Verma RSVPs...'
          : mutation?.type === 'heater_failure'
            ? 'Heater A failed: re-warming grandparents...'
            : mutation?.type === 'uncle_feud'
              ? 'New feud: separating the uncles...'
              : mode === 'incremental'
                ? 'Repairing with minimal moves...'
                : '3 solvers racing on Step Functions...',
      );

      try {
        const res = await startSolve(planId, {
          mode,
          expectedVersion: meta.activeVersion,
          mutation,
        });
        setExecutionArn(res.executionArn);
        pollRunUntilDone(planId, res.runId);
      } catch (err) {
        setIsSolving(false);
        setSolvingLabel('');
        setError(toBannerError(err, 'Failed to start solve'));
      }
    },
    [meta, planId, pollRunUntilDone, toBannerError, viewingVersion],
  );

  const handleTogglePin = useCallback(
    async (tableId: string, pinned: boolean) => {
      if (!planId || !meta) return;
      setError(null);
      try {
        const res = await togglePin(planId, { tableId, pinned });
        const pinnedSet = new Set(res.pinnedTableIds);
        setMeta((prev) => (prev ? { ...prev, pinnedTableIds: res.pinnedTableIds } : prev));
        setSnapshot((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            pinnedTableIds: res.pinnedTableIds,
            venue: {
              ...prev.venue,
              tables: prev.venue.tables.map((t) => ({
                ...t,
                is_pinned: pinnedSet.has(t.id),
              })),
            },
          };
        });
      } catch (err) {
        setError(toBannerError(err, 'Failed to toggle table pin'));
      }
    },
    [meta, planId, toBannerError],
  );

  const handleManualMove = useCallback(
    async (guestId: string, targetTableId: string) => {
      if (!planId || !meta) return;
      setError(null);
      setNotice(null);
      try {
        const res = await manualMove(planId, {
          expectedVersion: meta.activeVersion,
          guestId,
          targetTableId,
        });
        setMeta((prev) => (prev ? { ...prev, activeVersion: res.version } : prev));
        setViewingVersion(res.version);
        setSnapshot(res.snapshot);
        setDiff(res.diff);
        setManualViolations(res.violations);
        setServerRivalEdges(res.rivalEdges);
        const mover = res.snapshot.guests.find((g) => g.id === guestId);
        const hv = res.violations?.hard_violations ?? 0; // backend reports a penalty total here, so treat it as a flag
        if (hv > 0) {
          setError({
            title: `💥 Rule broken`,
            message: `You moved ${mover?.name ?? guestId} to ${targetTableId} and broke a must-have rule${res.rivalEdges?.length ? ` (${res.rivalEdges.length} feud${res.rivalEdges.length === 1 ? '' : 's'} now too close, see the red marks)` : ''}. Press "Let the solver fix it" in the Rules panel to repair it with the fewest moves.`,
          });
        } else {
          setNotice({
            title: `Moved ${mover?.name ?? guestId} to ${targetTableId}`,
            message: 'All must-have rules still hold. Check the Rules panel to see how comfort scores changed.',
          });
        }
        const verRes = await listVersions(planId);
        setVersions(verRes.versions);
      } catch (err) {
        setError(toBannerError(err, 'Manual move failed'));
      }
    },
    [meta, planId, toBannerError],
  );

  const handleScrubVersion = useCallback(
    async (version: number) => {
      if (!planId) return;
      await loadPlanAndVersions(planId, version);
    },
    [loadPlanAndVersions, planId],
  );

  const handleJumpToLatest = useCallback(async () => {
    if (!planId || !meta) return;
    await loadPlanAndVersions(planId, meta.activeVersion);
  }, [loadPlanAndVersions, meta, planId]);

  const handleRefresh = useCallback(async () => {
    if (!planId) return;
    await loadPlanAndVersions(planId);
  }, [loadPlanAndVersions, planId]);

  const handleExportCsv = useCallback(() => {
    if (!planId || !snapshot) return;
    downloadManifestCsv(planId, viewingVersion, snapshot);
  }, [planId, snapshot, viewingVersion]);

  const rivalEdges = snapshot ? (serverRivalEdges ?? computeRivalEdgesClient(snapshot)) : [];
  const changedTables = getChangedTableIds(diff);
  const tableStats = snapshot ? buildTableStatsMap(snapshot, rivalEdges, changedTables) : new Map();
  const metrics = snapshot ? computeHallMetrics(snapshot, diff, rivalEdges, manualViolations) : null;
  const isHistoricalView = Boolean(meta && viewingVersion !== meta.activeVersion);

  return {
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
    clearNotice: () => setNotice(null),
    clearError: () => setError(null),
    handleCreatePlan,
    handleStartSolve,
    handleTogglePin,
    handleManualMove,
    handleScrubVersion,
    handleJumpToLatest,
    handleRefresh,
    handleExportCsv,
  };
}
