# Audit Model

**Status:** Draft / Last updated 2026-06-17

This document specifies the **audit-first** model for the low-code/no-code BPM platform. Audit is a platform feature, not an afterthought ([AGENTS.md](../AGENTS.md) §4.3): every meaningful workflow transition emits an immutable, append-only record. It expands [AGENTS.md](../AGENTS.md) §4.3 (audit as a platform feature) and §8.3 (runtime rules — all transitions emit `AuditEvent`).

> Planning document only. See [DOMAIN_MODEL.md](./DOMAIN_MODEL.md) for the `AuditEvent` entity in the context of the full data model.

---

## Table of Contents

1. [Principles](#1-principles)
2. [AuditEvent Schema](#2-auditevent-schema)
3. [Event Type Catalog](#3-event-type-catalog)
4. [Retention & Redaction Policy](#4-retention--redaction-policy)
5. [Timeline Attribution (Human / System / AI / Connector)](#5-timeline-attribution-human--system--ai--connector)
6. [Permission Model for Audit Access](#6-permission-model-for-audit-access)
7. [Worked Example: Canonical Demo Run](#7-worked-example-canonical-demo-run)
8. [References](#8-references)

---

## 1. Principles

1. **Audit is a first-class platform feature.** Every meaningful event listed in [AGENTS.md](../AGENTS.md) §4.3 must emit an `AuditEvent`. Audit coverage is a release gate, not optional instrumentation.
2. **Append-only.** The `audit_events` table is **insert-only**. Rows are **never updated and never deleted**. Corrections are made by appending new events, never by mutating history. Enforce with DB privileges (no `UPDATE`/`DELETE` grant for app role), and ideally a trigger that rejects mutation.
3. **Every transition is auditable.** Per [AGENTS.md](../AGENTS.md) §8.3 rule 8, all runtime state transitions emit audit events: run start, node entered/exited, task assigned/completed, AI started/completed/failed, approval decisions, side effects, permission denials, and errors/retries/dead-letters.
4. **Untrusted content is data, not instruction.** AI prompts/inputs/outputs are recorded as audited payloads subject to retention and redaction — never replayed as engine instructions.
5. **Least-privilege visibility.** Sensitive payloads (AI prompts/outputs, secrets) are redacted at write time per `retentionPolicy` and gated at read time by permission (see [§4](#4-retention--redaction-policy) and [§6](#6-permission-model-for-audit-access)).
6. **Tenant-scoped.** Every event carries `workspaceId`; auditors only see their workspace's events.

---

## 2. AuditEvent Schema

The append-only `audit_events` table. (Same entity as [DOMAIN_MODEL.md §2.18](./DOMAIN_MODEL.md), repeated here as the audit source of truth.)

| Field | Type | Notes |
|---|---|---|
| `id` | `cuid` (PK) | Event identifier. |
| `workspaceId` | `cuid` (FK → Workspace.id) | Tenant scope. Required on every event. |
| `actorType` | `enum(user, system, ai, connector)` | Who/what caused the event. Drives timeline attribution ([§5](#5-timeline-attribution-human--system--ai--connector)). |
| `actorId` | `string?` | `User.id` (human), `AgentDefinition.id`/`AgentRun.id` (ai), `ActionDefinition.id` (connector), or `null`/`"system"` for engine-driven events. |
| `eventType` | `string` | Catalogued event key (see [§3](#3-event-type-catalog)), e.g. `version.published`. |
| `entityType` | `string` | Affected entity, e.g. `ProcessVersion`, `WorkItem`, `AgentRun`, `StepRun`. |
| `entityId` | `string?` | Affected entity id. |
| `workflowRunId` | `cuid?` (FK → WorkflowRun.id) | Run context, when applicable. |
| `stepRunId` | `cuid?` (FK → StepRun.id) | Step context, when applicable. |
| `before` | `Json?` | Prior state snapshot (redacted per policy). Null for create events. |
| `after` | `Json?` | New state snapshot (redacted per policy). |
| `metadata` | `Json?` | Event-specific context: decision, error code, retry attempt, cost, token usage, idempotency key, redaction flags. |
| `createdAt` | `timestamptz` | Emission time. Immutable; defines chronological ordering. |

**Indexes (recommended):** `(workspaceId, createdAt)`, `(workflowRunId, createdAt)`, `(entityType, entityId)`, `(eventType)`, `(actorType, actorId)`.

**Constraints:**

- No `UPDATE`/`DELETE` permission on `audit_events` for the application role.
- `workspaceId`, `actorType`, `eventType`, `entityType`, `createdAt` are `NOT NULL`.
- Write happens in the same transaction as the audited change where feasible, so an unaudited change cannot commit.

---

## 3. Event Type Catalog

The required events from [AGENTS.md](../AGENTS.md) §4.3, each mapped to a concrete `eventType`, the moment it is emitted, the typical `actorType`, and key `metadata`.

| eventType | When emitted | actorType | entityType | Key metadata fields |
|---|---|---|---|---|
| `process.created` | A new `ProcessDefinition` is created. | `user` | `ProcessDefinition` | `name`, `createdBy` |
| `process.draft.edited` | A draft `ProcessVersion` graph/config is saved. | `user` | `ProcessVersion` | `versionNumber`, `changedFields`, `before`/`after` graph hash |
| `process.validated` | A draft passes validation (`draft → validated`). | `user` | `ProcessVersion` | `versionNumber`, `validationResult` (errors/warnings) |
| `version.published` | A version is published (`validated → published`), frozen. | `user` | `ProcessVersion` | `versionNumber`, `immutableHash`, `publishedBy`, `publishedAt` |
| `version.archived` | A published version is archived/deprecated. | `user` | `ProcessVersion` | `versionNumber`, `reason` |
| `version.publish.violation` | An attempt to mutate a published version is rejected. | `user` / `system` | `ProcessVersion` | `attemptedFields`, `denied: true` |
| `run.started` | A `WorkflowRun` is created and started. | `user` | `WorkflowRun` | `processVersionId`, `immutableHash`, `startedBy`, initial `variables` (redacted) |
| `run.completed` | A run reaches `completed`. | `system` | `WorkflowRun` | `durationMs`, terminal `variables` (redacted) |
| `run.failed` | A run reaches `failed`. | `system` | `WorkflowRun` | `failedNodeId`, `errorCode` |
| `run.canceled` | A run is canceled. | `user` / `system` | `WorkflowRun` | `reason`, `canceledBy` |
| `node.entered` | A `StepRun` begins (node entered). | `system` | `StepRun` | `nodeId`, `nodeType`, `attempt`, `input` (redacted) |
| `node.exited` | A `StepRun` completes/skips (node exited). | `system` | `StepRun` | `nodeId`, `status`, `output` (redacted) |
| `task.assigned` | A `WorkItem` is created/assigned. | `system` | `WorkItem` | `assignedToUserId` / `assignedToRoleId`, `dueAt`, `taskType` |
| `task.claimed` | A user claims a role-assigned task. | `user` | `WorkItem` | `claimedBy` |
| `task.completed` | A human task is completed. | `user` | `WorkItem` | `completedBy`, `result` (form data, redacted as needed) |
| `task.canceled` | A task is canceled. | `system` / `user` | `WorkItem` | `reason` |
| `ai.action.started` | An `ai_agent_action` step begins; `AgentRun` opened. | `ai` | `AgentRun` | `agentDefinitionId`, `provider`, `model`, `timeoutSeconds` |
| `ai.action.completed` | AI action returns schema-valid output. | `ai` | `AgentRun` | `tokenUsage`, `costEstimate`, `outputSummary`, `confidence` |
| `ai.action.failed` | AI action fails (timeout, error, invalid/quarantined output, forbidden tool). | `ai` | `AgentRun` | `errorCode`, `reason` (e.g. `schema_invalid`, `forbidden_tool`, `timeout`), `attempt` |
| `ai.prompt.recorded` | Prompt/input recorded per retention policy. | `ai` | `AgentRun` | `promptRef`, `redacted: bool`, `retentionClass` |
| `ai.output.recorded` | Structured output recorded per retention policy. | `ai` | `AgentRun` | `outputRef`, `redacted: bool`, `retentionClass` |
| `ai.toolcall.recorded` | An allowlisted tool call is recorded. | `ai` | `AgentRun` | `toolName`, `allowlisted: true`, `argsRef` (redacted) |
| `ai.toolcall.denied` | A forbidden/non-allowlisted tool call is blocked. | `system` | `AgentRun` | `toolName`, `denied: true`, `policy` |
| `approval.decided` | An `approval_task` decision is recorded. | `user` | `WorkItem` | `decision: approve\|reject\|request_changes`, `decidedBy`, `comment`, references AI recommendation separately |
| `sideeffect.requested` | An external side effect is requested. | `system` | `StepRun` | `actionDefinitionId`, `sideEffectType`, `idempotencyKey` |
| `sideeffect.executed` | A side effect executed successfully. | `connector` | `ActionDefinition` | `idempotencyKey`, `responseSummary` |
| `sideeffect.skipped` | A side effect was skipped (e.g. idempotent replay, policy, dry-run). | `system` | `StepRun` | `reason: duplicate\|policy\|dry_run`, `idempotencyKey` |
| `permission.denied` | An authorization check fails. | `user` / `ai` / `connector` | (varies) | `permission`, `resource`, `actorId`, `denied: true` |
| `error.raised` | A handled error occurs during execution. | `system` | `StepRun` | `errorCode`, `message`, `nodeId` |
| `retry.scheduled` | A step is scheduled for retry per policy. | `system` | `StepRun` | `attempt`, `backoffMs`, `maxAttempts` |
| `deadletter.routed` | A step exhausts retries / routes to dead-letter. | `system` | `StepRun` | `attempt`, `errorCode`, `deadLetterRef` |

> Notes: `ai.prompt.recorded` / `ai.output.recorded` / `ai.toolcall.recorded` are emitted **according to retention policy** ([AGENTS.md](../AGENTS.md) §4.3) — they store references/summaries plus redaction flags, not necessarily raw content. RBAC requirements ([AGENTS.md](../AGENTS.md) §10.3) require permission checks for *viewing audit logs* and *viewing AI prompts/outputs* separately.

---

## 4. Retention & Redaction Policy

AI prompts/inputs/outputs and other sensitive fields are governed by the `AgentDefinition.retentionPolicy` and `auditPolicy` (see [DOMAIN_MODEL.md §2.16](./DOMAIN_MODEL.md)) and platform secrets policy ([AGENTS.md](../AGENTS.md) §10.4).

### 4.1 What is sensitive

- AI prompt text, AI input payloads, AI output payloads, tool-call arguments.
- Form/task results containing PII or business-confidential fields.
- Any field flagged sensitive in a `DataObject`/`FormDefinition` schema.
- Secrets / credentials — **never** stored in audit payloads at all.

### 4.2 Write-time redaction

- Redaction happens **before** the row is written. The raw value never lands unredacted in `audit_events` if policy forbids it.
- Sensitive fields are replaced with one of: a hash, a length-only marker, a masked value (e.g. last 4 chars), or a reference id pointing at a separately-governed `AgentRun` payload.
- `metadata.redacted: true` and `metadata.retentionClass` record that redaction occurred and at what tier.
- Secrets are categorically excluded; an event must never contain provider keys, tokens, or passwords ([AGENTS.md](../AGENTS.md) §10.4).

### 4.3 Retention tiers (example policy)

| retentionClass | Applies to | Default retention | Stored form |
|---|---|---|---|
| `full` | Non-sensitive metadata, decisions, status transitions | Indefinite (audit history) | Plaintext |
| `restricted` | AI input/output, form results with PII | Policy window (e.g. 90 days) then redacted/purged of raw content; the event row persists | Reference + redaction flag; raw content in `AgentRun` governed separately |
| `redacted` | Fields marked sensitive in schema | Indefinite event row; raw value never stored | Masked/hashed only |
| `excluded` | Secrets/credentials | Never stored | Omitted entirely |

- The **event row itself is never deleted** (append-only). Retention windows apply to the *raw sensitive payload* (e.g. in `AgentRun.input`/`output`), not to the existence of the audit event. Expiry is recorded by appending a new event (e.g. `ai.output.recorded` with `metadata.purged: true`), preserving history.

### 4.4 Read-time gating

- Even for retained content, display requires permission. A user with `audit.view` sees the timeline; viewing AI prompt/output content additionally requires `ai.prompt.view` / `ai.output.view` (see [§6](#6-permission-model-for-audit-access)).
- Output is escaped/encoded before rendering in the UI ([AGENTS.md](../AGENTS.md) §10.1) — audit payloads are untrusted data.

---

## 5. Timeline Attribution (Human / System / AI / Connector)

Per [AGENTS.md](../AGENTS.md) §19, the run timeline must clearly distinguish event sources. The `actorType` enum drives this. The UI must not rely on color alone (accessibility) — use icon + label + text.

| actorType | Meaning | Example events | Timeline treatment |
|---|---|---|---|
| `user` | A human acted. | `task.completed`, `approval.decided`, `version.published` | Show actor display name + "Human" label/icon. |
| `system` | The deterministic workflow engine acted. | `node.entered`, `node.exited`, `run.completed`, `retry.scheduled` | "System / Engine" label/icon; no human attribution. |
| `ai` | An AI Agent Action produced a recommendation/output. | `ai.action.started/completed/failed`, `ai.*.recorded` | "AI" label/icon; AI **recommendation shown separately** from any human decision (§19). |
| `connector` | An external connector/tool executed a side effect. | `sideeffect.executed` | "Connector / Integration" label/icon; show target system + idempotency key. |

Rendering rules:

- Approval timelines must visually separate the AI recommendation (`ai.action.completed`) from the human decision (`approval.decided`) — they are different `actorType`s and must never be conflated.
- Dangerous/external actions display their review/approval status alongside `sideeffect.requested`/`executed`/`skipped`.
- Events are ordered by `createdAt` ascending; ties broken by insert order / `id`.

---

## 6. Permission Model for Audit Access

Aligned with [RBAC_MATRIX.md](./RBAC_MATRIX.md) and [AGENTS.md](../AGENTS.md) §10.3:

| Permission | Grants |
|---|---|
| `audit.view` | View the audit timeline (event types, actors, status transitions, redacted summaries). Held by `auditor`, `workspace_admin`. |
| `ai.prompt.view` | View raw AI prompt/input content where retained. Typically `ai_admin`, `workspace_admin`. |
| `ai.output.view` | View raw AI output content where retained. Typically `ai_admin`, `auditor` (per workspace policy). |

- Audit reads are always tenant-scoped to the caller's workspace memberships.
- A user with `audit.view` but without `ai.*.view` sees the AI events but only redacted/summary payloads.
- Every audit *read* of sensitive content may itself be audited (`audit.accessed`) where required by compliance — optional in MVP.

---

## 7. Worked Example: Canonical Demo Run

A single successful run of **`Demo: Intake → AI Review → Manager Approval`**:

```text
Start → Intake Form → AI Agent Review → Manager Approval → Notification → End
```

Ordered `AuditEvent` stream (one row per line; `createdAt` ascending). Assumes the process version was already published.

| # | eventType | actorType | actorId | entityType | Notes |
|---|---|---|---|---|---|
| 1 | `run.started` | `user` | `user_alice` | `WorkflowRun` | Alice starts run against immutable `ProcessVersion` (records `immutableHash`). |
| 2 | `node.entered` | `system` | `system` | `StepRun` | Enter `start` node. |
| 3 | `node.exited` | `system` | `system` | `StepRun` | Exit `start`. |
| 4 | `node.entered` | `system` | `system` | `StepRun` | Enter `Intake Form` (`form_task`). |
| 5 | `task.assigned` | `system` | `system` | `WorkItem` | Intake form assigned to `task_worker` role/user. Run → `waiting`. |
| 6 | `task.completed` | `user` | `user_bob` | `WorkItem` | Bob submits intake form; `result` (redacted per policy). Run resumes. |
| 7 | `node.exited` | `system` | `system` | `StepRun` | Exit `Intake Form` with output. |
| 8 | `node.entered` | `system` | `system` | `StepRun` | Enter `AI Agent Review` (`ai_agent_action`). |
| 9 | `ai.action.started` | `ai` | `agent_review` | `AgentRun` | `AgentRun` opened; provider=`mock` in test/dev. |
| 10 | `ai.prompt.recorded` | `ai` | `agent_review` | `AgentRun` | Prompt/input recorded per retention (`redacted`/`restricted`). |
| 11 | `ai.action.completed` | `ai` | `agent_review` | `AgentRun` | Schema-valid recommendation; `tokenUsage`, `costEstimate`. |
| 12 | `ai.output.recorded` | `ai` | `agent_review` | `AgentRun` | Structured output recorded per retention. |
| 13 | `node.exited` | `system` | `system` | `StepRun` | Exit AI node; recommendation passed to engine (engine, not AI, routes). |
| 14 | `node.entered` | `system` | `system` | `StepRun` | Enter `Manager Approval` (`approval_task`). |
| 15 | `task.assigned` | `system` | `system` | `WorkItem` | Approval assigned to `approver` role. Run → `waiting`. AI recommendation surfaced separately. |
| 16 | `approval.decided` | `user` | `user_carol` | `WorkItem` | Carol approves (`decision: approve`); decision distinct from AI recommendation. |
| 17 | `task.completed` | `user` | `user_carol` | `WorkItem` | Approval task completed. Run resumes. |
| 18 | `node.exited` | `system` | `system` | `StepRun` | Exit approval node along the "approved" edge. |
| 19 | `node.entered` | `system` | `system` | `StepRun` | Enter `Notification` node. |
| 20 | `sideeffect.requested` | `system` | `system` | `StepRun` | Notification requested via `ActionDefinition` with `idempotencyKey`. |
| 21 | `sideeffect.executed` | `connector` | `action_notify` | `ActionDefinition` | Notification delivered. |
| 22 | `node.exited` | `system` | `system` | `StepRun` | Exit notification node. |
| 23 | `node.entered` | `system` | `system` | `StepRun` | Enter `end` node. |
| 24 | `node.exited` | `system` | `system` | `StepRun` | Exit `end`. |
| 25 | `run.completed` | `system` | `system` | `WorkflowRun` | Run terminal: `completed`. |

This 25-event stream demonstrates every actor type (`user`, `system`, `ai`, `connector`), the AI-recommendation-vs-human-decision separation, idempotent side-effect auditing, and a complete chronological timeline.

> Failure variants append (not replace) events: e.g. invalid AI output → `ai.action.failed` (`reason: schema_invalid`) + `retry.scheduled` or `run.failed`; a rejected approval → `approval.decided` (`decision: reject`) routing down the "rejected" edge.

---

## 8. References

- [AGENTS.md](../AGENTS.md) — master coding-agent instructions (§4.3 audit, §8.3 runtime rules, §19 UI, §10 security).
- [CLAUDE.md](../CLAUDE.md) — project operating rules ("every workflow execution event must be auditable").
- [DOMAIN_MODEL.md](./DOMAIN_MODEL.md) — full domain model, including `AuditEvent`.
- [SPEC.md](./SPEC.md) — product spec & acceptance criteria.
- [ARCHITECTURE.md](./ARCHITECTURE.md) — module boundaries & stack.
- [WORKFLOW_ENGINE.md](./WORKFLOW_ENGINE.md) — runtime semantics & idempotency.
- [AI_AGENT_ACTIONS.md](./AI_AGENT_ACTIONS.md) — AI action contract & AgentRun.
- [SECURITY_MODEL.md](./SECURITY_MODEL.md) — LLM security baseline & redaction.
- [RBAC_MATRIX.md](./RBAC_MATRIX.md) — roles & audit/AI view permissions.
- [TESTING_STRATEGY.md](./TESTING_STRATEGY.md) — audit coverage tests & golden path.
