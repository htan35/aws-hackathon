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
const POLL_TIMEOUT_MS = 45_000;

export interface BannerError {
  title: string;
  message: string;
  status?: number;
  deficits?: Record<string, number>;
  canRefresh?: boolean;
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
      return {
        title: err.status === 409 ? '409 Conflict' : fallbackTitle,
        message: err.message,
        status: err.status,
        canRefresh: err.status === 409 || err.status === 0,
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
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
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

      const step = async () => {
        if (pollTokenRef.current !== myToken) return;
        if (Date.now() - startedAt > POLL_TIMEOUT_MS) {
          setIsSolving(false);
          setSolvingLabel('');
          setError({
            title: 'Solve Timeout',
            message: 'Step Functions run did not finish within 45s. Click Refresh to check status.',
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

          if (run.status === 'RUNNING') {
            window.setTimeout(() => {
              void step();
            }, POLL_INTERVAL_MS);
            return;
          }

          setIsSolving(false);
          setSolvingLabel('');

          if (run.status === 'COMPLETED') {
            await loadPlanAndVersions(targetPlanId);
          } else if (run.status === 'INFEASIBLE') {
            setError({
              title: 'INFEASIBLE Constraints',
              message: run.errorMessage || 'Pre-flight feasibility check rejected input constraints.',
              deficits: run.deficits,
              canRefresh: true,
            });
            await loadPlanAndVersions(targetPlanId);
          } else {
            setError({
              title: 'Solve Failed',
              message: run.errorMessage || 'Step Functions execution failed.',
              canRefresh: true,
            });
            await loadPlanAndVersions(targetPlanId);
          }
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          if (pollTokenRef.current !== myToken) return;
          setIsSolving(false);
          setSolvingLabel('');
          setError(toBannerError(err, 'Polling error'));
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
      setIsSolving(true);
      setSolvingLabel(
        mutation?.type === 'rsvp_verma'
          ? 'Solving +8 Verma RSVP...'
          : mutation?.type === 'heater_failure'
            ? 'Re-routing around Heater A failure...'
            : mutation?.type === 'uncle_feud'
              ? 'Resolving Uncle Feud...'
              : 'Running 3-Worker Step Functions Arena...',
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
