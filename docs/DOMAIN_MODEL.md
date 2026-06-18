# Domain Model

**Status:** Draft / Last updated 2026-06-17

This document specifies the canonical domain model for the low-code/no-code BPM platform in which AI agents are governed workflow **actions** (never uncontrolled orchestrators). It expands [AGENTS.md](../AGENTS.md) section 7 (Domain Model), section 8 (Workflow Semantics), and section 9 (AI Agent Action Contract) into concrete entities, field tables, relationships, and invariants.

> Planning document only. No application code is implied to exist yet. Types are recommendations for a TypeScript-first / PostgreSQL + Prisma-style stack (see [ARCHITECTURE.md](./ARCHITECTURE.md)).

---

## Table of Contents

1. [Design Principles](#1-design-principles)
2. [Entity Catalog](#2-entity-catalog)
   - [2.1 Workspace](#21-workspace)
   - [2.2 User](#22-user)
   - [2.3 WorkspaceMembership](#23-workspacemembership)
   - [2.4 Role](#24-role)
   - [2.5 DataObject](#25-dataobject)
   - [2.6 DataRecord](#26-datarecord)
   - [2.7 FormDefinition](#27-formdefinition)
   - [2.8 ProcessDefinition](#28-processdefinition)
   - [2.9 ProcessVersion](#29-processversion)
   - [2.10 Node](#210-node)
   - [2.11 Edge](#211-edge)
   - [2.12 WorkflowRun](#212-workflowrun)
   - [2.13 StepRun](#213-steprun)
   - [2.14 WorkItem](#214-workitem)
   - [2.15 ActionDefinition](#215-actiondefinition)
   - [2.16 AgentDefinition](#216-agentdefinition)
   - [2.17 AgentRun](#217-agentrun)
   - [2.18 AuditEvent](#218-auditevent)
3. [Enum Reference](#3-enum-reference)
4. [Entity-Relationship Diagram](#4-entity-relationship-diagram)
5. [Tenant Isolation](#5-tenant-isolation)
6. [Canonical Demo Flow](#6-canonical-demo-flow)
7. [References](#7-references)

---

## 1. Design Principles

The data model exists to make four product invariants enforceable at the storage layer (see [AGENTS.md](../AGENTS.md) sections 4 and 23):

1. **AI is an action, not the engine.** The workflow engine performs deterministic state transitions. AI agents only produce structured outputs recorded in `AgentRun`; they never mutate `WorkflowRun`/`StepRun` directly.
2. **Published versions are immutable.** Lifecycle is `draft → validated → published → archived`. Once `published`, a `ProcessVersion` (and its `Node`/`Edge` children) is frozen and stamped with an `immutableHash`. New edits create a new draft version.
3. **Audit is first-class.** Every meaningful transition emits an append-only `AuditEvent`. See [AUDIT_MODEL.md](./AUDIT_MODEL.md).
4. **Tenant isolation.** Every business entity is scoped by `workspaceId`. See [§5](#5-tenant-isolation).

Conventions used in the field tables below:

| Convention | Meaning |
|---|---|
| `cuid` | Collision-resistant unique id (cuid2 / equivalent). Used for all primary keys. |
| `uuid` | Acceptable alternative id type where a standard UUID is preferred (e.g. external interop). |
| `Json` | PostgreSQL `jsonb` column holding a validated schema/graph/config/values payload. |
| `timestamptz` | Timezone-aware timestamp. |
| `enum(...)` | Constrained string enum; see [§3](#3-enum-reference). |
| `FK → X.id` | Foreign key to entity `X`. |
| Soft fields | `createdAt`/`updatedAt` are present on mutable entities; immutable entities freeze them. |

---

## 2. Entity Catalog

### 2.1 Workspace

**Purpose:** The tenant boundary. Every other business entity belongs to exactly one workspace. All authorization, audit, and data scoping start here.

| Field | Type | Notes |
|---|---|---|
| `id` | `cuid` (PK) | Workspace identifier. |
| `name` | `string` | Display name. |
| `slug` | `string` | URL-safe unique handle (optional but recommended). |
| `createdAt` | `timestamptz` | Creation time. |
| `updatedAt` | `timestamptz` | Last settings update. |

**Relationships:** 1:N to `User` (via `WorkspaceMembership`), `Role`, `DataObject`, `FormDefinition`, `ProcessDefinition`, `WorkflowRun`, `ActionDefinition`, `AgentDefinition`, `AuditEvent`.

**Invariants:**
- Root of tenant isolation; `id` appears as `workspaceId` on all scoped entities.
- Deleting a workspace must cascade or archive all child data (MVP: archive, never hard-delete audit).

---

### 2.2 User

**Purpose:** A globally unique human identity. Users join workspaces through memberships; a single user may belong to many workspaces.

| Field | Type | Notes |
|---|---|---|
| `id` | `cuid` (PK) | User identifier. |
| `email` | `string` | Unique login email (case-insensitive). |
| `displayName` | `string` | Human-readable name. |
| `status` | `enum(active, invited, disabled)` | Account state. |
| `createdAt` | `timestamptz` | Creation time. |
| `updatedAt` | `timestamptz` | Last profile change. |

**Relationships:** N:M to `Workspace` via `WorkspaceMembership`. Referenced by `ProcessVersion.publishedBy`, `WorkflowRun.startedBy`, `WorkItem.assignedToUserId`/`completedBy`, `DataRecord.createdBy`/`updatedBy`, `AuditEvent.actorId` (when `actorType = user`).

**Invariants:**
- `email` is globally unique and not workspace-scoped (a person is one identity across tenants).
- A `User` carries no permissions on its own; permissions derive from `Role` via membership.

---

### 2.3 WorkspaceMembership

**Purpose:** Join entity binding a `User` to a `Workspace` with a `Role`. This is where tenant-scoped authorization is rooted.

| Field | Type | Notes |
|---|---|---|
| `id` | `cuid` (PK) | Membership identifier. |
| `workspaceId` | `cuid` (FK → Workspace.id) | Tenant scope. |
| `userId` | `cuid` (FK → User.id) | Member. |
| `roleId` | `cuid` (FK → Role.id) | Assigned role within this workspace. |
| `status` | `enum(active, invited, suspended)` | Membership state. |
| `invitedBy` | `cuid?` (FK → User.id) | Who invited the member. |
| `createdAt` | `timestamptz` | Join time. |
| `updatedAt` | `timestamptz` | Last role/status change. |

**Relationships:** Many-to-one to `Workspace`, `User`, and `Role`.

**Invariants:**
- Unique on (`workspaceId`, `userId`) — one membership per user per workspace (MVP: single role per membership; multi-role can be modeled later as N:M).
- Role must belong to the same `workspaceId`.

---

### 2.4 Role

**Purpose:** A named permission set within a workspace. Drives all RBAC checks (see [RBAC_MATRIX.md](./RBAC_MATRIX.md)).

| Field | Type | Notes |
|---|---|---|
| `id` | `cuid` (PK) | Role identifier. |
| `workspaceId` | `cuid` (FK → Workspace.id) | Tenant scope. |
| `name` | `string` | e.g. `workspace_admin`, `process_designer`, `approver`, `auditor`, `ai_admin`. |
| `permissions` | `Json` (`string[]`) | Permission keys granted (e.g. `process.publish`, `audit.view`, `ai.config`). |
| `isSystem` | `boolean` | True for seeded default roles that cannot be deleted. |
| `createdAt` | `timestamptz` | Creation time. |
| `updatedAt` | `timestamptz` | Last edit. |

**Relationships:** 1:N to `WorkspaceMembership`. Optionally referenced by `WorkItem.assignedToRoleId` for role-based task assignment.

**Invariants:**
- Unique on (`workspaceId`, `name`).
- Seeded MVP roles (per [AGENTS.md](../AGENTS.md) 10.3): `workspace_admin`, `process_admin`, `process_designer`, `process_viewer`, `task_worker`, `approver`, `auditor`, `integration_admin`, `ai_admin`.

---

### 2.5 DataObject

**Purpose:** A user-defined business object (schema) — e.g. "Purchase Request", "Invoice". Records of this object hold business data referenced by forms and workflows.

| Field | Type | Notes |
|---|---|---|
| `id` | `cuid` (PK) | Object identifier. |
| `workspaceId` | `cuid` (FK → Workspace.id) | Tenant scope. |
| `name` | `string` | Object name (unique per workspace). |
| `schema` | `Json` | JSON Schema describing fields and types. |
| `version` | `int` | Schema version, incremented on breaking change. |
| `createdAt` | `timestamptz` | Creation time. |
| `updatedAt` | `timestamptz` | Last edit. |

**Relationships:** 1:N to `DataRecord`.

**Invariants:**
- Unique on (`workspaceId`, `name`).
- `schema` must be a valid JSON Schema; `DataRecord.values` validate against the object's schema at `version`.

---

### 2.6 DataRecord

**Purpose:** A concrete instance of a `DataObject` — the actual business data created/edited by users or workflows.

| Field | Type | Notes |
|---|---|---|
| `id` | `cuid` (PK) | Record identifier. |
| `workspaceId` | `cuid` (FK → Workspace.id) | Tenant scope. |
| `dataObjectId` | `cuid` (FK → DataObject.id) | Parent object. |
| `values` | `Json` | Field values, validated against the object schema. |
| `schemaVersion` | `int` | DataObject.version the values were validated against. |
| `createdBy` | `cuid` (FK → User.id) | Author. |
| `updatedBy` | `cuid` (FK → User.id) | Last editor. |
| `createdAt` | `timestamptz` | Creation time. |
| `updatedAt` | `timestamptz` | Last edit. |

**Relationships:** Many-to-one to `DataObject` and `Workspace`. May be referenced by `WorkflowRun.variables` payloads and `WorkItem.result`.

**Invariants:**
- `values` must validate against `DataObject.schema` at `schemaVersion`.
- `workspaceId` must match the parent `DataObject.workspaceId`.

---

### 2.7 FormDefinition

**Purpose:** A schema-backed form used by `form_task` nodes for data capture. Versioned so published processes reference a stable form shape.

| Field | Type | Notes |
|---|---|---|
| `id` | `cuid` (PK) | Form identifier. |
| `workspaceId` | `cuid` (FK → Workspace.id) | Tenant scope. |
| `name` | `string` | Form name (unique per workspace). |
| `schema` | `Json` | JSON Schema: field types (text, number, date, select, checkbox, textarea), required flags, validation rules, defaults. |
| `uiSchema` | `Json` | Layout/ordering/widget hints (no business logic). |
| `version` | `int` | Form version. |
| `createdAt` | `timestamptz` | Creation time. |
| `updatedAt` | `timestamptz` | Last edit. |

**Relationships:** Referenced by `form_task`/`approval_task` `Node.config` and by `WorkItem.formDefinitionId`.

**Invariants:**
- Unique on (`workspaceId`, `name`).
- A graph cannot be published if a `form_task` references a missing/invalid form (graph invariant #7, [AGENTS.md](../AGENTS.md) 8.2).
- Submitted task data validates against the referenced `schema`/`version`.

---

### 2.8 ProcessDefinition

**Purpose:** The logical process (e.g. "Purchase Approval"). It owns a chain of versions: one editable draft and zero-or-more published/archived versions.

| Field | Type | Notes |
|---|---|---|
| `id` | `cuid` (PK) | Process identifier. |
| `workspaceId` | `cuid` (FK → Workspace.id) | Tenant scope. |
| `name` | `string` | Process name. |
| `description` | `string?` | Optional description. |
| `status` | `enum(active, archived)` | Definition-level lifecycle (distinct from version status). |
| `currentDraftVersionId` | `cuid?` (FK → ProcessVersion.id) | The single editable draft, if any. |
| `latestPublishedVersionId` | `cuid?` (FK → ProcessVersion.id) | Most recent published version, if any. |
| `createdAt` | `timestamptz` | Creation time. |
| `updatedAt` | `timestamptz` | Last metadata change. |

**Relationships:** 1:N to `ProcessVersion`; 1:N to `WorkflowRun`.

**Invariants:**
- At most one `ProcessVersion` with status `draft` per definition (referenced by `currentDraftVersionId`).
- `latestPublishedVersionId` always points at a `published` version (or null).
- Editing a published process means creating a new draft from it — the published version is never mutated.

---

### 2.9 ProcessVersion

**Purpose:** An immutable-once-published snapshot of a process graph + variables schema. **This is the single most important immutability boundary in the model.**

| Field | Type | Notes |
|---|---|---|
| `id` | `cuid` (PK) | Version identifier. |
| `processDefinitionId` | `cuid` (FK → ProcessDefinition.id) | Parent definition. |
| `workspaceId` | `cuid` (FK → Workspace.id) | Tenant scope (denormalized for query/isolation). |
| `versionNumber` | `int` | Monotonic per definition (1, 2, 3, ...). |
| `status` | `enum(draft, validated, published, archived)` | Lifecycle state. See [§3](#3-enum-reference). |
| `graph` | `Json` | Serialized node/edge graph + graph schema version. |
| `variablesSchema` | `Json` | JSON Schema for run variables. |
| `validationResult` | `Json?` | Output of last validation (errors/warnings). |
| `immutableHash` | `string?` | Content hash (e.g. SHA-256 of canonical `graph` + `variablesSchema`); set on publish. |
| `publishedAt` | `timestamptz?` | Set once on publish; never changed. |
| `publishedBy` | `cuid?` (FK → User.id) | Set once on publish; never changed. |
| `createdAt` | `timestamptz` | Draft creation time. |
| `updatedAt` | `timestamptz` | Last draft edit (frozen at publish). |

**Relationships:** Parent of `Node` and `Edge` (graph may be normalized into rows and/or stored in `graph` JSON). Referenced by exactly one `WorkflowRun.processVersionId` per run.

**Invariants (CRITICAL):**
- **Immutability:** when `status = published`, the row and all child `Node`/`Edge` rows are frozen. `graph`, `variablesSchema`, `immutableHash`, `publishedAt`, `publishedBy`, `versionNumber` must never change. Enforce via service-layer guard + DB constraint/trigger; any mutation attempt fails and is audited (`version.publish.violation`).
- Publishing requires all graph invariants in [AGENTS.md](../AGENTS.md) 8.2 to pass (exactly one `start`, ≥1 `end`, all reachable, valid edges/conditions/forms/AI configs, supported graph schema version).
- Transition order: `draft → validated → published → archived`. `validated` is a precondition for `published`. `archived` is terminal.
- `immutableHash` is computed from canonical content; two byte-identical published graphs share a hash (useful for diff/integrity checks).
- A run started against this version must always reproduce the exact same graph it was published with.

---

### 2.10 Node

**Purpose:** A vertex in a process graph (a workflow step). Belongs to a single `ProcessVersion` and freezes with it on publish.

| Field | Type | Notes |
|---|---|---|
| `id` | `cuid` (PK) | Node identifier (stable within a version). |
| `processVersionId` | `cuid` (FK → ProcessVersion.id) | Owning version. |
| `type` | `enum(node types)` | One of the MVP node types ([§3](#3-enum-reference)). |
| `name` | `string` | Label shown in designer/timeline. |
| `config` | `Json` | Type-specific config (form ref, agent ref, condition, notification target, etc.). |
| `position` | `Json` | `{ x, y }` designer coordinates (UI only, not execution semantics). |

**Relationships:** Source/target of `Edge`. `form_task`/`approval_task` config references `FormDefinition`; `ai_agent_action` config references `AgentDefinition`; `webhook_action`/`notification` config references `ActionDefinition`.

**Invariants:**
- Exactly one `start` node and at least one `end` node per published version.
- Every node reachable from `start`; every non-end node has ≥1 outgoing edge unless it is a waiting task with explicit resume semantics.
- `ai_agent_action` nodes must reference a valid `AgentDefinition` with input/output schema + failure policy.
- Frozen when the parent version is `published`.

---

### 2.11 Edge

**Purpose:** A directed connection between two nodes, optionally guarded by a condition.

| Field | Type | Notes |
|---|---|---|
| `id` | `cuid` (PK) | Edge identifier. |
| `processVersionId` | `cuid` (FK → ProcessVersion.id) | Owning version. |
| `sourceNodeId` | `cuid` (FK → Node.id) | Origin node. |
| `targetNodeId` | `cuid` (FK → Node.id) | Destination node. |
| `condition` | `Json?` | Safe expression `{ field, operator, value }` (no arbitrary code). Null = unconditional. |
| `label` | `string?` | Optional branch label (e.g. "approved", "rejected"). |

**Relationships:** Many-to-one to `ProcessVersion`; references two `Node` rows.

**Invariants:**
- `sourceNodeId` and `targetNodeId` must reference valid nodes within the same version.
- Conditions must compile and reference only variables defined in `variablesSchema`.
- Frozen when the parent version is `published`.

---

### 2.12 WorkflowRun

**Purpose:** A single execution instance of a published process. Durable, long-running, resumable, and always pinned to one immutable version.

| Field | Type | Notes |
|---|---|---|
| `id` | `cuid` (PK) | Run identifier. |
| `workspaceId` | `cuid` (FK → Workspace.id) | Tenant scope. |
| `processDefinitionId` | `cuid` (FK → ProcessDefinition.id) | Parent definition. |
| `processVersionId` | `cuid` (FK → ProcessVersion.id) | **The exact immutable version executed.** |
| `status` | `enum(pending, running, waiting, completed, failed, canceled)` | Run state. See [§3](#3-enum-reference). |
| `startedBy` | `cuid` (FK → User.id) | Who started the run. |
| `variables` | `Json` | Run-scoped variables (validated against `variablesSchema`). |
| `currentNodeIds` | `Json` (`string[]`) | Active node id(s); array supports future parallelism (MVP: single). |
| `startedAt` | `timestamptz` | Start time. |
| `completedAt` | `timestamptz?` | Set on terminal status. |
| `createdAt` | `timestamptz` | Row creation. |
| `updatedAt` | `timestamptz` | Last transition. |

**Relationships:** 1:N to `StepRun`, `WorkItem`, `AgentRun` (transitively), and `AuditEvent`.

**Invariants (CRITICAL):**
- References **exactly one** `ProcessVersion`, which must be `published` (or `archived` if started before archival) — never a `draft`.
- A run never "upgrades" to a newer version; it executes the graph it pinned at start.
- Status is monotonic toward a terminal state (`completed`/`failed`/`canceled`); `waiting` is entered when paused at a human/approval/form task.
- Every transition emits an `AuditEvent`.

---

### 2.13 StepRun

**Purpose:** Execution of one `Node` within a run. The unit of idempotency, retry, and audit for node execution.

| Field | Type | Notes |
|---|---|---|
| `id` | `cuid` (PK) | Step identifier. |
| `workflowRunId` | `cuid` (FK → WorkflowRun.id) | Parent run. |
| `nodeId` | `cuid` (FK → Node.id) | Node being executed (from the pinned version). |
| `status` | `enum(pending, running, waiting, completed, failed, skipped)` | Step state. See [§3](#3-enum-reference). |
| `input` | `Json` | Resolved node input. |
| `output` | `Json?` | Node output (e.g. form result, AI output, condition result). |
| `error` | `Json?` | Error detail on failure. |
| `attempt` | `int` | Retry counter (starts at 1). |
| `idempotencyKey` | `string?` | Stable key for side-effecting steps to prevent duplicate effects. |
| `startedAt` | `timestamptz?` | Step start. |
| `completedAt` | `timestamptz?` | Step completion. |
| `createdAt` | `timestamptz` | Row creation. |
| `updatedAt` | `timestamptz` | Last transition. |

**Relationships:** Many-to-one to `WorkflowRun` and `Node`. 0..1 `WorkItem` (for task nodes) and 0..1 `AgentRun` (for AI nodes) per attempt.

**Invariants (CRITICAL):**
- **Idempotent:** retrying the same step must not duplicate side effects. Side-effecting steps use `idempotencyKey`; replays return the prior result rather than re-executing.
- A step transitions through `pending → running → (waiting) → completed | failed | skipped`.
- For `ai_agent_action` nodes, an `AgentRun` is always written (success or failure).
- Every transition emits an `AuditEvent` (`node.entered`, `node.exited`, etc.).

---

### 2.14 WorkItem

**Purpose:** A human task (form/human/approval) that pauses a run until an authorized person acts. The inbox unit for `task_worker`/`approver`.

| Field | Type | Notes |
|---|---|---|
| `id` | `cuid` (PK) | Work item identifier. |
| `workspaceId` | `cuid` (FK → Workspace.id) | Tenant scope (denormalized for inbox queries). |
| `workflowRunId` | `cuid` (FK → WorkflowRun.id) | Parent run. |
| `stepRunId` | `cuid` (FK → StepRun.id) | Step that created the task. |
| `type` | `enum(form_task, human_task, approval_task)` | Task kind. |
| `assignedToUserId` | `cuid?` (FK → User.id) | Direct assignee (if any). |
| `assignedToRoleId` | `cuid?` (FK → Role.id) | Role-based assignment (claimable). |
| `status` | `enum(open, claimed, completed, canceled)` | Task state. See [§3](#3-enum-reference). |
| `formDefinitionId` | `cuid?` (FK → FormDefinition.id) | Form to render (for form/approval tasks). |
| `dueAt` | `timestamptz?` | Optional due date. |
| `completedBy` | `cuid?` (FK → User.id) | Who completed it. |
| `completedAt` | `timestamptz?` | Completion time. |
| `result` | `Json?` | Submitted data / approval decision payload. |
| `createdAt` | `timestamptz` | Creation time. |
| `updatedAt` | `timestamptz` | Last change. |

**Relationships:** Many-to-one to `WorkflowRun` and `StepRun`; optional FKs to `User`, `Role`, `FormDefinition`.

**Invariants:**
- At least one of `assignedToUserId` / `assignedToRoleId` is set.
- Completing a work item resumes the paused `StepRun`/`WorkflowRun` and validates `result` against the form schema (where applicable).
- `approval_task` results record one of approve / reject / request_changes; the engine — not the AI — routes on the decision.
- Assignment, claim, and completion each emit an `AuditEvent`.

---

### 2.15 ActionDefinition

**Purpose:** A registered, typed, non-AI action (connector / notification / webhook) executable by the engine with explicit permission and side-effect policy.

| Field | Type | Notes |
|---|---|---|
| `id` | `cuid` (PK) | Action identifier. |
| `workspaceId` | `cuid` (FK → Workspace.id) | Tenant scope. |
| `type` | `string` | e.g. `notification.email`, `webhook.post`, `connector.slack`. |
| `name` | `string` | Display name. |
| `configSchema` | `Json` | JSON Schema for valid configuration. |
| `config` | `Json` | Concrete config validated against `configSchema`. |
| `sideEffectType` | `enum(none, notification, external_write, external_read)` | Drives permission/idempotency requirements. |
| `permissionPolicy` | `Json` | Required permissions / approval to execute. |
| `idempotencyRequired` | `boolean` | Whether the engine must supply an idempotency key. |
| `enabled` | `boolean` | Whether the action may be used. |
| `createdAt` | `timestamptz` | Creation time. |
| `updatedAt` | `timestamptz` | Last edit. |

**Relationships:** Referenced by `notification`/`webhook_action` node configs.

**Invariants:**
- Every external side-effect action must declare an explicit `permissionPolicy` (graph invariant #9).
- Side-effecting actions with `idempotencyRequired = true` must execute via a `StepRun.idempotencyKey`.

---

### 2.16 AgentDefinition

**Purpose:** The strict contract for an AI Agent Action (see [AGENTS.md](../AGENTS.md) section 9 and [AI_AGENT_ACTIONS.md](./AI_AGENT_ACTIONS.md)). Defines inputs/outputs, prompts, provider, limits, tool allowlist, and governance policies.

| Field | Type | Notes |
|---|---|---|
| `id` | `cuid` (PK) | Agent definition identifier. |
| `workspaceId` | `cuid` (FK → Workspace.id) | Tenant scope. |
| `name` | `string` | Display name. |
| `description` | `string?` | What the agent does. |
| `provider` | `string` | Provider key (e.g. `mock`, `anthropic`); MVP/tests default to `mock`. |
| `model` | `string` | Model identifier. |
| `systemPromptTemplate` | `string` | Template rendered with allowed variables only. |
| `userPromptTemplate` | `string` | Template rendered with allowed variables only. |
| `inputSchema` | `Json` | JSON Schema for validated input. |
| `outputSchema` | `Json` | JSON Schema for validated structured output. |
| `allowedTools` | `Json` (`string[]`) | Tool allowlist (default empty). |
| `forbiddenTools` | `Json` (`string[]`) | Explicit denylist. |
| `maxTokens` | `int` | Token cap. |
| `maxCost` | `decimal` | Cost cap (currency units). |
| `timeoutSeconds` | `int` | Execution timeout. |
| `retryPolicy` | `Json` | Retry config (attempts, backoff). |
| `confidencePolicy` | `Json?` | Confidence threshold behavior. |
| `humanReviewPolicy` | `Json` | When human review is required (default: AI recommends, human approves). |
| `failurePolicy` | `Json` | Retry / route-to-failure / fail-run behavior. |
| `auditPolicy` | `Json` | What to record (prompt/input/output/tool calls). |
| `retentionPolicy` | `Json` | How long / at what granularity sensitive content is retained. |
| `enabled` | `boolean` | Whether the agent may be used. |
| `createdAt` | `timestamptz` | Creation time. |
| `updatedAt` | `timestamptz` | Last edit. |

**Relationships:** Referenced by `ai_agent_action` node configs; parent of `AgentRun`.

**Invariants:**
- `inputSchema` and `outputSchema` are mandatory and must be valid JSON Schema.
- Tools not in `allowedTools` (or present in `forbiddenTools`) must never be callable at runtime.
- Production LLM credentials are never used in tests; `provider = mock` is used for unit/integration tests.

---

### 2.17 AgentRun

**Purpose:** The audit-bearing record of a single AI Agent Action execution. **Always written** for AI steps, capturing input/output, tool calls, usage, and cost.

| Field | Type | Notes |
|---|---|---|
| `id` | `cuid` (PK) | Agent run identifier. |
| `workspaceId` | `cuid` (FK → Workspace.id) | Tenant scope (denormalized). |
| `workflowRunId` | `cuid` (FK → WorkflowRun.id) | Owning run. |
| `stepRunId` | `cuid` (FK → StepRun.id) | The AI step. |
| `agentDefinitionId` | `cuid` (FK → AgentDefinition.id) | Contract used. |
| `provider` | `string` | Resolved provider (e.g. `mock`). |
| `model` | `string` | Resolved model. |
| `input` | `Json` | Validated input (subject to retention/redaction). |
| `output` | `Json?` | Validated structured output (subject to retention/redaction). |
| `toolCalls` | `Json` | Ordered list of tool invocations (allowlisted only). |
| `tokenUsage` | `Json?` | `{ prompt, completion, total }`. |
| `costEstimate` | `decimal?` | Estimated cost. |
| `status` | `enum(pending, running, completed, failed, quarantined)` | Execution outcome. `quarantined` = output failed schema validation. |
| `error` | `Json?` | Error detail on failure. |
| `startedAt` | `timestamptz?` | Start time. |
| `completedAt` | `timestamptz?` | Completion time. |
| `createdAt` | `timestamptz` | Row creation. |

**Relationships:** Many-to-one to `WorkflowRun`, `StepRun`, and `AgentDefinition`.

**Invariants (CRITICAL):**
- An `AgentRun` row is created for **every** `ai_agent_action` step execution, success or failure.
- Output is validated against `AgentDefinition.outputSchema`; invalid output is rejected/`quarantined`, never passed to the engine as-is.
- `toolCalls` may only contain allowlisted tools; a forbidden tool call is a failure and is audited.
- `input`/`output` storage honors `AgentDefinition.retentionPolicy` and is visible only to users with the right permission (see [SECURITY_MODEL.md](./SECURITY_MODEL.md) and [AUDIT_MODEL.md](./AUDIT_MODEL.md)).
- The AI never mutates `WorkflowRun`/`StepRun`/`ProcessVersion` — it only writes `AgentRun` and returns output to the engine.

---

### 2.18 AuditEvent

**Purpose:** Append-only record of a meaningful platform event. Audit is a first-class feature; see [AUDIT_MODEL.md](./AUDIT_MODEL.md) for the full catalog, retention/redaction, and timeline rendering.

| Field | Type | Notes |
|---|---|---|
| `id` | `cuid` (PK) | Event identifier. |
| `workspaceId` | `cuid` (FK → Workspace.id) | Tenant scope. |
| `actorType` | `enum(user, system, ai, connector)` | Who/what caused the event. |
| `actorId` | `string?` | User id, agent id, connector id, or null for system. |
| `eventType` | `string` | Catalogued event key (e.g. `version.published`, `ai.action.completed`). |
| `entityType` | `string` | Affected entity (e.g. `ProcessVersion`, `WorkItem`, `AgentRun`). |
| `entityId` | `string?` | Affected entity id. |
| `workflowRunId` | `cuid?` (FK → WorkflowRun.id) | Run context, when applicable. |
| `stepRunId` | `cuid?` (FK → StepRun.id) | Step context, when applicable. |
| `before` | `Json?` | Prior state snapshot (redacted per policy). |
| `after` | `Json?` | New state snapshot (redacted per policy). |
| `metadata` | `Json?` | Additional context (decision, error code, cost, etc.). |
| `createdAt` | `timestamptz` | Emission time (immutable). |

**Relationships:** Optional FKs to `WorkflowRun` and `StepRun`; loosely references any entity via (`entityType`, `entityId`).

**Invariants (CRITICAL):**
- **Append-only:** never updated, never deleted (see [AUDIT_MODEL.md](./AUDIT_MODEL.md)).
- Sensitive fields (AI prompts/inputs/outputs, secrets) are redacted at write time per `retentionPolicy` and gated by view permission at read time.

---

## 3. Enum Reference

| Enum | Values | Used by |
|---|---|---|
| **ProcessVersion.status** | `draft`, `validated`, `published`, `archived` | Version lifecycle. `published` is immutable; `archived` is terminal. |
| **ProcessDefinition.status** | `active`, `archived` | Definition lifecycle. |
| **WorkflowRun.status** | `pending`, `running`, `waiting`, `completed`, `failed`, `canceled` | Run lifecycle. `waiting` = paused at a human/approval/form task. |
| **StepRun.status** | `pending`, `running`, `waiting`, `completed`, `failed`, `skipped` | Step lifecycle. |
| **WorkItem.status** | `open`, `claimed`, `completed`, `canceled` | Human task lifecycle. |
| **AgentRun.status** | `pending`, `running`, `completed`, `failed`, `quarantined` | AI execution outcome. |
| **AuditEvent.actorType** | `user`, `system`, `ai`, `connector` | Timeline attribution. |
| **ActionDefinition.sideEffectType** | `none`, `notification`, `external_write`, `external_read` | Permission/idempotency policy. |
| **Node.type (MVP)** | `start`, `end`, `form_task`, `human_task`, `approval_task`, `ai_agent_action`, `condition`, `notification`, `webhook_action` | Workflow graph node types ([AGENTS.md](../AGENTS.md) 8.1). |
| **Node.type (deferred)** | `parallel_gateway`, `join_gateway`, `timer_boundary_event`, `subprocess`, custom-code, marketplace-connector, multi-agent | Not in MVP. |

---

## 4. Entity-Relationship Diagram

Cardinalities: `1 ──< N` (one-to-many), `N >──< N` (many-to-many), `1 ──1` (one-to-one).

```text
                         ┌─────────────┐
                         │  Workspace  │  (tenant root; workspaceId on all below)
                         └──────┬──────┘
        ┌───────────────┬───────┼─────────────┬──────────────┬─────────────┐
        │1              │1      │1            │1             │1            │1
        ▼N              ▼N      ▼N            ▼N             ▼N            ▼N
 ┌────────────┐  ┌──────────┐ ┌──────────┐ ┌──────────────┐ ┌───────────┐ ┌────────────┐
 │   Role     │  │DataObject│ │FormDefin.│ │ProcessDefin. │ │ActionDef. │ │AgentDef.   │
 └─────┬──────┘  └────┬─────┘ └────┬─────┘ └──────┬───────┘ └─────┬─────┘ └─────┬──────┘
       │1             │1           │              │1              │             │1
       │              ▼N           │              ▼N              │             │
       │        ┌──────────┐       │       ┌──────────────┐      │             │
       │        │DataRecord│       │       │ProcessVersion│◄─────┘ (node config refs)
       │        └──────────┘       │       │ (immutable   │                    │
       │                           │       │  on publish) │                    │
       │                           │       └──────┬───────┘                    │
       │                           │          1   │   1                        │
       │                           │       ┌──────┴──────┐                     │
       │                           │       ▼N            ▼N                     │
       │                           │   ┌──────┐      ┌──────┐                   │
       │                           │   │ Node │──<──>│ Edge │                   │
       │                           │   └──────┘      └──────┘                   │
       │                           │                                           │
 ┌─────┴───────────────┐           │       ┌──────────────┐                    │
 │ WorkspaceMembership │           │       │ WorkflowRun  │                    │
 │  (User >──< Role)   │           │       │ ─ 1 pinned ─►│ ProcessVersion     │
 └─────────┬───────────┘           │       └──────┬───────┘                    │
           │N                      │          1   │                            │
           ▼1                      │              ▼N                           │
      ┌─────────┐                  │         ┌──────────┐                      │
      │  User   │                  │         │ StepRun  │                      │
      └─────────┘                  │         └────┬─────┘                      │
                                   │        1│    │1                           │
                                   │  ┌──────┘    └───────┐                    │
                                   │  ▼0..1              ▼0..1                  │
                                   │ ┌──────────┐    ┌──────────┐  N           │
                                   └►│ WorkItem │    │ AgentRun │──────────────┘
                                     └──────────┘    └──────────┘  (refs AgentDef.)

 ┌────────────┐
 │ AuditEvent │  append-only; optional FKs → WorkflowRun, StepRun;
 └────────────┘  loose ref (entityType, entityId) → any entity.
```

Key cardinalities:

- `Workspace 1 ──< N` everything (tenant isolation).
- `User N >──< N Role` through `WorkspaceMembership`.
- `ProcessDefinition 1 ──< N ProcessVersion`; `ProcessVersion 1 ──< N Node`/`Edge`.
- `WorkflowRun N ──1 ProcessVersion` (each run pins exactly one immutable version).
- `WorkflowRun 1 ──< N StepRun`; `StepRun 1 ──1 (0..1) WorkItem` and `1 ──1 (0..1) AgentRun`.
- `AgentRun N ──1 AgentDefinition`.

---

## 5. Tenant Isolation

- Every business entity carries `workspaceId` (directly or denormalized for child rows such as `Node`, `StepRun` via parent). All queries, mutations, and audit reads are scoped by the caller's active workspace.
- `User` is the only globally-unique identity; access to a workspace exists **only** through an active `WorkspaceMembership` + `Role`.
- Cross-workspace references are forbidden: e.g. a `WorkflowRun` may only reference a `ProcessVersion`, `User`, `FormDefinition`, and `AgentDefinition` from the same workspace.
- Repository/service layers must inject the active `workspaceId` into every read/write; defense-in-depth pairs this with row-level checks (and, where used, PostgreSQL RLS).
- `AuditEvent` is also workspace-scoped; auditors only see events for workspaces they belong to (see [RBAC_MATRIX.md](./RBAC_MATRIX.md)).

---

## 6. Canonical Demo Flow

The seeded golden-path workflow **`Demo: Intake → AI Review → Manager Approval`** exercises the full model:

```text
Start → Intake Form → AI Agent Review → Manager Approval → Notification → End
```

Mapping to the domain model:

| Step | Node.type | Key entities involved |
|---|---|---|
| Start | `start` | `WorkflowRun` created against an immutable `ProcessVersion`. |
| Intake Form | `form_task` | `WorkItem` (form) + `FormDefinition`; result stored on `StepRun.output` / `DataRecord`. |
| AI Agent Review | `ai_agent_action` | `AgentDefinition` contract → `AgentRun` (input/output/toolCalls/cost), validated output returned to engine. |
| Manager Approval | `approval_task` | `WorkItem` (approval) assigned to `approver` role; decision recorded in `result`; engine routes. |
| Notification | `notification` | `ActionDefinition` (notification) executed with idempotency. |
| End | `end` | `WorkflowRun.status = completed`. |

Every transition above emits an `AuditEvent`; the ordered list is worked through in [AUDIT_MODEL.md §7](./AUDIT_MODEL.md).

---

## 7. References

- [AGENTS.md](../AGENTS.md) — master coding-agent instructions (sections 7, 8, 9).
- [CLAUDE.md](../CLAUDE.md) — project operating rules.
- [SPEC.md](./SPEC.md) — product spec & acceptance criteria.
- [ARCHITECTURE.md](./ARCHITECTURE.md) — module boundaries & stack.
- [WORKFLOW_ENGINE.md](./WORKFLOW_ENGINE.md) — runtime semantics & idempotency.
- [AI_AGENT_ACTIONS.md](./AI_AGENT_ACTIONS.md) — AI action contract details.
- [SECURITY_MODEL.md](./SECURITY_MODEL.md) — LLM/security baseline.
- [RBAC_MATRIX.md](./RBAC_MATRIX.md) — roles & permission matrix.
- [AUDIT_MODEL.md](./AUDIT_MODEL.md) — audit-first model & event catalog.
- [TESTING_STRATEGY.md](./TESTING_STRATEGY.md) — test layers & golden path.
