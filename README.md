# Shaadi Seating Solver

A constraint-aware, real-time seating optimization engine and interactive hall command center built for **400+ guests** at an Indian winter wedding—powered by **AWS Step Functions**, **AWS Lambda**, **DynamoDB**, **S3**, **API Gateway**, and **AWS Amplify**.

- **Live Demo (AWS Amplify):** https://aws-hackathon-teu17o.amplify.app/?planId=plan-1c5bdc9901
- **API Base (API Gateway HTTP API):** `https://ktljjv558j.execute-api.ap-south-1.amazonaws.com`
- **Repository:** https://github.com/htan35/aws-hackathon

---

## The Problem

Seating 400+ guests across 40+ banquet tables at an Indian winter wedding is a tightly coupled, multi-objective constraint problem:

1. **Thermal Comfort vs. Entrance Draughts:** Elderly guests and grandparents need warm tables near patio heaters (`heat_score >= 8`), while entrance doors pull cold draughts across the back rows.
2. **Wheelchair Accessibility & Clearance:** Wheelchair users require accessible aisle-adjacent tables and occupy extra perimeter space (`regular + 2 * wheelchair <= 12`, `total <= 10`, `wheelchair <= 2`).
3. **Rival Family Separations:** Rival guests from different families cannot sit at the same table or at adjacent tables (excluding cross-aisle tables), requiring hard separation constraints.
4. **VIP Table Pinning & Last-Minute Chaos:** When a family RSVPs late (`+8 Verma Family`), a patio heater fails mid-event (`Heater A OFF`), or a new feud surfaces, naive re-solving scrambles all 400 guests—ruining printed place cards and frustrating already-seated families.

---

## Our Solution

**Shaadi Seating Solver** combines a **pure-Python delta-scored Simulated Annealing engine** with a **3-worker parallel AWS Step Functions arena** and a **single-screen 1080p React command center**:

* **3-Worker Parallel Optimization Arena:** Every solve runs three complementary strategies in parallel via AWS Step Functions (`greedy_warmth_first`, `sa_multineighborhood`, and `sa_conflict_repair`), selecting the best zero-violation plan with the lowest total penalty and fastest runtime.
* **Incremental Blast-Radius Re-Solving:** Calibrated move penalties (`regular: 40`, `elderly: 350`, `wheelchair: 450`) against thermal discomfort (`220` per degree below `8`) ensure late RSVPs or heater failures only relocate the minimum necessary guests while keeping pinned tables untouched.
* **Folded Reserve Tables (`T41`–`T42`):** Two folded accessible reserve tables remain inactive during normal 400-guest seating and automatically unfold only when late RSVPs push capacity.
* **Live Interactive Floor Plan:** Visualizes dynamic heater glows (`ON`/`OFF`), entrance cold draughts, accessible wheelchair aisles, pulsing red rival conflict sightlines (and verified green separated pairs), table pinning, manual override violation detection with one-click **Auto-Fix**, version timeline scrubbing (`v1 -> v2 -> v3`), and formula-safe CSV manifest export.

### What to Inspect in the Live App
- **Rules Panel (Right Side):** Every constraint re-checked live from the saved seating, with pass counts. Tap any rule to highlight its tables on the floor plan.
- **Wedding-Day Surprises (Left Side):** Late RSVP, heater failure, and new feud triggers. Each re-solves incrementally and reports how many guests moved vs. stayed put.
- **3 Solvers Tab:** Compares the three parallel Step Functions workers and highlights the winning plan.
- **History Tab:** Full version timeline (`v1`, `v2`, ...) with human-readable blast-radius diffs.

---

## Architecture

```text
React + Vite + Tailwind CSS v4 (AWS Amplify Hosting)
        |  HTTPS REST (CORS)
        v
Amazon API Gateway (HTTP API v2 - $default stage)
        |
        +--> Stateless AWS Lambda API Handlers (Python 3.11)
        |      CreatePlan | GetPlan | StartSolve | ManualMove | TogglePin | GetRun | ListVersions
        |       |
        |       v
        |    AWS Step Functions (Standard Workflow: ShaadiSeatingSolverWorkflow)
        |      1. ValidateConstraints (Lambda) ──[infeasible]──> MarkTerminalFunction ──> Fail
        |      2. ParallelSolver (3 branches w/ Retry, 20s Timeout, Catch fallbacks)
        |           ├── Branch 0: greedy_warmth_first (seed 11)
        |           ├── Branch 1: sa_multineighborhood (seed 42)
        |           └── Branch 2: sa_conflict_repair (seed 99)
        |      3. FinalizeAndDiff (Lambda) ──> Select best plan + compute blast-radius diff
        |
        +--> Amazon S3 (Claim-Check JSON snapshots, worker candidates, diffs; 7-day runs/ TTL)
        +--> Amazon DynamoDB (ShaadiPlans: META optimistic lock, VERSION# history, RUN# status)
```

