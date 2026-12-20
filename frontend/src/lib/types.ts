export type AgeGroup = 'elderly' | 'adult' | 'child';

export interface Guest {
  id: string;
  name: string;
  family_id: string;
  age_group: AgeGroup;
  wheelchair: boolean;
  is_vip: boolean;
  conflict_ids: string[];
}

export interface HeaterState {
  x: number;
  y: number;
  active: boolean;
}

export interface DoorCoord {
  x: number;
  y: number;
}

export interface TableInfo {
  id: string;
  x: number;
  y: number;
  row: number;
  col: number;
  heat_score: number;
  is_accessible: boolean;
  is_reserve: boolean;
  is_pinned: boolean;
  seat_capacity: number;
  space_capacity: number;
  max_wheelchairs: number;
  neighbors: string[];
}

export interface Venue {
  heaters: Record<string, HeaterState>;
  doors: Record<string, DoorCoord>;
  tables: TableInfo[];
}

export interface ConflictPair {
  a: string;
  b: string;
  type: string;
}

export interface Snapshot {
  version: number;
  venue: Venue;
  guests: Guest[];
  conflicts: ConflictPair[];
  previousAssignment: Record<string, string>;
  pinnedTableIds: string[];
  mutations?: Array<Record<string, unknown>>;
}

export interface PlanMeta {
  PK: string;
  SK: string;
  planId: string;
  activeVersion: number;
  isSolving: boolean;
  lockExpiresAt: number;
  activeRunId: string;
  pinnedTableIds: string[];
  heatersState: Record<string, HeaterState>;
  createdAt: string;
  updatedAt: string;
}

export interface EvaluationResult {
  total: number;
  hard: number;
  soft: number;
  breakdown: Record<string, number>;
  unseated: string[];
  hard_violations: number;
}

export interface RivalEdge {
  guestA: string;
  guestB: string;
  tableA: string;
  tableB: string;
  kind: 'same_table' | 'adjacent_table';
}

export interface DiffMoved {
  guest_id: string;
  name: string;
  family_id: string;
  from: string;
  to: string;
  age_group: AgeGroup;
  wheelchair: boolean;
}

export interface DiffNewlySeated {
  guest_id: string;
  name: string;
  family_id: string;
  to: string;
  age_group: AgeGroup;
  wheelchair: boolean;
}

export interface DiffPayload {
  unchanged_count: number;
  moved_count: number;
  newly_seated_count: number;
  moved: DiffMoved[];
  newly_seated: DiffNewlySeated[];
  reasons: string[];
  rivalEdges?: RivalEdge[];
  winningWorkerId?: string;
  evaluation?: EvaluationResult;
}

export interface WorkerResult {
  workerId: string;
  workerIndex: number;
  strategy: string;
  status: 'COMPLETED' | 'FAILED' | string;
  hardViolations?: number;
  totalPenalty?: number;
  warmthPct?: number;
  movedCount?: number;
  runtimeMs?: number;
  candidateKey?: string;
  error?: string;
}

export interface RunStatusResponse {
  PK: string;
  SK: string;
  runId: string;
  planId: string;
  status: 'RUNNING' | 'COMPLETED' | 'INFEASIBLE' | 'FAILED';
  mode: 'initial' | 'incremental';
  expectedVersion: number;
  nextVersion: number;
  triggerLabel: string;
  inputKey: string;
  createdAt: string;
  updatedAt: string;
  version?: number;
  stateKey?: string;
  diffKey?: string;
  winningWorkerId?: string;
  workerResults?: WorkerResult[];
  diff?: DiffPayload;
  errorMessage?: string;
  deficits?: Record<string, number>;
  errorCause?: string;
}

export interface VersionItem {
  PK: string;
  SK: string;
  planId: string;
  version: number;
  stateKey: string;
  diffKey: string | null;
  triggerLabel: string;
  runId?: string;
  winningWorkerId?: string;
  createdAt: string;
}

export interface CreatePlanResponse {
  planId: string;
  version: number;
  meta: PlanMeta;
  snapshot: Snapshot;
}

export interface GetPlanResponse {
  meta: PlanMeta;
  version: number;
  snapshot: Snapshot;
  diff: DiffPayload | null;
}

export interface StartSolveMutation {
  type: 'rsvp_verma' | 'heater_failure' | 'uncle_feud';
  payload?: Record<string, unknown>;
}

export interface StartSolveResponse {
  runId: string;
  executionArn: string;
  nextVersion: number;
  triggerLabel: string;
}

export interface ManualMoveResponse {
  version: number;
  snapshot: Snapshot;
  violations: EvaluationResult;
  rivalEdges: RivalEdge[];
  diff: DiffPayload;
}

export interface TogglePinResponse {
  planId: string;
  pinnedTableIds: string[];
}

export interface ListVersionsResponse {
  planId: string;
  versions: VersionItem[];
}
