import type {
  CreatePlanResponse,
  GetPlanResponse,
  ListVersionsResponse,
  ManualMoveResponse,
  RunStatusResponse,
  StartSolveMutation,
  StartSolveResponse,
  TogglePinResponse,
} from './types';

const RAW_BASE_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? '';
export const API_BASE_URL = RAW_BASE_URL.replace(/\/+$/, '');

export class ApiError extends Error {
  status: number;
  details: Record<string, unknown>;

  constructor(status: number, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

async function requestJson<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST';
    body?: unknown;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  if (!API_BASE_URL) {
    throw new ApiError(0, 'VITE_API_URL is not configured in frontend/.env.local');
  }

  const method = options.method ?? 'GET';
  const headers: Record<string, string> = {};
  let body: string | undefined;

  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body ?? {});
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body,
      signal: options.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    const msg = err instanceof Error ? err.message : 'Network request failed';
    throw new ApiError(0, `Network/CORS error reaching ${API_BASE_URL}: ${msg}`);
  }

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = { error: text };
    }
  }

  if (!res.ok) {
    const errMsg =
      typeof parsed.error === 'string'
        ? parsed.error
        : `HTTP ${res.status} ${res.statusText || 'Error'}`;
    throw new ApiError(res.status, errMsg, parsed);
  }

  return parsed as unknown as T;
}

export function createPlan(seed = 2026): Promise<CreatePlanResponse> {
  return requestJson<CreatePlanResponse>('/plans', {
    method: 'POST',
    body: { seed },
  });
}

export function getPlan(planId: string, version?: number, signal?: AbortSignal): Promise<GetPlanResponse> {
  const qs = version !== undefined ? `?version=${encodeURIComponent(String(version))}` : '';
  return requestJson<GetPlanResponse>(`/plans/${encodeURIComponent(planId)}${qs}`, {
    method: 'GET',
    signal,
  });
}

export function startSolve(
  planId: string,
  payload: {
    mode: 'initial' | 'incremental';
    expectedVersion: number;
    mutation?: StartSolveMutation;
  },
): Promise<StartSolveResponse> {
  return requestJson<StartSolveResponse>(`/plans/${encodeURIComponent(planId)}/solve`, {
    method: 'POST',
    body: payload,
  });
}

export function getRun(runId: string, signal?: AbortSignal): Promise<RunStatusResponse> {
  return requestJson<RunStatusResponse>(`/runs/${encodeURIComponent(runId)}`, {
    method: 'GET',
    signal,
  });
}

export function manualMove(
  planId: string,
  payload: {
    expectedVersion: number;
    guestId: string;
    targetTableId: string;
  },
): Promise<ManualMoveResponse> {
  return requestJson<ManualMoveResponse>(`/plans/${encodeURIComponent(planId)}/manual-move`, {
    method: 'POST',
    body: payload,
  });
}

export function togglePin(
  planId: string,
  payload: { tableId: string; pinned: boolean },
): Promise<TogglePinResponse> {
  return requestJson<TogglePinResponse>(`/plans/${encodeURIComponent(planId)}/pin`, {
    method: 'POST',
    body: payload,
  });
}

export function listVersions(planId: string, signal?: AbortSignal): Promise<ListVersionsResponse> {
  return requestJson<ListVersionsResponse>(`/plans/${encodeURIComponent(planId)}/versions`, {
    method: 'GET',
    signal,
  });
}