---

## Engineering Challenges & How Bugs Were Eliminated

| Challenge / Bug | Root Cause | Fix Implemented |
| :--- | :--- | :--- |
| **Step Functions Payload Limit & Nullable JSONPath Bugs** | Passing 400+ guest objects and `previousAssignment` maps directly in Step Functions state risks hitting payload limits and JSONPath null errors. | Implemented the **S3 Claim-Check pattern**: `start_solve` writes a self-contained `state-input-r{runId}.json` snapshot to S3, keeping Step Functions payloads under 1 KB. |
| **Concurrent Solve Overwrites & Stuck Locks** | Double-clicking Solve or a Lambda/Step Functions failure mid-run can overwrite newer state or leave `isSolving = true` permanently. | Used DynamoDB `ConditionExpression` (`activeVersion = :expected AND (isSolving = :false OR lockExpiresAt < :now)`) plus a dedicated `MarkTerminalFunction` (`States.ALL` catch) and `activeRunId` commit guard to guarantee lock release. |
| **Single-Worker Timeout / Partial Failure** | One slow or failing optimization branch could abort the entire workflow. | Wrapped each parallel branch in `Retry` + `Catch` fallback `Pass` states so `FinalizeAndDiff` cleanly selects the best surviving worker. |
| **Wheelchair Clearance Overcrowding** | Counting only seat count (`<= 10`) ignores the extra space required by wheelchairs. | Enforced dual capacity checks (`count <= 10`, `wheelchairs <= 2`, and `regular + 2 * wheelchairs <= 12`) in both `validate_feasibility` and delta scoring. |
| **SAM Packaging & YAML Path Traps on Windows** | Using `CodeUri: functions/` drops `shared/` from Lambda zips, and unquoted `{planId}` inside inline YAML `{ ... }` breaks CloudFormation parsing. | Packaged from `CodeUri: .` with `Handler: functions.<name>.handler` and converted `HttpApi` routes to block YAML with quoted `Path` values. |
| **Frontend Polling Leaks & Stale-Version `409`s** | `setInterval` leaks on unmount/plan switch, and mutating while viewing an older timeline version triggers `409 Conflict`. | Used recursive `setTimeout` with `AbortController` + token cancellation, persisted `planId` in `?planId=` and `localStorage`, and locked mutation controls whenever `viewingVersion !== activeVersion`. |
| **CSV Formula Injection** | Exporting guest names starting with `=`, `+`, `-`, or `@` can execute formulas in spreadsheet apps. | Escaped RFC-4180 quotes and prefixed formula-triggering cells with `'` in `frontend/src/lib/csv.ts`. |

---

## AWS Services Used

| Service | Purpose |
| :--- | :--- |
| **AWS Amplify** | Builds and hosts the React/Vite/Tailwind v4 frontend from GitHub |
| **Amazon API Gateway (HTTP API)** | Low-latency REST API (`$default` stage) with CORS |
| **AWS Step Functions (Standard)** | Orchestrates pre-flight validation, 3-worker parallel solver arena, and final commit |
| **AWS Lambda (Python 3.11)** | 11 stateless functions for API endpoints and Step Functions tasks |
| **Amazon DynamoDB** | Single-table store (`ShaadiPlans`) for `META`, optimistic locks, `VERSION#`, and `RUN#` |
| **Amazon S3** | Claim-check artifact store with 7-day lifecycle expiration on `runs/` |

---

## Local Development & Verification

### Backend Tests (Python 3.11)
```powershell
cd backend
python -m pytest -v
```

### Backend Deployment (AWS SAM)
```powershell
cd backend
sam build
sam deploy
```

### Frontend Dev & Build (React + TypeScript + Tailwind v4)
```powershell
cd frontend
npm install
# Create frontend/.env.local with VITE_API_URL=https://ktljjv558j.execute-api.ap-south-1.amazonaws.com
npm run dev
npm run build
```

---

## License

MIT
