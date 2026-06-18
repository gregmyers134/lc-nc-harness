# Workflow Engine

**Status: Draft / Last updated 2026-06-17**

This is a planning and design document for the workflow engine of the low-code/no-code BPM platform described in [`AGENTS.md`](../AGENTS.md). It defines the process graph schema, validation invariants, the draft/publish lifecycle, the runtime execution model, conditions, idempotency/failure handling, and a worked example of the canonical demo workflow. It contains **no application code** — only specifications, contracts, and clearly-labeled illustrative pseudocode.

---

## Table of Contents

1. [Purpose and Principles](#1-purpose-and-principles)
2. [Process Graph Schema](#2-process-graph-schema)
3. [Graph Validation Invariants](#3-graph-validation-invariants)
4. [Draft / Publish Lifecycle](#4-draft--publish-lifecycle)
5. [Runtime Execution Model](#5-runtime-execution-model)
6. [Conditions and Rules](#6-conditions-and-rules)
7. [Idempotency and Failure Handling](#7-idempotency-and-failure-handling)
8. [Worked Example: Canonical Demo Workflow](#8-worked-example-canonical-demo-workflow)
9. [Pseudocode: Deterministic `advanceRun()`](#9-pseudocode-deterministic-advancerun)
10. [References](#10-references)

---

## 1. Purpose and Principles

The workflow engine is the deterministic, auditable, testable core of the platform. It executes business processes as explicit state machines over an immutable process graph. Every transition it makes is reproducible from persisted state and emits an audit record.

The single most important architectural rule (see [AGENTS.md §4.1](../AGENTS.md)) is:

> **AI is an action, not the workflow engine.**

AI agents are invoked as workflow **actions** that return structured outputs. They never drive control flow, never decide what happens next, and never produce side effects outside a typed, permissioned, audited tool. The engine remains deterministic so it can be tested, replayed, and reasoned about.

### 1.1 Separation of decision authority

Each concern has exactly one decision-maker. Mixing these is a design violation.

| Concern | Decision-maker | What it decides |
|---|---|---|
| Control flow | **Workflow engine** | What step is next? Which node(s) become active? When does the run wait, complete, or fail? |
| Branching logic | **Rules engine** (conditions) | Which outgoing edge / branch is valid given current variables? |
| Cognitive work | **AI Agent Action** | What recommendation, extraction, draft, or classification should be returned as structured output? |
| Human judgment | **Human task** | What does an authorized person approve, reject, or modify? |
| Side-effect authorization | **Policy engine** | Is this AI output / connector call allowed to cause an external side effect? |

The engine **consumes** outputs from the rules engine, AI actions, human tasks, and policy engine, but it owns the state machine. AI output is data; it is never an instruction to the engine.

### 1.2 Engine invariants (summary)

- Deterministic: given the same `ProcessVersion`, variables, and inputs, the engine produces the same transitions.
- Durable: every transition is persisted before the next is attempted.
- Auditable: every transition emits an `AuditEvent`.
- Idempotent: replaying or retrying a step never duplicates side effects.
- Version-bound: a run is bound to one immutable `ProcessVersion` for its entire life.

---

## 2. Process Graph Schema

A process is modeled as a **typed directed graph** of nodes and edges, serialized on the `ProcessVersion.graph` field. The graph is **schema-versioned**: every graph declares the schema version it was authored against, and the runtime declares which schema versions it supports. This decouples authoring evolution from runtime evolution and is enforced by invariant #10.

### 2.1 Top-level graph shape

```text
ProcessGraph
  schemaVersion: string        // e.g. "1.0.0"; must be runtime-supported
  variablesSchema: JSONSchema  // declares the run variable namespace
  nodes: Node[]
  edges: Edge[]

Node
  id: string                   // unique within the graph
  type: NodeType
  name: string                 // human label shown in designer + timeline
  config: NodeConfig           // shape depends on type (see 2.3)
  position: { x, y }           // designer layout only; not runtime-relevant

Edge
  id: string
  sourceNodeId: string         // must reference an existing node
  targetNodeId: string         // must reference an existing node
  condition?: Condition        // optional; see §6. Absent = unconditional
  label?: string               // e.g. "approved", "rejected"
```

The domain entities behind these (`ProcessVersion`, `Node`, `Edge`) are defined in [AGENTS.md §7](../AGENTS.md) and [`DOMAIN_MODEL.md`](./DOMAIN_MODEL.md).

### 2.2 MVP node types

These are the only node types the MVP runtime supports ([AGENTS.md §8.1](../AGENTS.md)):

```text
start  end  form_task  human_task  approval_task
ai_agent_action  condition  notification  webhook_action
```

### 2.3 Required config per node type

| Node type | Required config | Notes |
|---|---|---|
| `start` | _(none)_ | Exactly one per graph. Entry point. No incoming edges. |
| `end` | _(none)_ | One or more per graph. Terminal. No outgoing edges. |
| `form_task` | `formDefinitionId`, `assignment` (`userId` or `roleId`), optional `dueInHours` | References a valid `FormDefinition`. Creates a `WorkItem`; **run waits** until submitted. |
| `human_task` | `assignment` (`userId` or `roleId`), `instructions`, optional `formDefinitionId`, optional `dueInHours` | Generic human work. Creates a `WorkItem`; **run waits**. |
| `approval_task` | `assignment` (`userId` or `roleId`), `decisionOptions` (default `approve` / `reject` / `request_changes`), optional `recommendationVar` | Creates an approval `WorkItem`; **run waits**. Records the decision into variables. Must display any AI recommendation separately from the human decision ([AGENTS.md §19](../AGENTS.md)). |
| `ai_agent_action` | `agentDefinitionId`, `inputMapping`, `outputMapping`, `failurePolicy` | Executes through the AI runtime (mock provider in tests). Validates output against the agent's `outputSchema`, writes an `AgentRun`, returns structured output. Must **not** orchestrate. See [`AI_AGENT_ACTIONS.md`](./AI_AGENT_ACTIONS.md). |
| `condition` | `branches: { edgeId, condition }[]`, `defaultEdgeId?` | Pure routing node. Evaluates safe expressions (§6) to pick exactly one outgoing edge. No side effects. |
| `notification` | `channel` (`email` / `slack` / `in_app`), `template`, `recipients` | In-app is side-effect-light; external channels (`email`, `slack`) require a permission policy (invariant #9) and idempotency key. |
| `webhook_action` | `connectorActionId` or `{ url, method, headers, bodyTemplate }`, `permissionPolicy`, `idempotencyKeyTemplate`, `retryPolicy`, `timeoutSeconds` | External side effect. Requires explicit permission policy and idempotency key (invariant #9, runtime rule #6). |

### 2.4 Deferred node types (NOT in MVP)

Do not implement these until explicitly requested ([AGENTS.md §8.1, §21](../AGENTS.md)):

```text
parallel_gateway      join_gateway        timer_boundary_event
subprocess            BPMN import/export   custom code node
marketplace connector node                multi-agent collaborative node
```

The validator must **reject** any graph containing a node type outside the MVP set as part of invariant #10 (unsupported schema/type).

---

## 3. Graph Validation Invariants

A draft cannot transition to `validated` (and therefore cannot be published) unless **all ten** invariants below hold ([AGENTS.md §8.2](../AGENTS.md)). Validation runs in the designer in real time and again server-side at publish time. Each error must explain **how to fix it**, per the UI/UX standard ([AGENTS.md §19](../AGENTS.md)).

| # | Invariant | Error when violated | How the UI explains the fix |
|---|---|---|---|
| 1 | Exactly one `start` node exists. | `NO_START` (zero) or `MULTIPLE_START` (more than one). | "A process needs exactly one Start node. Add a Start node." / "Remove the extra Start node(s); only one is allowed." Highlight offending node(s). |
| 2 | At least one `end` node exists. | `NO_END`. | "Add an End node so the process can finish." Offer a one-click "Add End node". |
| 3 | Every node is reachable from `start`. | `UNREACHABLE_NODE` (per node). | "This node can't be reached from Start. Connect an edge from the main flow into it, or delete it." Dim unreachable nodes. |
| 4 | Every non-`end` node has ≥1 outgoing edge, **unless** it is a waiting task (`form_task`/`human_task`/`approval_task`) with explicit resume semantics. | `DEAD_END_NODE`. | "This node has no outgoing connection, so the process would stop here. Connect it to the next step or to an End node." |
| 5 | Every edge references valid node IDs. | `DANGLING_EDGE`. | "This connection points to a node that no longer exists. Delete or reconnect it." (Usually auto-cleaned when a node is deleted.) |
| 6 | Conditions compile and reference only valid variables declared in `variablesSchema`. | `BAD_CONDITION` (parse error) or `UNKNOWN_VARIABLE`. | "The branch condition references `request.amont`, which isn't a known field. Did you mean `request.amount`?" Show available fields. |
| 7 | Every `form_task` references a valid `FormDefinition`. | `MISSING_FORM`. | "This Form Task isn't linked to a form. Choose an existing form or create one." |
| 8 | Every `ai_agent_action` has a valid input schema, output schema, provider/model config, and failure policy. | `AI_ACTION_UNCONFIGURED` (sub-codes: `NO_AGENT_DEF`, `NO_INPUT_SCHEMA`, `NO_OUTPUT_SCHEMA`, `NO_PROVIDER`, `NO_FAILURE_POLICY`). | "This AI Agent Action is incomplete. Select an Agent, confirm its input/output schema, choose a provider/model, and set a failure policy (retry, route to a failure path, or fail the run)." |
| 9 | Every external side-effect action (`webhook_action`, external `notification`) has an explicit permission policy. | `NO_PERMISSION_POLICY`. | "This step calls an external system. Assign a permission policy that authorizes the side effect before publishing." |
| 10 | The graph `schemaVersion` is supported by the runtime (and contains only supported node types). | `UNSUPPORTED_SCHEMA_VERSION` or `UNSUPPORTED_NODE_TYPE`. | "This process uses graph schema `2.0.0`, which this environment doesn't support yet. Upgrade the runtime or re-author against a supported version." / "Node type `subprocess` isn't available yet." |

`validationResult` (the full list of errors/warnings with node IDs) is stored on the `ProcessVersion` so the designer can re-render error markers without re-validating, and so audit can show what was validated at publish time.

---

## 4. Draft / Publish Lifecycle

A `ProcessDefinition` owns many `ProcessVersion`s. Each version moves through a strict state machine. **Published versions are immutable** ([AGENTS.md §4.2](../AGENTS.md)).

### 4.1 State machine

```text
draft  ──validate──▶  validated  ──publish──▶  published  ──deprecate──▶  deprecated/archived
  ▲                       │                         │
  │                       │ (validation fails)      │ create-draft-from-published
  └───────────edit────────┘                         ▼
                                                  draft  (new version, higher versionNumber)
```

| State | Meaning | Allowed transitions |
|---|---|---|
| `draft` | Editable working copy. | `edit` (stay draft), `validate` → `validated` (or back to `draft` on failure). |
| `validated` | Passed all 10 invariants; not yet live. Editing returns it to `draft`. | `publish` → `published`; `edit` → `draft`. |
| `published` | **Immutable.** Runs reference this version. | `deprecate` → `deprecated`; `create-draft-from-published` → new `draft`. |
| `deprecated` / `archived` | Retired. No new runs start; in-flight runs continue on their bound version. | _(terminal)_ |

### 4.2 Immutability rules

- Once a version is `published`, its `graph`, `variablesSchema`, `versionNumber`, `immutableHash`, `publishedAt`, and `publishedBy` are frozen. Any write attempt is **rejected** and the rejection is auditable.
- `immutableHash` is a content hash of the published graph + variables schema. It is stored on the version and copied onto each `WorkflowRun` so tampering is detectable.
- "Editing" a published process means **`create-draft-from-published`**: the engine deep-copies the published graph into a new `draft` version with `versionNumber + 1`. The original published version is untouched.
- In-flight runs always continue executing the exact version they started on, even after newer versions are published or the definition is deprecated (runtime rule #1).

### 4.3 Audit events for the lifecycle

Every lifecycle transition emits an `AuditEvent` ([AGENTS.md §4.3, §7](../AGENTS.md)):

| Action | `eventType` | Notes |
|---|---|---|
| Create draft (new definition) | `process.created` + `version.draft_created` | `actorId`, `entityId = processVersionId`. |
| Edit draft | `version.draft_edited` | `before`/`after` graph diff metadata. |
| Validate draft | `version.validated` (or `version.validation_failed`) | Stores `validationResult`. |
| Publish version | `version.published` | Records `immutableHash`, `publishedBy`, `publishedAt`. |
| Create draft from published | `version.draft_created_from_published` | Links `sourceVersionId` → new `draftVersionId`. |
| Deprecate / archive | `version.deprecated` / `version.archived` | |

---

## 5. Runtime Execution Model

The runtime starts runs, advances active nodes, persists execution state, and pauses at human work. It enforces all eight runtime rules ([AGENTS.md §8.3](../AGENTS.md)).

### 5.1 The eight runtime rules

| # | Rule | How the engine enforces it |
|---|---|---|
| 1 | A run references **one immutable** `ProcessVersion`. | `WorkflowRun.processVersionId` + copied `immutableHash` are set at start and never change. |
| 2 | Persist **every** step transition. | Each node entry/exit writes/updates a `StepRun` and commits before the next step is attempted. State is fully reconstructable from the database. |
| 3 | **Idempotent**: retrying a step never duplicates side effects. | Side-effecting steps use idempotency keys (§7); `StepRun.attempt` tracks retries; the executor checks for an existing completed result before re-running. |
| 4 | Human tasks **pause** the run until completion. | Entering a `form_task`/`human_task`/`approval_task` sets the `StepRun` to `waiting` and the `WorkflowRun` to `waiting`; the engine stops advancing that branch. |
| 5 | AI actions write `AgentRun` records. | `ai_agent_action` execution always creates an `AgentRun` with input/output/tokenUsage/cost/status, regardless of success or failure. |
| 6 | External side effects use an **idempotency key**. | `webhook_action` and external `notification` derive a deterministic key from run + step + payload; replays reuse the prior result. |
| 7 | Failures **retry, route, or fail** per node policy. | Each side-effecting / AI node carries a `failurePolicy`/`retryPolicy`; on exhaustion the engine routes to a failure edge if defined, else marks the run `failed`. |
| 8 | All transitions emit `AuditEvent`. | Node entered/exited, task assigned/completed, AI started/completed/failed, decision made, side effect requested/executed/skipped, retry, dead-letter — each emits an event. |

### 5.2 `WorkflowRun` and `StepRun` states

```text
WorkflowRun.status:  pending → running → waiting ⇄ running → completed
                                              └────────────────▶ failed | canceled

StepRun.status:      pending → running → waiting ⇄ running → completed
                                                  └──────────▶ failed | skipped
```

- **`pending`** — created, not yet executed.
- **`running`** — actively executing the node body.
- **`waiting`** — paused on a `WorkItem` (human) or an async callback. The run is durable here indefinitely.
- **`completed`** — node finished; engine advances along outgoing edges.
- **`failed`** — node failed after policy exhaustion.
- **`skipped`** — node bypassed (e.g. branch not taken by a `condition`).

### 5.3 Durable runtime loop / job worker

The engine is driven by a **durable job worker**, not an in-process recursive call stack, so runs survive process restarts ([AGENTS.md §5, §20](../AGENTS.md)).

```text
Trigger sources that enqueue an "advance" job for a run:
  - run started
  - a WorkItem completed (form/human/approval)
  - an AI action completed/failed (async)
  - a webhook callback / external side effect resolved
  - a retry timer fired
  - a due/timer poll (post-MVP)

Worker loop (per run, serialized):
  1. Load run + its active StepRuns from the DB (source of truth).
  2. Call advanceRun(run): execute ready nodes deterministically (§9).
  3. Persist all transitions + emit AuditEvents inside a transaction.
  4. If the run is now waiting, stop — it resumes only when a new trigger arrives.
  5. If the run reached an end node on all active branches, mark it completed.
```

Per-run serialization (a run-scoped lock or single-flight key) guarantees deterministic, non-interleaved advancement and prevents double-processing of the same trigger.

### 5.4 How waiting tasks resume

1. Node enters → `StepRun` = `waiting`, `WorkflowRun` = `waiting`, a `WorkItem` is created and assigned (`assignedToUserId`/`assignedToRoleId`). Audit: `work_item.assigned`.
2. The run sits durably in `waiting`. No worker cycles are spent on it.
3. An authorized user completes the `WorkItem` (submits form / makes decision). Audit: `work_item.completed`. The result is written into run variables via the node's output mapping.
4. Completing the `WorkItem` enqueues an `advance` job. The worker sets that `StepRun` to `completed`, the run back to `running`, evaluates outgoing edges, and proceeds.

The same pattern covers async AI actions and webhook callbacks: the node parks in `waiting`, and the external completion enqueues the next `advance`.

---

## 6. Conditions and Rules

Branching uses a **safe, declarative expression format** — JSON field/operator/value clauses — **not arbitrary JavaScript** ([AGENTS.md §11.3, §8.2 invariant #6](../AGENTS.md)). This keeps the engine deterministic, testable, injection-resistant, and statically validatable against `variablesSchema`.

### 6.1 Condition shape

```json
{
  "field": "request.amount",
  "operator": "greater_than",
  "value": 10000
}
```

Compound conditions use explicit, bounded boolean grouping (no free-form code):

```json
{
  "all": [
    { "field": "request.amount", "operator": "greater_than", "value": 10000 },
    { "field": "ai.recommendation", "operator": "equals", "value": "approve" }
  ]
}
```

`all` (AND), `any` (OR), and `not` (negation of a single clause) are the only combinators. `field` is a dot-path into run variables and must resolve against `variablesSchema` at validation time.

### 6.2 Operator list

| Operator | Applies to | Meaning |
|---|---|---|
| `equals` / `not_equals` | any | Strict equality / inequality. |
| `greater_than` / `greater_than_or_equal` | number, date | Numeric / temporal comparison. |
| `less_than` / `less_than_or_equal` | number, date | Numeric / temporal comparison. |
| `in` / `not_in` | any vs. array | Membership in a fixed value list. |
| `contains` / `not_contains` | string, array | Substring / element containment. |
| `is_empty` / `is_not_empty` | any | Null / empty-string / empty-array check. |
| `is_true` / `is_false` | boolean | Boolean truthiness. |
| `between` | number, date | Inclusive range via `value: [min, max]`. |

### 6.3 Examples

Route high-value requests to a stricter approver:

```json
{ "field": "request.amount", "operator": "greater_than", "value": 10000 }
```

Take the "approved" branch only when the human approved:

```json
{ "field": "approval.decision", "operator": "equals", "value": "approve" }
```

Auto-route by AI classification with a confidence floor (AI output is **data**, the rules engine decides the branch):

```json
{
  "all": [
    { "field": "ai.priority", "operator": "in", "value": ["high", "urgent"] },
    { "field": "ai.confidence", "operator": "greater_than_or_equal", "value": 0.8 }
  ]
}
```

A `condition` node selects **exactly one** outgoing edge: the first branch whose condition is true, else `defaultEdgeId`. If no branch matches and no default exists, the run fails with `NO_MATCHING_BRANCH` (this should be prevented at authoring time by requiring a default).

---

## 7. Idempotency and Failure Handling

### 7.1 Idempotency keys

Every side-effecting step (`webhook_action`, external `notification`, AI tool calls) derives a **deterministic idempotency key**, typically:

```text
idempotencyKey = hash(workflowRunId + ":" + stepRunId + ":" + attempt-independent-payload-hash)
```

- Before performing the effect, the executor checks whether a result for this key already exists (in a side-effect ledger or by querying the connector when it supports idempotency).
- If found, it **reuses** the prior result instead of repeating the effect. Audit: `side_effect.skipped` (deduplicated).
- This makes worker re-delivery, crash-recovery replays, and retries safe (runtime rules #3, #6).

### 7.2 Retry policy

Each side-effecting / AI node carries a `retryPolicy`:

```text
retryPolicy
  maxAttempts: number          // e.g. 3
  backoff: "fixed" | "exponential"
  baseDelaySeconds: number
  maxDelaySeconds: number
  retryOn: [ "timeout", "5xx", "provider_error", ... ]
```

Retries reuse the same idempotency key, increment `StepRun.attempt`, and emit `step.retry` audit events. Retries are scheduled via a delayed `advance` job, not a blocking sleep, so the worker stays free.

### 7.3 Failure routing and dead-letter

On retry exhaustion, the node's `failurePolicy` decides:

| `failurePolicy.onFailure` | Behavior |
|---|---|
| `retry` | Already governed by `retryPolicy`; this is the pre-exhaustion phase. |
| `route` | Mark the `StepRun` `failed` but follow a designated **failure edge** (e.g. to a human triage `human_task`). The run continues. |
| `fail_run` | Mark the `StepRun` `failed` and the `WorkflowRun` `failed`. Emit `run.failed`. |
| `dead_letter` | Park the step in a **dead-letter** state for operator inspection/replay; run stays `waiting` on that branch. Emit `step.dead_lettered`. |

Every failure path emits audit events (`step.failed`, `step.retry`, `run.failed`, `step.dead_lettered`) with the captured `error`. Dead-lettered steps can be manually replayed; replay reuses the idempotency key so already-committed effects are not repeated.

---

## 8. Worked Example: Canonical Demo Workflow

Graph: `Start → Intake Form → AI Agent Review → Manager Approval → Notification → End`
(seed workflow **"Demo: Intake → AI Review → Manager Approval"**, [AGENTS.md §16.2](../AGENTS.md)).

Variable namespace (excerpt):

```text
request:  { title, description, amount }     // from intake form
ai:       { recommendation, summary, confidence }  // from AI action
approval: { decision, comment, decidedBy }   // from approval task
```

### 8.1 Step-by-step trace

| # | Action | StepRun | WorkflowRun status | Audit events |
|---|---|---|---|---|
| 0 | A `task_worker` starts a run of the published version. Run is bound to `processVersionId` + `immutableHash`. | — | `pending` → `running` | `run.started` |
| 1 | Enter **Start**. No config; immediately complete and follow the single edge. | `StepRun(start)`: pending→running→completed | `running` | `node.entered`, `node.exited` |
| 2 | Enter **Intake Form** (`form_task`). Create `WorkItem` assigned to the worker. Run parks. | `StepRun(intake)`: running→**waiting** | `running` → **`waiting`** | `node.entered`, `work_item.assigned` |
| 3 | Worker submits the form. Form data validated against the form schema, mapped into `request.*`. `advance` enqueued. | `StepRun(intake)`: waiting→completed | `waiting` → `running` | `work_item.completed`, `node.exited` |
| 4 | Enter **AI Agent Review** (`ai_agent_action`). Map `request.*` into agent input; render prompt from template; execute via provider (**mock provider in tests**). | `StepRun(aiReview)`: running | `running` | `node.entered`, `ai_action.started` |
| 5 | AI returns structured output; validated against the agent `outputSchema`; written to `ai.*`; `AgentRun` recorded (input/output/tokens/cost). The engine — not the AI — decides the next node. | `StepRun(aiReview)`: running→completed | `running` | `ai_action.completed`, `agent_run.recorded`, `node.exited` |
| 6 | Enter **Manager Approval** (`approval_task`). Create approval `WorkItem` assigned to an `approver`; surface `ai.recommendation` **separately** from the decision. Run parks. | `StepRun(approval)`: running→**waiting** | `running` → **`waiting`** | `node.entered`, `work_item.assigned` |
| 7 | Approver decides. Decision written to `approval.decision` (`approve` / `reject` / `request_changes`). `advance` enqueued. | `StepRun(approval)`: waiting→completed | `waiting` → `running` | `work_item.completed`, `approval.decision_made` |
| 8 | **Branch** on `approval.decision` (rules engine, §6) — see 8.2. | — | `running` | `node.exited` (chosen edge) |
| 9a | **approve** → Enter **Notification** (`notification`). Send via channel (in-app for demo; external requires policy + idempotency key). | `StepRun(notify)`: running→completed | `running` | `node.entered`, `side_effect.requested`, `side_effect.executed`, `node.exited` |
| 10a | Enter **End**. All active branches terminal. | `StepRun(end)`: running→completed | `running` → **`completed`** | `node.entered`, `node.exited`, `run.completed` |

### 8.2 Branching at Manager Approval

| Decision | Route | Outcome |
|---|---|---|
| `approve` | edge `approved` → Notification → End | Run completes after notifying. |
| `reject` | edge `rejected` → Notification (rejection message) → End | Run completes; requester informed of rejection. (Alternatively straight to End per design.) |
| `request_changes` | edge `changes` → back to **Intake Form** (or a dedicated revise `form_task`) | Run re-parks on a human task; loop continues until `approve`/`reject`. |

Each branch decision is deterministic given `approval.decision`, and the chosen/skipped edges are auditable. Notification to external channels (email/Slack) is gated by the policy engine and uses an idempotency key so a retried `advance` never double-sends.

### 8.3 Audit timeline (chronological summary)

```text
run.started
node.entered(start) → node.exited(start)
node.entered(intake) → work_item.assigned(intake)
work_item.completed(intake) → node.exited(intake)
node.entered(aiReview) → ai_action.started
ai_action.completed → agent_run.recorded → node.exited(aiReview)
node.entered(approval) → work_item.assigned(approval)
work_item.completed(approval) → approval.decision_made(decision=approve)
node.exited(approval, edge=approved)
node.entered(notify) → side_effect.requested → side_effect.executed → node.exited(notify)
node.entered(end) → node.exited(end) → run.completed
```

This is exactly the timeline the Audit Timeline UI must render, distinguishing human, system, AI, and connector events ([AGENTS.md §19](../AGENTS.md)).

---

## 9. Pseudocode: Deterministic `advanceRun()`

> **Illustrative planning pseudocode only.** This is TypeScript-flavored to communicate intent. It is **not** the implementation, omits error plumbing, persistence transactions, and locking details, and must not be copied verbatim into production code.

```ts
// ILLUSTRATIVE — NOT PRODUCTION CODE

function advanceRun(run: WorkflowRun): void {
  const version = loadImmutableProcessVersion(run.processVersionId); // rule #1
  assert(version.immutableHash === run.immutableHash);              // tamper check

  // Active branches are the StepRuns currently 'running' or freshly 'ready'.
  let ready: StepRun[] = collectReadyStepRuns(run);

  while (ready.length > 0) {
    const step = ready.shift()!;
    const node = version.graph.nodes[step.nodeId];

    transition(step, "running");                 // persisted + audited (rules #2,#8)
    emitAudit("node.entered", run, step, node);

    const result = executeNode(node, run, step); // deterministic dispatch (§5)

    switch (result.kind) {
      case "completed":
        applyOutputMapping(run, node, result.output); // writes run variables
        transition(step, "completed");
        emitAudit("node.exited", run, step, node);
        enqueueNextSteps(run, version, node);          // follow edges (§6 routing)
        break;

      case "waiting":                              // human task / async callback
        transition(step, "waiting");               // rule #4
        setRunStatus(run, "waiting");
        // WorkItem already created by executeNode; STOP advancing this branch.
        // Resumes only when a completion trigger enqueues a new advance (§5.4).
        break;

      case "failed":
        handleFailure(run, version, node, step, result.error); // §7: retry/route/fail/DLQ
        break;
    }

    ready = collectReadyStepRuns(run); // re-collect; condition nodes may have opened edges
  }

  if (allActiveBranchesAtEnd(run)) {
    setRunStatus(run, "completed");
    emitAudit("run.completed", run);
  }
}

// Picks exactly one outgoing edge for a node using the safe rules engine (§6).
function enqueueNextSteps(run, version, node): void {
  const edges = outgoingEdges(version.graph, node.id);
  if (node.type === "condition") {
    const chosen = firstMatchingEdge(edges, run.variables) ?? defaultEdge(node);
    if (!chosen) throw new RunError("NO_MATCHING_BRANCH");
    markSkipped(edges.filter(e => e !== chosen)); // audited as skipped
    createReadyStepRun(run, chosen.targetNodeId);
  } else {
    // Unconditional / labeled edges: create a StepRun for each valid target.
    for (const e of edges.filter(e => conditionHolds(e.condition, run.variables))) {
      createReadyStepRun(run, e.targetNodeId);
    }
  }
}

// Side-effecting executors are idempotent (rules #3, #6; §7).
function executeSideEffect(node, run, step): NodeResult {
  const key = idempotencyKey(run.id, step.id, node);
  const prior = lookupSideEffect(key);
  if (prior) { emitAudit("side_effect.skipped", run, step); return prior.result; }

  emitAudit("side_effect.requested", run, step);
  const out = callConnectorWithPolicyCheck(node, run);   // policy engine authorizes
  recordSideEffect(key, out);
  emitAudit("side_effect.executed", run, step);
  return { kind: "completed", output: out };
}
```

Key properties illustrated: a run is pinned to an immutable version; every transition is persisted and audited; human/async nodes park the branch in `waiting` instead of blocking; condition nodes select exactly one edge via the safe rules engine; and side effects are idempotent and policy-gated.

---

## 10. References

- [`AGENTS.md`](../AGENTS.md) — master instructions. Especially §4.1 (AI is an action), §4.2 (immutability), §4.3 (audit), §7 (domain model), §8 (workflow semantics), §11.3 (conditions), §16 (testing), §19 (UX).
- [`CLAUDE.md`](../CLAUDE.md) — project operating rules.
- [`SPEC.md`](./SPEC.md) — product spec and acceptance criteria.
- [`ARCHITECTURE.md`](./ARCHITECTURE.md) — module boundaries and cross-cutting concerns.
- [`DOMAIN_MODEL.md`](./DOMAIN_MODEL.md) — entity definitions (`ProcessVersion`, `WorkflowRun`, `StepRun`, `WorkItem`, `AgentRun`, `AuditEvent`).
- [`AI_AGENT_ACTIONS.md`](./AI_AGENT_ACTIONS.md) — AI Agent Action contract, provider abstraction, schemas.
- [`SECURITY_MODEL.md`](./SECURITY_MODEL.md) — RBAC, prompt injection, secrets, policy engine.
- [`TESTING_STRATEGY.md`](./TESTING_STRATEGY.md) — unit/integration/E2E/security layers and golden-path seed.
- [`ROADMAP.md`](./ROADMAP.md) — phased delivery and deferred features.
