# Shaadi Seating Solver — Project Contract

## Hard Constraints & Environment
- Host OS: Windows (PowerShell). Target runtime: AWS Lambda Python 3.12 (x86_64).
- Backend MUST use pure Python 3.12 stdlib + preinstalled `boto3`. ZERO external pip packages (no numpy, scipy, ortools) so `sam build` succeeds on Windows without Docker.
- Frontend: React 18 + Vite + TypeScript + Tailwind CSS. Hosted on AWS Amplify Hosting.
- Never silently fall back to local mock solvers if an AWS API call fails; surface errors clearly.

## Critical AWS Guardrails
1. **No large Step Functions payloads**: Always pass S3 keys (`inputKey`, `candidateKey`), never full 400-guest arrays, through Step Functions states.
2. **DynamoDB `Decimal` safety**: ALL DDB reads/writes MUST go through `backend/shared/ddb.py` (`to_ddb` / `from_ddb`). Never write raw Python floats or call `json.dumps()` on raw `boto3` responses.
3. **Single-Table Keys (`ShaadiPlans`)**:
   - `PK=PLAN#<planId>, SK=META`
   - `PK=PLAN#<planId>, SK=VERSION#<0001>`
   - `PK=RUN#<runId>, SK=STATUS`
4. **Optimistic Lock**: `start_solve` must use DDB `ConditionExpression` checking `activeVersion = :expected` and `(isSolving = :false OR lockExpiresAt < :now)`.
5. **Step Functions Parallel Resilience**: Every worker branch has `Retry` (2x), `TimeoutSeconds: 20`, and `Catch` returning `{ workerId, status: "FAILED", error }`.
6. **Frontend API URL**: Always normalize `const API = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');`. Stop polling on unmount or terminal run status (`COMPLETED`, `INFEASIBLE`, `FAILED`).

## Domain Physics & Penalty Weights
- 40 active tables (`T01`-`T40`, 5x8 split by wide aisle at x=400..560) + 2 folded reserve tables (`T41`-`T42`).
- Adjacency threshold: Euclidean distance <= 145.
- Table limits: `count <= 10`, `wheelchair <= 2` (only if `is_accessible`), `regular + 2 * wheelchair <= 12`.
- Hard penalties: overflow/wheelchair/pinned/same-table rival = 100000; adjacent rival = 50000.
- Soft penalties: reserve_open = 800; family_split = 250 * max(0, tables_used - ceil(fam_size/10)); elderly_cold = 120 * max(0, 8 - heat_score); regular_draught = 3 * max(0, 5 - heat_score).
- Incremental churn penalties: regular = 40, elderly = 400, wheelchair = 500.
- Solver MUST use incremental delta scoring (not full O(N^2) recomputation per move) and 3-neighborhood moves (single swap, whole-family block move/swap, targeted violation repair).

## Mutation & Solve Flow
- `POST /plans/{planId}/solve` accepts `{ mode: "initial" | "incremental", expectedVersion, mutation?: { type: "rsvp_verma" | "heater_failure" | "uncle_feud", payload? } }`.
- Runs mutation atomically on snapshot before dispatching Step Functions Standard Workflow.

## JSON Contract
- guest: { id, name, family_id, age_group, wheelchair, is_vip, conflict_ids }
- table: { id, x, y, heat_score, is_accessible, is_reserve, is_pinned, seat_capacity, space_capacity, max_wheelchairs, neighbors }
- Conflicts are symmetric. Never mark two members of the same family_id as rivals.
