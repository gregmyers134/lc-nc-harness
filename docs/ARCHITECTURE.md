# ARCHITECTURE.md — BPM Platform with AI Agent Actions

**Status:** Draft / Last updated 2026-06-17

This document is the authoritative architecture reference for the low-code/no-code BPM
platform defined in [`AGENTS.md`](../AGENTS.md) and [`CLAUDE.md`](../CLAUDE.md). It is a
**planning document only** and contains no application code. It MUST be kept aligned with the
implemented system; every implementation `/goal` that changes architecture updates this file.

The platform's north star (per AGENTS.md §23):

> Business users configure workflows. The workflow engine executes deterministic state
> transitions. AI agents provide structured recommendations/actions within strict
> boundaries. Humans approve material business decisions. Every step is versioned,
> permissioned, and audited.

---

## Table of Contents

1. [Architecture Overview](#1-architecture-overview)
2. [Recommended Stack](#2-recommended-stack)
3. [Module Map](#3-module-map)
4. [Module Dependency Rules](#4-module-dependency-rules)
5. [Key Architectural Invariants](#5-key-architectural-invariants)
6. [Request / Runtime Flow Diagrams](#6-request--runtime-flow-diagrams)
7. [Data & Persistence Strategy](#7-data--persistence-strategy)
8. [Provider Abstraction](#8-provider-abstraction)
9. [Environments & Config](#9-environments--config)
10. [Cross-Cutting Concerns & Risks](#10-cross-cutting-concerns--risks)
11. [References](#11-references)

---

## 1. Architecture Overview

The MVP is a **TypeScript-first modular monolith** (per AGENTS.md §5). A single deployable
backend hosts all modules; a single frontend app hosts the visual builder and operational
UIs. Modules are logically isolated with explicit boundaries and dependency rules, but they
run in one process and share one PostgreSQL database.

### Why a modular monolith now

- **Fast iteration on a tightly coupled domain.** The visual builder, typed APIs, schema
  validation, graph validation, runtime, and audit are highly interdependent during MVP.
  A monolith avoids premature network boundaries, distributed transactions, and cross-service
  schema drift while the contracts are still moving.
- **Determinism and auditability are easier in-process.** The workflow engine must produce
  deterministic state transitions and emit an audit event for every transition (AGENTS.md
  §4.1, §4.3). Keeping the engine, its persistence, and the audit log in one transactional
  boundary makes "every transition is recorded atomically" straightforward.
- **One database, strong invariants.** Immutable published versions, `immutableHash`
  integrity, and tenant isolation are enforced with database constraints and shared
  repository code rather than eventual consistency across services.
- **Lower operational surface.** One service to build, test, seed, and run locally — which
  matches the MVP operational requirements (AGENTS.md §20).

### Seams for later extraction

The module boundaries are designed as **future service seams**. We do not build services
now, but we keep these seams clean so they can be extracted under load without a rewrite:

| Seam | Why it is a likely first extraction |
|---|---|
| `workflow-runtime` worker | Long-running, CPU/IO heavy, benefits from horizontal scaling (AGENTS.md §20 later phase). |
| `ai-agent-actions` execution | External latency, cost/rate limits, and isolation from the deterministic engine. |
| `connectors` execution | External side effects, untrusted networks, sandboxing needs. |
| `audit` ingestion | Append-only, high-volume, read-optimized; candidate for its own store. |

Extraction rules to keep the seams real:

1. Cross-module calls go through a module's **public service interface**, never its internal
   files or its tables directly.
2. No module reaches into another module's database tables; ownership is exclusive.
3. Side-effecting work is already expressed as **jobs** behind a durable job abstraction, so a
   job can later be dispatched to a remote worker without changing callers.
4. All inter-module contracts (node config, form schema, AI I/O) are **schema-versioned**, so
   a future network hop carries a versioned payload.

---

## 2. Recommended Stack

Default stack for a greenfield MVP (restated from AGENTS.md §5). **If the repository already
has a stack, use it — do not introduce a framework migration without explicit approval.**

| Concern | Default choice | Notes |
|---|---|---|
| Frontend | React via **Next.js** or **Vite React** | Visual builder + operational UIs. |
| Graph editor | **React Flow** (Rete.js-style typed-graph architecture) | Typed nodes, ports, edges, validation, serialization, versioning. |
| Forms | **JSON Schema + Zod**, TanStack Form / Formily-inspired patterns | Schema-backed, validated, versioned, linked to data objects and task nodes. |
| Backend | **Node.js / TypeScript** API | Modular monolith; typed service interfaces. |
| Database | **PostgreSQL** | Single shared DB with per-module table ownership. |
| ORM | **Prisma** (or equivalent) | Migrations, typed access, repository layer. |
| Queue / jobs | **BullMQ + Redis**, or a **simple durable job abstraction** for MVP | Runtime loop, AI actions, connectors, notifications as durable jobs. |
| Auth | **Auth.js / Clerk / Supertokens / Keycloak / Logto**-style | Choose per deployment needs; multi-tenant identity + sessions. |
| Tests | **Vitest/Jest** (unit/integration) + **Playwright** (E2E) | Integration tests use a test database. |
| LLM provider | **Provider interface with a MockProvider first** | No real external LLM calls in tests (AGENTS.md §9.2, §17). |
| Validation | **Zod / JSON Schema** | Node configs, form schemas, AI I/O are versioned contracts (AGENTS.md §18). |
| Audit | **Append-only `audit_events` table** | Platform feature, not an afterthought (AGENTS.md §4.3). |

> Stack rule (AGENTS.md §5): *"If the repository already has a stack, use the existing stack.
> Do not introduce a framework migration without explicit approval."*

---

## 3. Module Map

The platform is implemented as the explicit modules from AGENTS.md §6. Features must not
sprawl across unrelated files.

### 3.1 Responsibilities

| Module | Responsibility |
|---|---|
| `workspaces` | Tenant/workspace boundary. |
| `auth` | Identity, sessions, auth provider integration. |
| `rbac` | Roles, permissions, policies, resource checks. |
| `data-objects` | User-defined business objects and records. |
| `forms` | Schema-backed forms and field validation. |
| `process-definitions` | Drafts, versions, graph schema, publish lifecycle. |
| `process-designer` | Visual editor, node config panels, validation UI. |
| `workflow-runtime` | Starts runs, advances nodes, persists execution state. |
| `work-items` | Human tasks, assignments, due dates, completion. |
| `actions` | Generic action registry and typed execution contract. |
| `ai-agent-actions` | AI action definitions, execution, schemas, provider abstraction. |
| `connectors` | External systems, webhooks, APIs, MCP tools. |
| `audit` | Append-only event timeline. |
| `notifications` | Email/Slack/in-app notifications. |
| `admin` | Workspace settings, roles, providers, environment config. |
| `testing-fixtures` | Seed workflows, mock providers, golden-path tests. |

### 3.2 Proposed directory layout

```text
/modules
  /workspaces
  /auth
  /rbac
  /data-objects
  /forms
  /process-definitions
  /process-designer        # frontend builder + config panels + validation UI
  /workflow-runtime
  /work-items
  /actions
  /ai-agent-actions
  /connectors
  /audit
  /notifications
  /admin
  /testing-fixtures
```

Each backend module is expected to expose a consistent internal shape so boundaries stay
clean and seams stay extractable:

```text
/modules/<module>
  index.ts            # public surface ONLY — exported service interface(s) + types
  service.ts          # use-cases / orchestration (other modules call this)
  repository.ts       # owns this module's tables; no other module touches them
  schema/             # Zod / JSON Schema contracts (schema-versioned)
  routes.ts           # HTTP/RPC handlers (thin; delegate to service)
  jobs/               # durable job handlers for side-effecting work (where applicable)
  __tests__/          # unit + integration tests, mocks/fixtures
```

> Rule: a module is consumed **only** through its `index.ts` public surface. Importing another
> module's `repository.ts`, internal files, or tables is prohibited.

---

## 4. Module Dependency Rules

Dependencies flow **inward toward the deterministic core and downward toward platform
primitives**. Higher-level/UI modules may depend on lower-level domain modules; the reverse is
forbidden. `audit` and `rbac` are cross-cutting and may be depended on widely, but they never
depend on domain modules.

### 4.1 Allowed dependency direction (summary)

```text
process-designer ──▶ process-definitions ──▶ forms, data-objects
                                   │
workflow-runtime ──▶ process-definitions (read immutable versions only)
        │  ├──▶ work-items
        │  ├──▶ actions ──▶ ai-agent-actions   (AI execution)
        │  │              └▶ connectors          (external side effects)
        │  └──▶ notifications (via actions/connectors)
        ▼
      audit  ◀── (every module emits events here)
      rbac   ◀── (every protected operation checks here)
   workspaces ◀── (every domain row is workspace-scoped)
      auth   ◀── (request identity)
```

### 4.2 Hard rules

1. **`workflow-runtime` is deterministic.** It performs **no** external I/O itself. It reads
   immutable process versions, computes the next state, persists `StepRun`/`WorkflowRun`
   transitions, emits audit events, and **delegates** any side-effecting work to jobs handled
   by `actions` → (`ai-agent-actions` | `connectors` | `notifications`). The engine's core
   transition function is pure with respect to its inputs (definition + current state +
   completed step outputs).
2. **Only `ai-agent-actions` and `connectors` perform external side effects.** All external
   calls (LLM providers, HTTP APIs, webhooks, MCP tools, email/Slack) happen exclusively in
   these two modules (and `notifications` delegates to `connectors`), always via a **typed,
   permissioned, audited action** (AGENTS.md §4.1, §8.3, §11.4).
3. **AI may never directly mutate platform state.** AI Agent Actions must NOT update workflow
   state, publish process versions, change permissions, write business records, or send
   external messages — except through a typed, permissioned, audited tool/action explicitly
   granted in `allowedTools` (AGENTS.md §4.1, §9.2).
4. **`process-definitions` is the source of truth for graphs and lifecycle.** Published
   versions are immutable; the runtime reads them but never writes them.
5. **`audit` is append-only and depends on nothing domain-specific.** Every meaningful
   operation in every module emits an `AuditEvent` (AGENTS.md §4.3).
6. **`rbac` gates every protected operation** and must not depend on the modules it protects.
7. **Tenant scoping is mandatory.** Every domain repository query is scoped by `workspaceId`;
   cross-workspace access is forbidden.
8. **No cyclic dependencies.** If two modules need each other, the shared contract moves into a
   schema package or into `actions` as a typed interface.

### 4.3 Side-effect mediation

```text
workflow-runtime (deterministic)
        │  emits a job: "execute action X with input I, idempotencyKey K"
        ▼
   actions (registry + typed execution contract; RBAC + policy check)
        ├──▶ ai-agent-actions   → LLMProvider (mock in tests) → schema-validate → AgentRun
        └──▶ connectors          → external API / webhook / MCP (idempotent) → result
        ▼
   result returned as step output → runtime advances → audit event
```

The runtime treats every action result as **data**, validates it against the node's output
schema, then decides the next node. AI/connector output never directly triggers a state
mutation; the engine does.

---

## 5. Key Architectural Invariants

These invariants are non-negotiable and are enforced by code, tests, and DB constraints.

1. **Deterministic engine vs. AI-as-action separation** (AGENTS.md §4.1). The workflow engine
   decides *what step is next*. The rules engine decides *which branch is valid*. AI Agent
   Actions only decide *what recommendation/extraction/draft/classification to return*. Humans
   decide *what is approved*. The policy engine decides *whether an AI output may cause a side
   effect*.
2. **Immutable published versions** (AGENTS.md §4.2). Lifecycle is
   `draft → validated → published → deprecated/archived`. Editing a published version is
   impossible; edits create a new draft. Every `WorkflowRun` references one specific immutable
   `ProcessVersion`.
3. **Audit-first** (AGENTS.md §4.3). Every meaningful event emits an append-only `AuditEvent`:
   process/draft/version lifecycle, run start, node enter/exit, task assign/complete, AI
   start/complete/fail, AI prompt/input/output/tool calls (per retention policy), approval
   decisions, external side-effect request/execute/skip, permission denials, errors/retries/
   dead-letters.
4. **Tenant isolation.** All domain rows carry `workspaceId`; all queries are workspace-scoped;
   RBAC checks include the workspace boundary. No query may cross workspaces.
5. **Idempotency keys for side effects** (AGENTS.md §8.3). Every external side effect uses an
   idempotency key so retrying a step never duplicates the effect. The runtime is idempotent:
   re-entering a step does not re-emit completed effects.
6. **Schema-versioned configs** (AGENTS.md §18). Process graph/node configs, form schemas, and
   AI action input/output schemas are versioned contracts (JSON Schema / Zod-derived).
   Breaking changes require a migration or version bump. The runtime declares which graph
   schema versions it supports.
7. **MVP-safe conditions** (AGENTS.md §11.3). Conditions use a safe structured expression
   format (`field`/`operator`/`value`), never arbitrary JavaScript.

---

## 6. Request / Runtime Flow Diagrams

Canonical demo workflow (AGENTS.md §1):

```text
Start → Intake Form → AI Agent Review → Manager Approval → Notification → End
```

### 6.1 Draft → Validate → Publish lifecycle

```text
 process-designer (UI)        process-definitions          audit
        │                            │                       │
  create draft  ─────────────▶  ProcessVersion(status=draft) │
        │                            │ ──── emit: process.created/draft.edited ──▶ │
  edit graph/nodes ───────────▶  update draft (mutable)      │
        │                            │
  request validate ───────────▶  run graph validators §8.2   │
        │                       (1 start, ≥1 end, all reachable,
        │                        valid edges/conditions, forms,
        │                        AI I/O schemas, side-effect policy,
        │                        supported graph schema version)
        │                            │
        │            ┌── invalid ──▶ status stays draft + validationResult (fix hints)
        │            │               │ ── emit: process.validate(failed) ──▶ │
        │            └── valid ────▶ status=validated
        │                            │ ── emit: process.validate(passed) ──▶ │
  publish ────────────────────▶  freeze graph → compute immutableHash
                                     status=published, publishedAt/By set
                                     row becomes IMMUTABLE (DB + app guard)
                                     │ ── emit: process.published ──▶ │
  edit-from-published ────────▶  clone → new ProcessVersion(status=draft, versionNumber+1)
                                     │ ── emit: draft.from_published ──▶ │
```

Attempts to mutate a published version fail (guarded in repository + tested).

### 6.2 Workflow run advancing through nodes (runtime loop / job worker)

```text
  API: start run (RBAC: start_run)        workflow-runtime            durable jobs (BullMQ/Redis)
        │                                       │                            │
        ▼                                       │                            │
  create WorkflowRun(status=running) ──────────▶│                            │
  bind immutable ProcessVersion                 │                            │
        │                                       ▼                            │
        │                              ┌── enter node ◀───── advance ────────┤
        │                              │  (deterministic transition)         │
        │                              ▼                                     │
        │                      ┌───────────────── node type? ───────────────┐
        │                      │                                             │
        │   start ──▶ next     │  form_task / human_task / approval_task:    │
        │                      │    create WorkItem, StepRun(status=waiting) │
        │                      │    WorkflowRun(status=waiting) — PAUSE       │
        │                      │       ▲ resumes on task completion           │
        │                      │                                             │
        │   condition ──▶ evaluate safe expression → pick edge               │
        │                      │                                             │
        │   ai_agent_action / notification / webhook_action:                 │
        │     enqueue durable job ───────────────────────────────────────▶ run job (§6.3)
        │                      │                                  job result ◀┘
        │                      │     validate result vs node output schema    │
        │                      │     persist StepRun(status=completed)         │
        │                      ▼                                             │
        │              emit AuditEvent (node enter/exit, transition)         │
        │                      │                                             │
        └──────────────▶ end node → WorkflowRun(status=completed) ───────────┘
```

Every transition persists a `StepRun` and emits an `AuditEvent`. Human tasks pause the run
until completed; failures retry, route to failure handling, or fail the run per node policy.

### 6.3 AI Agent Action execution path

```text
 workflow-runtime          actions            ai-agent-actions         LLMProvider        audit
       │                     │                      │                  (Mock in tests)      │
  enqueue AI job ──────────▶ │                      │                      │                │
       │            RBAC + policy check             │                      │                │
       │                     │ ──── execute ──────▶ │                      │                │
       │                     │            1. validate input vs inputSchema │                │
       │                     │            2. render system/user prompts    │                │
       │                     │               from templates (allowed vars  │                │
       │                     │               only; inputs are DATA, not    │                │
       │                     │               instructions)                 │                │
       │                     │            3. enforce allowedTools / limits  │                │
       │                     │               (maxTokens, maxCost, timeout)  │                │
       │                     │ ─────── call provider.complete() ──────────▶ │                │
       │                     │                      │            response   │                │
       │                     │            4. validate output vs outputSchema│                │
       │                     │               ├─ valid → structured output  │                │
       │                     │               └─ invalid → reject/quarantine │                │
       │                     │            5. write AgentRun (provider/model,│                │
       │                     │               input/output/toolCalls,        │                │
       │                     │               tokenUsage, costEstimate,      │                │
       │                     │               status) per retention policy   │                │
       │                     │                      │ ── emit: ai.started / ──▶ │
       │                     │                      │      ai.completed/failed   │
       │  result (structured, schema-valid) ◀───────┤                      │                │
  advance: store recommendation as run variable     │                      │                │
  → create Manager Approval WorkItem (human decides) │                      │                │
```

The AI output is **never** allowed to auto-approve, publish, mutate state, or send messages.
It is stored as a recommendation; `Manager Approval` is a human task; the engine routes on the
human decision (`approve` / `reject` / `request_changes`) per AGENTS.md §9.3.

---

## 7. Data & Persistence Strategy

- **PostgreSQL** is the single system of record for the MVP. Each module owns its tables
  exclusively; cross-module reads go through service interfaces, not foreign-table access.
- **Append-only audit table** (`audit_events`): inserts only — no updates or deletes. It holds
  `actorType/actorId`, `eventType`, `entityType/entityId`, `workflowRunId`, `stepRunId`,
  `before`/`after`, `metadata`, `createdAt`, and `workspaceId`. It is indexed for chronological
  per-run and per-entity timeline queries (powering the Audit Timeline UI).
- **Immutable published versions:** on publish, the graph and variables schema are frozen and
  an **`immutableHash`** is computed over the canonical version payload. Application guards and
  DB constraints reject mutations to `published`/`archived` versions. The hash provides
  tamper-evidence and lets runs prove which exact definition they executed.
- **Durable workflow state:** `WorkflowRun` (status, variables, `currentNodeIds[]`, timestamps,
  bound `processVersionId`) and `StepRun` (per-node status, input, output, error, attempt,
  timestamps) persist every transition. This makes runs resumable across worker restarts and
  enables idempotent retries.
- **AI execution records:** `AgentRun` rows capture provider/model, input/output, tool calls,
  token usage, cost estimate, status, and timing — written for every AI action subject to
  retention/redaction policy.
- **Idempotency:** side-effecting jobs carry an idempotency key persisted with the `StepRun`,
  so a retried step reuses the prior result rather than re-issuing the effect.
- **Migrations:** schema changes are managed via the ORM's migration tooling; test/dev
  databases support deterministic reset + seed (AGENTS.md §20).

---

## 8. Provider Abstraction

AI execution sits behind an `LLMProvider` interface so the deterministic engine and tests
never depend on a real vendor.

```text
interface LLMProvider {
  name: string
  complete(request): Promise<{
    output: string | structured,   // validated against the action's outputSchema
    toolCalls?: ToolCall[],
    usage: { tokens, costEstimate },
    finishReason
  }>
}
```

- **MockProvider is used in ALL tests** (unit, integration, E2E, security). It returns
  deterministic, fixture-driven outputs and can simulate: schema-valid output, schema-invalid
  output (to test rejection/quarantine), forbidden tool-call attempts, prompt-injection
  payloads, timeouts, and cost/limit breaches.
- **Real providers (OpenAI/Anthropic/etc.) live behind config** and are only wired in
  non-test environments. They are never instantiated in the test path.
- **No real external LLM calls in tests** (AGENTS.md §9.2, §10.1, §17). CI must keep the
  test path on the mock provider.
- **Tool access** is mediated by `allowedTools`/`forbiddenTools` on the action definition; the
  provider abstraction surfaces tool-call intents back to `ai-agent-actions`, which enforces
  the allowlist and routes execution to permissioned, audited `connectors`.

---

## 9. Environments & Config

- **Environment separation:** `local`, `dev`, and `test` are distinct, each with its own
  database/config. `test` always uses the MockProvider and a resettable, seedable database.
- **Configuration via environment variables / secret manager abstraction.** Provider keys,
  DB URLs, and auth secrets are read from env/secret manager — never hard-coded.
- **No secrets in the frontend.** Provider keys and any privileged credentials live only in
  the backend; the frontend receives no LLM/provider keys (AGENTS.md §10.4).
- **Secrets policy:** never commit secrets, never print them in logs, use fake/test keys in
  local examples, and run secret scanning in CI (AGENTS.md §10.4, §10.1).
- **Deterministic seed workflow:** the `Demo: Intake → AI Review → Manager Approval` workflow
  is seeded in local/dev/test and must be runnable end-to-end (AGENTS.md §16.2).
- **Background execution:** a job worker (or simple runtime loop for MVP) processes durable
  jobs in every environment so runs advance the same way locally and in CI.

---

## 10. Cross-Cutting Concerns & Risks

| Concern | Approach | Primary risk if neglected |
|---|---|---|
| **Security (LLM)** | Treat all LLM inputs/outputs as untrusted; schema-validate every output; tool allowlists; output escaping before render; redaction of sensitive fields; prompt-injection test fixtures (AGENTS.md §10.1–§10.2). | Prompt injection causes excessive agency / data exfiltration. |
| **Audit** | Append-only `audit_events` written in the same transaction as the operation; chronological timeline UI distinguishes human / system / AI / connector events. | Non-auditable runs; broken compliance posture. |
| **RBAC** | `rbac` gates every protected operation across the MVP roles (`workspace_admin`, `process_admin`, `process_designer`, `process_viewer`, `task_worker`, `approver`, `auditor`, `integration_admin`, `ai_admin`); tests prove unauthorized rejection (AGENTS.md §10.3). | Privilege escalation; cross-tenant access. |
| **Idempotency** | Idempotency keys on every side effect; idempotent step re-entry; persisted job results (AGENTS.md §8.3). | Duplicate emails/payments/webhooks on retry. |
| **Tenant isolation** | `workspaceId` on every row and query; RBAC includes workspace boundary. | Cross-workspace data leakage. |
| **Observability / structured logging** | Structured logs, error handling, basic metrics hooks; correlate by `workflowRunId`/`stepRunId` (AGENTS.md §20). | Undiagnosable failures in long-running runs. |
| **Determinism** | Engine performs no external I/O; side effects are jobs; transitions are reproducible from definition + state. | Non-reproducible runs; flaky audits. |
| **Cost/rate limits** | `maxTokens`, `maxCost`, `timeoutSeconds`, retry policy enforced before/around provider calls. | Runaway AI spend; latency cascades. |
| **Schema/version drift** | Schema-versioned node/form/AI contracts; supported graph schema version declared by runtime; migrations for breaking changes. | Old runs break under new code. |

---

## 11. References

Sibling documents (maintained alongside this one; see AGENTS.md §13):

- [`SPEC.md`](./SPEC.md) — feature spec and acceptance criteria.
- [`DOMAIN_MODEL.md`](./DOMAIN_MODEL.md) — entities, relationships, persistence detail.
- [`WORKFLOW_ENGINE.md`](./WORKFLOW_ENGINE.md) — graph validation, runtime semantics, idempotency.
- [`AI_AGENT_ACTIONS.md`](./AI_AGENT_ACTIONS.md) — AI action contract, provider abstraction, policies.
- [`SECURITY_MODEL.md`](./SECURITY_MODEL.md) — LLM security, prompt injection, secrets, RBAC.
- [`RBAC_MATRIX.md`](./RBAC_MATRIX.md) — role-to-permission matrix.
- [`AUDIT_MODEL.md`](./AUDIT_MODEL.md) — audit event types, retention, timeline.
- [`TESTING_STRATEGY.md`](./TESTING_STRATEGY.md) — test layers, golden-path seed, security tests.
- [`RUNBOOK.md`](./RUNBOOK.md) — local setup, seeding, operations.
- [`ROADMAP.md`](./ROADMAP.md) — MVP scope and deferred items.

> Source baseline: architecture and module boundaries derive from [`AGENTS.md`](../AGENTS.md)
> §§4–11, §16, §18, §20 and the project-specific rules in [`CLAUDE.md`](../CLAUDE.md).
