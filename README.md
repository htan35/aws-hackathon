# Shaadi Seating Solver

A constraint-aware winter wedding seating engine built for 400+ guests on AWS. It models heater proximity, entrance draughts, wheelchair clearance rules, pinned VIP tables, and rival-family separations—and handles last-minute RSVPs or heater failures with minimal disruption using a **3-worker parallel AWS Step Functions arena**.

- **Live Demo (AWS Amplify):** `LIVE_AMPLIFY_URL`
- **API Base (API Gateway HTTP API):** `LIVE_API_URL`
- **Repository:** https://github.com/htan35/shaadi-seating-solver

## The Problem
At a 400-guest Indian winter wedding, everyone wants the warm tables near the heaters, entrance doors pull cold draughts, wheelchair guests need extra perimeter clearance along wide aisles, and rival uncles cannot sit at the same or adjacent tables. Worse, a single late family RSVP or failed patio heater can force a chaotic reshuffle of the whole hall.

## Architecture

```text
React + Vite + Tailwind v4 (AWS Amplify Hosting)
        |  HTTPS REST (CORS)
        v
Amazon API Gateway (HTTP API v2)
        |
        +--> Lambda API Handlers (CreatePlan, GetPlan, StartSolve, ManualMove, TogglePin, GetRun, ListVersions)
        |       |
        |       v
        |    AWS Step Functions (Standard Workflow: ShaadiSeatingSolverWorkflow)
        |       1. ValidateConstraints (Lambda)  --[infeasible]--> MarkTerminal
        |       2. ParallelSolver (3 branches w/ Retry, 20s Timeout, Catch)
        |            |- Branch A: greedy_warmth_first (seed 11)
        |            |- Branch B: sa_multineighborhood (seed 42)
        |            |- Branch C: sa_conflict_repair (seed 99)
        |       3. FinalizeAndDiff (Lambda) -> best valid plan + blast-radius diff
        |
        +--> Amazon S3 (Claim-Check JSON snapshots, worker candidates, diffs)
        +--> Amazon DynamoDB (ShaadiPlans: META optimistic lock, VERSION# history, RUN# status)
```

## Key Engineering Highlights
- **Pure Python 3.12 Solver (`backend/shared/solver.py`):** Incremental delta-scored Simulated Annealing using 3-neighborhood moves (single-guest swap, whole-family block move/swap, targeted violation repair) with zero native pip dependencies.
- **S3 Claim-Check Pattern:** Keeps Step Functions payloads under ~1 KB while exchanging full 400+ guest snapshots and worker outputs through S3.
- **Dual Wheelchair Clearance Math:** Accessible tables enforce `total_guests <= 10`, `wheelchair <= 2`, and `regular + 2 * wheelchair <= 12`.
- **Folded Reserve Tables:** 40 active tables (`T01`–`T40`) + 2 folded accessible reserve tables (`T41`–`T42`) prevent impossible capacity states on late RSVPs.
- **Calibrated Incremental Re-Solve:** Move penalties (`regular: 40`, `elderly: 350`, `wheelchair: 450`) vs. elderly cold penalty (`220` per degree below `8`) ensure late elderly arrivals get warm tables by moving only a handful of young guests rather than scrambling all 400.
- **Optimistic Locking & Resilience:** Atomic DynamoDB `ConditionExpression` prevents concurrent double-click overwrites; `MarkTerminalFunction` clears locks on infeasible or failed runs; each parallel worker degrades gracefully via `Retry` + `Catch`.

## Key AWS Services Used
| Service | Role |
| :--- | :--- |
| AWS Amplify Hosting | Builds and hosts the React/Vite/Tailwind frontend from GitHub (`amplify.yml`) |
| Amazon API Gateway (HTTP API) | Low-latency REST layer with CORS |
| AWS Step Functions (Standard) | Orchestrates validation, 3-worker parallel optimization arena, and final diff commit |
| AWS Lambda (Python 3.12) | Stateless API handlers, pre-flight validator, parallel solvers, diff finalizer |
| Amazon DynamoDB | Single-table storage (`ShaadiPlans`) for `META`, optimistic locks, `VERSION#`, and `RUN#` |
| Amazon S3 | Claim-check artifact storage with 7-day lifecycle expiry on `runs/` |

## Local Setup & Tests
```bash
# Backend unit + handler smoke tests (pure Python 3.12 stdlib)
cd backend
python -m pytest -v

# Deploy backend via AWS SAM
sam build
sam deploy --guided

# Frontend dev server
cd ../frontend
npm install
# Set VITE_API_URL in frontend/.env.local (no trailing slash)
npm run dev
```

## AI Coding Tools Used & Credits
- **AI Coding Tools Used:** Claude Code / Antigravity (used for scaffolding and iterating on the Python solver, AWS SAM template, Lambda handlers, and React/Tailwind frontend) and Gemini (used for architecture planning, edge-case audit, and documentation drafting).
- **Open-Source Libraries:** React, Vite, TypeScript, Tailwind CSS, `lucide-react`, Python 3.12 standard library, and `boto3` (AWS SDK for Python).
- **License:** MIT (all project code authored during the hackathon event window).
