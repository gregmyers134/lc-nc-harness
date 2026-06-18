# RUNBOOK

**Status:** Live / Last updated 2026-06-18

Operational runbook for the low-code/no-code BPM platform. This reflects the **MVP as
built**: a TypeScript-first modular monolith that executes directly on Node.js with an
**in-memory** persistence layer and a **mock** LLM provider. There is no database, message
queue, or UI yet — those are post-MVP (see [§6](#6-operational-concerns) and
[`ROADMAP.md`](./ROADMAP.md)).

> Safety first: never call real LLM providers in tests, never commit secrets, and treat
> every published process version as immutable. See [Safety Reminders](#8-safety-reminders).

---

## Table of Contents

1. [Prerequisites](#1-prerequisites)
2. [Local Setup](#2-local-setup)
3. [Common Commands](#3-common-commands)
4. [Fresh VM Setup](#4-fresh-vm-setup)
5. [Running the Demo Workflow](#5-running-the-demo-workflow)
6. [Operational Concerns](#6-operational-concerns)
7. [Troubleshooting](#7-troubleshooting)
8. [Safety Reminders](#8-safety-reminders)
9. [Continuous Integration](#9-continuous-integration)
10. [References](#10-references)

---

## 1. Prerequisites

The MVP has a deliberately tiny footprint — only Node.js and Git are required.

| Dependency | Version | Notes |
|---|---|---|
| Node.js | **≥ 22.7** | The app runs TypeScript natively via `--experimental-transform-types`, which exists from Node 22.7. Node 22 LTS or 24 both work. Use `nvm`/`fnm` for reproducibility. |
| npm | bundled with Node | `package-lock.json` is committed; use `npm ci` for reproducible installs. |
| Git | any recent | Version control. |

**Not required for the MVP:** PostgreSQL, Redis, Docker. Persistence is in-memory and
resets every process start, which is what makes local/test runs fully self-contained. A
Postgres-backed `Store` can be dropped in later behind the existing `Repository` interface
without touching domain services.

---

## 2. Local Setup

1. **Clone and install dependencies.**

   ```bash
   git clone https://github.com/gregmyers134/lc-nc-harness.git
   cd lc-nc-harness
   npm ci                 # or: npm install
   ```

2. **Create the environment file from the example.**

   ```bash
   cp .env.example .env
   ```

   Populate `.env` with **fake/test values only**. Never put real provider keys or
   production secrets in this file. Variables the MVP reads:

   | Variable | Example (fake) | Purpose |
   |---|---|---|
   | `NODE_ENV` | `development` | Environment selector. |
   | `LLM_PROVIDER` | `mock` | Selects the mock LLM provider (the only provider wired in the MVP). |
   | `LLM_API_KEY` | `test-fake-key-do-not-use` | Placeholder only; the mock provider ignores it. Real keys belong in a secret manager, never in git. |

3. **Run the verification suite.**

   ```bash
   npm test               # node:test — 63 tests across all slices, incl. E2E
   npm run typecheck
   npm run lint
   npm run build
   ```

4. **Run the demo and boot the app.**

   ```bash
   npm run seed           # publishes + runs the demo workflow, prints the audit timeline
   npm start              # composition-root health check (no HTTP server yet)
   ```

There is **no migration or DB seed step** — `npm run seed` provisions a workspace, publishes
the demo process, and runs it end-to-end entirely in memory.

---

## 3. Common Commands

Actual package scripts (see [`package.json`](../package.json)).

| Command | Purpose |
|---|---|
| `npm start` | Boot the app (composition-root health check). |
| `npm run dev` | Boot in watch mode. |
| `npm run seed` | Provision the demo workspace, publish the demo workflow, run it end-to-end, and print the audit timeline. |
| `npm test` | Run the full `node:test` suite (unit + integration + E2E). Mock LLM provider only. |
| `npm run typecheck` | `tsc --noEmit`. |
| `npm run lint` | ESLint. |
| `npm run build` | Type-emit to `dist/` (excludes tests, fixtures, and `seed.ts`). |

Quality gates that must pass for every `/goal` or PR:

```bash
npm test
npm run lint
npm run typecheck
npm run build
```

E2E coverage lives **inside** `npm test` (see `src/testing-fixtures/seed.test.ts`); there is
no separate `test:e2e` script in the MVP. Never delete, skip, or weaken tests to make them
pass (see [`AGENTS.md`](../AGENTS.md) §17).

---

## 4. Fresh VM Setup

The app runs on **Linux, macOS, or Windows** (anything Node ≥ 22.7 supports). Linux example
on a clean Ubuntu 22.04/24.04 VM:

```bash
# 1. Install Node 22 LTS via nvm
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
source ~/.bashrc
nvm install 22
node --version            # must be >= v22.7

# 2. Clone and install
git clone https://github.com/gregmyers134/lc-nc-harness.git
cd lc-nc-harness
npm ci
cp .env.example .env

# 3. Verify
npm test                  # expect: 63 pass / 0 fail
npm run seed              # expect: demo runs to "completed" with a full audit timeline
```

Notes:
- **Windows:** identical steps in PowerShell, or use WSL2 and follow the Ubuntu steps verbatim (WSL2 is smoother).
- **No services to provision** — in-memory persistence means each run is isolated and resets, ideal for a throwaway VM.
- If you only have the working tree (no remote access), bundle a clean copy with
  `git archive --format=tar.gz -o bpm.tar.gz HEAD` and copy that over — it excludes
  `node_modules`, `.git`, and untracked files.

---

## 5. Running the Demo Workflow

The canonical demo —
`Start → Intake Form → AI Agent Review → Manager Approval → [decision] → Notification → End`
— is driven programmatically by `npm run seed` (there is no UI yet). The runner lives in
[`src/testing-fixtures/seed.ts`](../src/testing-fixtures/seed.ts) and exercises the real
services, not stubs.

What `npm run seed` does, step by step:

1. **Provision.** Bootstraps a workspace, default RBAC roles, an admin and a manager user, an
   intake form, and the reviewer agent definition.
2. **Publish.** Creates a process definition, sets the demo graph as its draft, validates the
   graph against the [§8.2](../AGENTS.md) invariants, and publishes an **immutable**,
   hash-stamped `ProcessVersion`.
3. **Start a run.** The run enters `start`, advances to the Intake Form task, and **pauses**
   (status `waiting`).
4. **Submit intake.** The form result is written into run variables under its output key.
5. **AI Agent Review (mock provider).** The runtime enters the `ai_agent_action` node and
   executes through the **mock LLM provider**. Output is schema-validated, the tool allowlist
   is enforced, and an `AgentRun` is recorded. **No real LLM call occurs.**
6. **Manager Approval.** A `WorkItem` is created carrying the AI recommendation as context,
   **separate** from the human decision. The approver decides; the run branches on the
   `condition` node.
7. **Notification.** On the approve branch, the `notification` node emits with an idempotency
   key; the reject branch routes straight to an end node (no notification).
8. **Completion + audit.** The run reaches an `end` node and completes. The seed prints the
   full chronological audit timeline.

To see both branches, the seed runs a high-value request (AI recommends *reject*). The E2E
tests cover the *approve* path, the *reject* branch, AI-recommends/human-decides separation,
audit completeness/ordering, and published-version integrity.

---

## 6. Operational Concerns

What the MVP implements today:

- **Deterministic execution.** The runtime is a single-token engine; every step transition is
  persisted to the `Store` and every transition emits an `AuditEvent`.
- **Idempotency keys for side effects.** The `notification` node stamps an idempotency key so
  retries do not duplicate the effect.
- **Failure handling.** Node failures fail the run (or continue, per the node's
  `failurePolicy`); nothing fails silently. AI output that violates the schema or calls a
  forbidden tool is **quarantined**, never returned to the workflow.
- **Injectable time.** A `Clock` abstraction keeps audit/run timestamps deterministic in tests.

Deferred to post-MVP (tracked in [`ROADMAP.md`](./ROADMAP.md)):

- Durable persistence (Postgres/Prisma behind the `Repository` interface).
- A background job worker / durable runtime loop surviving restarts.
- HTTP API and the visual designer/forms/task-inbox UI.
- Structured logging sink and metrics export.
- RBAC **enforcement** at service entry points (roles/permissions are defined and seeded but
  not yet checked).

---

## 7. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` on `npm start`/`npm run seed`/`npm test` | Node version < 22.7 (native TS execution unsupported) | Install Node ≥ 22.7 (`nvm install 22`); re-check `node --version`. |
| `Cannot find type definition file for 'node'` on typecheck/build | `@types/node` not installed | Run `npm ci` (it is a dev dependency). |
| `ExperimentalWarning: Type Stripping is an experimental feature` | Expected on Node 22/24 for native TS execution | Harmless; ignore. Filter with `--no-warnings` if noisy. |
| Publish blocked with validation errors | Graph violates an invariant (no start/end, disconnected node, unconfigured AI action, missing webhook permission policy, etc.) | Read the issue `code`/`message`; fix the draft per [`AGENTS.md`](../AGENTS.md) §8.2; revalidate. |
| AI output rejected/quarantined | Output failed `outputSchema` validation, wasn't JSON, or called a forbidden tool | Inspect the `AgentRun` record (`status`, `error`); correct the mock fixture or the output schema. |
| `npm ci` fails with lockfile mismatch | `package.json` changed without updating the lock | Run `npm install` to refresh `package-lock.json`, then commit it. |
| Tests appear to reach the network | A real provider leaked into the test path | Only `MockLLMProvider` is wired; ensure no code constructs a real provider. The mock has no network access by design. |

---

## 8. Safety Reminders

- **Never call real LLM providers in tests.** Use the `MockLLMProvider` / provider
  abstraction ([`AGENTS.md`](../AGENTS.md) §9, §17).
- **Never commit secrets.** Use environment variables and a secret-manager abstraction;
  fake/test keys only in local examples; never expose provider keys to frontend code
  ([`AGENTS.md`](../AGENTS.md) §10.4).
- **Published versions are immutable.** Edits create a new draft/version; a running workflow
  always references a specific immutable, hash-stamped `ProcessVersion`
  ([`AGENTS.md`](../AGENTS.md) §4.2).
- **AI is an action, not an orchestrator.** AI actions return structured output for the
  runtime to act on; they never mutate workflow state, publish versions, change permissions,
  or send external messages except through typed, permissioned, audited tools
  ([`AGENTS.md`](../AGENTS.md) §4.1, §9.2).
- **Audit everything.** Every meaningful event emits an `AuditEvent`
  ([`AGENTS.md`](../AGENTS.md) §4.3).

---

## 9. Continuous Integration

CI runs on every push and pull request via
[`.github/workflows/ci.yml`](../.github/workflows/ci.yml). It installs with `npm ci` and runs
the same gates as local development — lint, typecheck, tests, build, and a `npm run seed`
smoke check — across a Node version matrix (22 and 24).

Reproduce CI locally:

```bash
npm ci
npm run lint
npm run typecheck
npm test
npm run build
npm run seed
```

---

## 10. References

- [`AGENTS.md`](../AGENTS.md) — master coding-agent instructions (sections 5, 16, 17, 20).
- [`CLAUDE.md`](../CLAUDE.md) — project operating rules.
- [`README.md`](../README.md) — overview, stack, and quick start.
- [`ROADMAP.md`](./ROADMAP.md) — phased delivery plan and goal mapping.
- [`SPEC.md`](./SPEC.md) — product specification and acceptance scenarios.
- [`ARCHITECTURE.md`](./ARCHITECTURE.md) — module boundaries and runtime invariants.
- [`SECURITY_MODEL.md`](./SECURITY_MODEL.md) — RBAC, LLM security, secrets policy.
- [`TESTING_STRATEGY.md`](./TESTING_STRATEGY.md) — test layers and golden-path seed.
