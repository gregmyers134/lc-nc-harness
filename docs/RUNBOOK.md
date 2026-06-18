# RUNBOOK

**Status:** Draft / Last updated 2026-06-17

Operational runbook for the low-code/no-code BPM platform. This is a **planning-level**
document: the application code is not yet built, so commands below are the **intended**
targets. Where a command depends on code that does not exist yet, it is labeled
**(intended)**. Adapt names to the actual stack as it solidifies, but keep the categories.

> Safety first: never call real LLM providers in tests, never commit secrets, and treat
> every published process version as immutable. See [Safety Reminders](#8-safety-reminders).

---

## Table of Contents

1. [Prerequisites](#1-prerequisites)
2. [Local Setup](#2-local-setup)
3. [Common Commands](#3-common-commands)
4. [Environments & Config](#4-environments--config)
5. [Running the Demo Workflow](#5-running-the-demo-workflow)
6. [Operational Concerns](#6-operational-concerns)
7. [Troubleshooting](#7-troubleshooting)
8. [Safety Reminders](#8-safety-reminders)
9. [References](#9-references)

---

## 1. Prerequisites

The recommended stack is TypeScript-first per [`AGENTS.md`](../AGENTS.md) section 5. Install:

| Dependency | Purpose | Notes |
|---|---|---|
| Node.js (LTS, 20.x or newer) | Runs the API, worker, and tooling. | Use a version manager (`nvm`/`fnm`) for reproducibility. |
| PostgreSQL (14+) | Primary database (definitions, runs, audit). | A local instance or Docker container. |
| Redis (optional, MVP) | Backing store for a job queue (e.g. BullMQ). | Only if the durable job worker uses Redis; an in-process loop is acceptable for MVP. |
| Package manager | Dependency install + scripts. | `npm` by default; if the repo standardizes on `pnpm`/`yarn`, update this file and the README. |
| Git | Version control. | — |

> If the repository later adopts a different stack (Python, Ruby, etc.), update the command
> table in section 3 and the README with equivalent commands per [`AGENTS.md`](../AGENTS.md)
> section 17.

---

## 2. Local Setup

All commands below are **(intended)** until the corresponding code lands.

1. **Clone and install dependencies.**

   ```bash
   git clone <repo-url>
   cd bpm-ai-platform
   npm install            # (intended)
   ```

2. **Create the environment file from the example.**

   ```bash
   cp .env.example .env    # (intended)
   ```

   Populate `.env` with **fake/test values only** for local work. Never put real provider
   keys or production secrets in this file. Typical variables:

   | Variable | Example (fake) | Purpose |
   |---|---|---|
   | `DATABASE_URL` | `postgresql://bpm:bpm@localhost:5432/bpm_dev` | Postgres connection string. |
   | `REDIS_URL` | `redis://localhost:6379` | Job queue (if used). |
   | `NODE_ENV` | `development` | Environment selector. |
   | `LLM_PROVIDER` | `mock` | Forces the mock LLM provider locally and in tests. |
   | `LLM_API_KEY` | `test-key-do-not-use` | Placeholder only; real keys live in a secret manager, never in git. |
   | `LOG_LEVEL` | `info` | Structured logging verbosity. |

3. **Initialize and migrate the database.**

   ```bash
   npm run db:init        # (intended) create the database if needed
   npm run db:migrate     # (intended) apply migrations
   ```

4. **Seed baseline data.** The seed must create exactly one workspace, one admin user, and
   the golden-path demo workflow per [`AGENTS.md`](../AGENTS.md) section 16.2.

   ```bash
   npm run db:seed        # (intended)
   ```

   Seed produces:
   - One workspace.
   - One admin user (workspace admin role).
   - The seed process **`Demo: Intake → AI Review → Manager Approval`**, runnable in
     local/dev/test.

5. **Start the app.**

   ```bash
   npm run dev            # (intended) API + UI
   npm run worker         # (intended) background job worker / runtime loop
   ```

---

## 3. Common Commands

Intended package scripts, aligned with [`AGENTS.md`](../AGENTS.md) sections 17 and 20.

| Command | Purpose |
|---|---|
| `npm run dev` | Start the dev server (API + UI). **(intended)** |
| `npm run worker` | Start the background job worker / durable runtime loop. **(intended)** |
| `npm test` | Run unit + integration tests (mock LLM provider only). |
| `npm run lint` | Lint the codebase. |
| `npm run typecheck` | TypeScript type checking. |
| `npm run build` | Production build. |
| `npm run test:e2e` | End-to-end tests (golden-path workflow). **(intended)** |
| `npm run db:init` | Create the database. **(intended)** |
| `npm run db:migrate` | Apply migrations. **(intended)** |
| `npm run db:seed` | Seed workspace, admin, and demo workflow. **(intended)** |
| `npm run db:reset` | Drop, recreate, migrate, and reseed (dev/test only). **(intended)** |

Quality gates that must pass for every `/goal` or PR:

```bash
npm test
npm run lint
npm run typecheck
npm run build
npm run test:e2e   # where applicable
```

The agent must **not** mark work complete without running the relevant checks, and must
never delete, skip, or weaken tests to make them pass (see [`AGENTS.md`](../AGENTS.md) 17).

---

## 4. Environments & Config

Maintain clear separation between **local**, **dev**, **test**, and (later) production.

| Environment | Database | LLM provider | Secrets source |
|---|---|---|---|
| local | local Postgres (e.g. `bpm_dev`) | `mock` | `.env` with fake values |
| test | isolated test database (reset per run) | `mock` (enforced) | test fixtures / fake env |
| dev (shared) | dedicated dev Postgres | `mock` or sandboxed provider | secret manager abstraction |
| production (post-MVP) | managed Postgres | real provider via secret manager | secret manager, never git |

Guidelines:

- **Environment-specific config** is selected by `NODE_ENV` (or equivalent); never hardcode
  environment values.
- **Secrets** flow through a secret-manager abstraction. Local/dev/test use fake or
  sandboxed keys. Provider keys are never exposed to frontend code.
- **Tests are pinned to the mock provider** so real LLM calls cannot occur.
- The test database must support **reset/seed** for deterministic runs.

---

## 5. Running the Demo Workflow

End-to-end walkthrough of the canonical demo
`Start → Intake Form → AI Agent Review → Manager Approval → Notification → End` using the
seed workflow. All steps are **(intended)** until the runtime and UI exist.

1. **Ensure setup is complete.** Database migrated and seeded; `npm run dev` and
   `npm run worker` both running.
2. **Open the seed process.** Locate `Demo: Intake → AI Review → Manager Approval` in the
   process list as the workspace admin.
3. **Publish the seed process.** Validate the draft (graph invariants must pass), then
   publish to create an **immutable** `ProcessVersion`. Confirm the version number and that
   the published version is read-only.
4. **Start a run.** Start a `WorkflowRun` against the published version. The run enters the
   `start` node and advances to the Intake Form task, then **pauses** (status `waiting`).
5. **Complete the intake form.** As a task worker, fill and submit the form. Submitted data
   is validated against the form schema and written into run variables.
6. **AI Agent Review (mock provider).** The runtime enters the `ai_agent_action` node and
   executes through the **mock LLM provider**. The mock returns a structured recommendation,
   which is validated against the output schema and recorded as an `AgentRun`. No real LLM
   call occurs.
7. **Manager Approval.** The runtime creates a `WorkItem` approval task showing the AI
   recommendation **separately** from the human decision. As an approver, choose
   approve / reject / request_changes. The run branches accordingly.
8. **Notification.** On approval, the runtime enters the `notification` node and emits the
   notification (using an idempotency key so retries do not duplicate it).
9. **Completion.** The run reaches the `end` node and transitions to `completed`.
10. **Verify the audit timeline.** As an auditor (or admin), open the run's audit timeline
    and confirm it shows, in chronological order: version published, run started, each node
    entered/exited, task assigned/completed, AI action started/completed, the approval
    decision, the notification side effect, and run completed. Sensitive prompt/output
    detail visibility respects retention and permission policy.

---

## 6. Operational Concerns

Per [`AGENTS.md`](../AGENTS.md) section 20, the MVP must support:

- **Structured logging.** JSON/structured logs with correlation by `workflowRunId` and
  `stepRunId`; never log secrets.
- **Error handling.** Node failures retry, route to failure handling, or fail the run per
  node policy; nothing fails silently.
- **Idempotency keys for side effects.** Notifications, webhooks, and connector calls use
  idempotency keys so retries never duplicate external effects.
- **Durable job worker / runtime loop.** A background worker advances runs and survives
  restarts; run state is persisted on every transition (no in-memory-only progress).
- **Basic metrics hooks.** Counters/timers for runs started/completed/failed, task
  durations, and AI action latency/cost.
- **Deterministic seed workflow.** The demo workflow is reproducible across local/dev/test.

---

## 7. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| App can't connect to the database | Postgres not running or `DATABASE_URL` wrong | Start Postgres; verify `DATABASE_URL` in `.env`; run `npm run db:migrate`. |
| Demo workflow or admin user missing | Seed not run, or DB was reset | Run `npm run db:seed` (or `npm run db:reset` in dev/test). |
| Run starts but never advances past a task | Background worker not running | Start `npm run worker`; confirm it is processing the runtime loop. |
| AI action errors or hangs | Mock provider misconfigured | Ensure `LLM_PROVIDER=mock`; verify the mock fixture returns schema-valid output. |
| Publish blocked with validation errors | Graph violates an invariant (no start/end, disconnected node, unconfigured AI action, etc.) | Read the inline validation message; fix the draft per [`AGENTS.md`](../AGENTS.md) 8.2; revalidate. |
| AI output rejected/quarantined | Output failed `outputSchema` validation | Inspect the `AgentRun` record; correct the mock fixture or the output schema mapping. |
| Duplicate notifications on retry | Missing idempotency key on a side effect | Ensure the side-effect action supplies and honors an idempotency key. |
| Tests fail trying to reach a network LLM | Real provider leaked into tests | Force the mock provider; remove any real provider config from the test path. |
| `npm run db:reset` refuses to run | Guard against non-dev/test environments | Only run reset against local/dev/test; never production. |

---

## 8. Safety Reminders

- **Never call real LLM providers in tests.** Use the mock provider, fixtures, or the
  provider abstraction ([`AGENTS.md`](../AGENTS.md) 9, 17).
- **Never commit secrets.** Use environment variables and a secret-manager abstraction;
  fake/test keys only in local examples; never expose provider keys to frontend code
  ([`AGENTS.md`](../AGENTS.md) 10.4).
- **Published versions are immutable.** Edits create a new draft/version; a running workflow
  always references a specific immutable `ProcessVersion` ([`AGENTS.md`](../AGENTS.md) 4.2).
- **AI is an action, not an orchestrator.** AI actions must not mutate workflow state,
  publish versions, change permissions, or send external messages except through typed,
  permissioned, audited tools ([`AGENTS.md`](../AGENTS.md) 4.1, 9.2).
- **Audit everything.** Every meaningful event emits an `AuditEvent`
  ([`AGENTS.md`](../AGENTS.md) 4.3).

---

## 9. References

- [`AGENTS.md`](../AGENTS.md) — master coding-agent instructions (sections 5, 16, 17, 20).
- [`CLAUDE.md`](../CLAUDE.md) — project operating rules.
- [`ROADMAP.md`](./ROADMAP.md) — phased delivery plan and goal mapping.
- [`SPEC.md`](./SPEC.md) — product specification and acceptance scenarios.
- [`ARCHITECTURE.md`](./ARCHITECTURE.md) — module boundaries and runtime invariants.
- [`SECURITY_MODEL.md`](./SECURITY_MODEL.md) — RBAC, LLM security, secrets policy.
- [`TESTING_STRATEGY.md`](./TESTING_STRATEGY.md) — test layers and golden-path seed.
