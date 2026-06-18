# ROADMAP

**Status:** Draft / Last updated 2026-06-17

A phased delivery plan for the low-code/no-code BPM platform where AI agents are governed
workflow **actions** (not uncontrolled orchestrators). This roadmap maps the 12 `/goal`
prompts from [`AGENTS.md`](../AGENTS.md) section 15 onto delivery phases, defines exit
criteria, and records what is explicitly out of scope.

---

## Table of Contents

1. [North Star & MVP Definition](#1-north-star--mvp-definition)
2. [Phased Roadmap](#2-phased-roadmap)
3. [Goal-to-Phase Mapping](#3-goal-to-phase-mapping)
4. [Milestones & Exit Criteria](#4-milestones--exit-criteria)
5. [Out-of-Scope / Deferred](#5-out-of-scope--deferred)
6. [Dependencies & Sequencing Risks](#6-dependencies--sequencing-risks)
7. [References](#7-references)

---

## 1. North Star & MVP Definition

### North Star invariant

```text
Business users configure workflows.
The workflow engine executes deterministic state transitions.
AI agents provide structured recommendations/actions within strict boundaries.
Humans approve material business decisions.
Every step is versioned, permissioned, and audited.
```

The platform succeeds when a **non-developer can model a business process safely**, and a
**developer/admin can extend it** without compromising auditability, security, or reliability.

### Canonical MVP demo

The first product demo must prove this workflow end to end:

```text
Start → Intake Form → AI Agent Review → Manager Approval → Notification → End
```

The MVP is **done** when a user can do all of the following against the seeded
`Demo: Intake → AI Review → Manager Approval` workflow:

1. Create a process visually.
2. Add form fields and workflow nodes.
3. Configure an AI Agent Action with input/output schemas.
4. Publish an **immutable** process version.
5. Start a workflow run.
6. Pause at human tasks.
7. Execute the AI action safely with a **mocked/test provider** (no real LLM call).
8. Route to Manager Approval.
9. Complete the run.
10. View a **complete audit timeline** of every step.

### MVP acceptance pillars

| Pillar | What "done" means |
|---|---|
| Deterministic engine | Workflow runtime advances nodes via persisted, replayable state transitions. |
| AI as action | AI nodes return schema-validated structured output; they never mutate state, publish, or send messages directly. |
| Immutable publishing | A published `ProcessVersion` cannot be mutated; new edits create a new draft. |
| Human-in-the-loop | Material decisions (approval) are routed to humans; AI only recommends. |
| Audit-first | Every meaningful event emits an `AuditEvent`; the timeline is viewable by authorized users. |
| Mock-only AI in tests | No real external LLM provider is ever called in tests. |
| Tenant-aware RBAC | Permissions enforced per workspace and role for every sensitive operation. |

---

## 2. Phased Roadmap

Each phase is a coherent band of vertical slices. Work proceeds one `/goal` (one vertical
slice) at a time per [`AGENTS.md`](../AGENTS.md) section 2.

### Phase 0 — Foundation

App boots locally; database initialization works; CI quality gates are green.

- Project scaffolding and modular layout per [`AGENTS.md`](../AGENTS.md) section 6.
- Database init + migrations; seed one workspace and one admin user.
- `npm test`, `npm run lint`, `npm run typecheck`, `npm run build` all pass.
- README + setup docs explain how to boot the app locally.

### Phase 1 — Domain & Process Modeling

The data model, graph schema, validation, and immutable publish lifecycle.

- Core domain models with migrations and repository/service tests (`Workspace`, `User`,
  `Role`, `ProcessDefinition`, `ProcessVersion`, `WorkflowRun`, `StepRun`, `WorkItem`,
  `AgentDefinition`, `AgentRun`, `AuditEvent`).
- Process graph schema for MVP node types: `start`, `end`, `form_task`, `human_task`,
  `approval_task`, `ai_agent_action`, `condition`, `notification`, `webhook_action`.
- Graph validator enforcing all invariants in [`AGENTS.md`](../AGENTS.md) section 8.2.
- Draft → validated → published → archived lifecycle with **immutable published versions**.
- Audit events for create, validate, publish, and draft-from-published.

### Phase 2 — Builder UX

The visual, low-code authoring experience for non-developers.

- Visual process designer: drag/drop nodes, connect edges, side-panel config, real-time
  validation, save/reload draft, publish with version number.
- Form builder: schema-backed forms (text, number, date, select, checkbox, textarea),
  required fields, validation rules, versioning, attach form to a `form_task` node.

### Phase 3 — Runtime

Durable, deterministic execution with human tasks and conditions.

- Workflow runtime: start a run, create `StepRun`s, enter nodes, pause at
  form/human/approval tasks, resume on completion, evaluate safe conditions, complete at End.
- `WorkItem` lifecycle: assignment, claim, completion, results feeding back into variables.
- Seeded demo workflow runs end to end **without** AI execution yet.
- Happy path plus at least two failure paths covered by tests.

### Phase 4 — AI Agent Actions

AI as a strictly governed action, executed through a provider abstraction.

- LLM provider interface with a **mock provider** used in tests.
- AI action contract per [`AGENTS.md`](../AGENTS.md) section 9: input/output schemas, prompt
  templates, provider/model config, retry/failure policy, audit/retention policy.
- Runtime executes AI action, validates structured output, quarantines invalid output,
  records `AgentRun`, returns output to the runtime which decides the next step.
- AI → approval route: intake output flows into AI review, recommendation stored, Manager
  Approval task created, approve/reject/request_changes decisions branch the run.

### Phase 5 — Governance

RBAC, the audit timeline UI, and security hardening complete the MVP.

- RBAC for all MVP roles (`workspace_admin`, `process_admin`, `process_designer`,
  `process_viewer`, `task_worker`, `approver`, `auditor`, `integration_admin`, `ai_admin`);
  unauthorized access is rejected and tested.
- Audit timeline UI: chronological view distinguishing human, system, AI, and connector
  events; sensitive prompt/output details respect retention and permission policy.
- Security hardening: prompt-injection fixtures, tool-allowlist enforcement,
  schema-invalid-output handling, unauthorized AI-config tests, secret redaction,
  external side-effect human-review enforcement, security checklist docs.

### Post-MVP — Later Phases

Pursued only after the MVP demo is green and stable. See section 5 for the deferred list.

- Operational scale: multi-region, horizontal worker scaling.
- Process migration tooling (move runs/definitions across versions).
- BPMN 2.0 import/export.
- Connector / template marketplace.
- Multi-agent autonomous orchestration (still bounded by governance).
- Advanced analytics dashboards and process mining.
- Enterprise SSO (if/when selected as the auth provider requirement).

---

## 3. Goal-to-Phase Mapping

The 12 sequential goals from [`AGENTS.md`](../AGENTS.md) section 15, mapped to phases.

| Goal # | Title | Phase | Key deliverable |
|---|---|---|---|
| 1 | Project foundation | Phase 0 | App boots; DB init; seed workspace + admin; CI gates pass. |
| 2 | Core domain schema | Phase 1 | Versioned domain models + migrations; immutable published `ProcessVersion`. |
| 3 | Process graph schema & validation | Phase 1 | MVP node types + validator rejecting invalid graphs. |
| 4 | Draft/publish lifecycle | Phase 1 | Draft → validate → publish (immutable) → draft-from-published; audit events. |
| 5 | Visual process designer MVP | Phase 2 | Drag/drop designer with config panels and live validation. |
| 6 | Form builder MVP | Phase 2 | Schema-backed forms attached to `form_task` nodes; submission validation. |
| 7 | Workflow runtime MVP | Phase 3 | Durable run/step execution; pause/resume at tasks; conditions; End. |
| 8 | AI Agent Action runtime (mock provider) | Phase 4 | Mock-provider execution; output schema validation; `AgentRun` records. |
| 9 | AI → approval route | Phase 4 | Intake → AI review → Manager Approval branching with full audit trail. |
| 10 | RBAC MVP | Phase 5 | Role-enforced permissions; unauthorized access rejected and tested. |
| 11 | Audit timeline UI | Phase 5 | Chronological, permission-aware event timeline UI + API. |
| 12 | Security hardening & prompt-injection tests | Phase 5 | Injection fixtures, tool allowlists, redaction, side-effect review tests. |

---

## 4. Milestones & Exit Criteria

A phase is complete only when its exit criteria are met **and** the standard gates pass
(`npm test`, `npm run lint`, `npm run typecheck`, `npm run build`; `npm run test:e2e` where
applicable). No phase may weaken or delete tests to pass.

### Phase 0 exit criteria

- [ ] App boots locally with documented package scripts.
- [ ] Database initializes and migrates cleanly.
- [ ] Seed creates exactly one workspace and one admin user.
- [ ] README explains setup end to end.
- [ ] Test / lint / typecheck / build all pass in CI.

### Phase 1 exit criteria

- [ ] All MVP domain models exist with migrations and repository/service tests.
- [ ] Published `ProcessVersion` fields are immutable; mutation attempts fail and are tested.
- [ ] Graph validator enforces every invariant in [`AGENTS.md`](../AGENTS.md) section 8.2.
- [ ] Draft/publish lifecycle works including draft-from-published.
- [ ] Audit events emitted for create, validate, publish, draft-from-published.

### Phase 2 exit criteria

- [ ] Users can build, save, reload, and publish a draft visually.
- [ ] Validation errors are shown inline with guidance on how to fix them.
- [ ] Form builder supports all MVP field types, required flags, and versioning.
- [ ] A form can be attached to a `form_task` node and submissions are validated.

### Phase 3 exit criteria

- [ ] A published process starts a `WorkflowRun` and creates `StepRun`s.
- [ ] Runtime pauses at form/human/approval tasks and resumes on completion.
- [ ] Conditions evaluate via the safe expression format (no arbitrary code).
- [ ] Seeded demo runs end to end without AI execution.
- [ ] Happy path plus at least two failure paths are tested.

### Phase 4 exit criteria

- [ ] AI actions execute through the provider abstraction using the mock provider in tests.
- [ ] AI output is validated against `outputSchema`; invalid output is quarantined.
- [ ] `AgentRun` records capture input/output/tool calls per audit/retention policy.
- [ ] AI → approval route stores the recommendation and branches on the human decision.
- [ ] No real external LLM provider is called anywhere in tests.

### Phase 5 exit criteria

- [ ] All MVP roles enforce permissions; unauthorized access is rejected and tested.
- [ ] Audit timeline UI shows all event categories chronologically, permission-aware.
- [ ] Sensitive prompt/output details respect retention and permission policy.
- [ ] Prompt-injection, invalid-output, forbidden-tool, redaction, and side-effect-review
      tests pass.
- [ ] Security checklist documentation exists and is current.

### MVP milestone (demo-ready)

- [ ] `Start → Intake Form → AI Agent Review → Manager Approval → Notification → End`
      runs end to end against the seed workflow with the mock AI provider.
- [ ] The published version used by the run is immutable.
- [ ] The full audit timeline is viewable by an authorized user.

---

## 5. Out-of-Scope / Deferred

Per [`AGENTS.md`](../AGENTS.md) section 21, the following are **not** built in the MVP unless
explicitly requested. They are recorded here so scope stays tight.

### Do-not-build-yet (AGENTS.md 21)

- Billing / pricing.
- Marketplace (connector or public template).
- Full BPMN 2.0 import/export.
- Arbitrary custom-code nodes.
- Unrestricted MCP server installation.
- Multi-agent autonomous orchestration.
- Production LLM provider calls in tests.
- Mobile app.
- Complex analytics dashboards.
- Process mining.
- Enterprise SSO (unless selected as the auth provider requirement).

### Deferred node types (AGENTS.md 8.1)

`parallel_gateway`, `join_gateway`, `timer_boundary_event`, `subprocess`, BPMN
import/export, custom code node, marketplace connector node, multi-agent collaborative node.

### Later operational phases (AGENTS.md 20)

Multi-region, horizontal worker scaling, process migration tooling, connector marketplace,
and advanced analytics are post-MVP and tracked under the **Post-MVP** band above.

---

## 6. Dependencies & Sequencing Risks

### Hard dependencies (must respect order)

- **Phase 0 → all.** Nothing ships without a booting app, DB init, seed, and CI gates.
- **Domain schema (Goal 2) → graph validation (Goal 3) → publish lifecycle (Goal 4).**
  Validation needs the schema; publishing needs validation.
- **Publish lifecycle (Goal 4) → runtime (Goal 7).** A run must reference an immutable
  published `ProcessVersion`.
- **Runtime (Goal 7) → AI action runtime (Goal 8) → AI→approval route (Goal 9).** AI is an
  action invoked by the runtime; the approval route depends on AI output existing.
- **Provider abstraction → any AI work.** The mock provider interface must land before AI
  actions execute, to keep real LLM calls out of tests.
- **Audit event emission (woven through Phases 1–4) → audit timeline UI (Goal 11).** The UI
  can only render events that the engine already emits.

### Soft dependencies (can parallelize with care)

- Builder UX (Goals 5–6) can progress alongside late Phase 1, but the designer must target
  the finalized graph schema to avoid rework.
- RBAC (Goal 10) is most efficient after the core resources exist, but permission checks
  should be designed in from Phase 1 rather than retrofitted.

### Sequencing risks & mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Graph schema churn after the designer is built | Rework in designer + validator | Freeze the schema contract (versioned) before Phase 2 designer work. |
| Audit events added late | Timeline UI has nothing to render; gaps in compliance | Emit `AuditEvent`s as each transition is implemented, not at the end. |
| RBAC retrofitted | Security holes, broad refactors | Thread permission checks through services from Phase 1. |
| Real LLM creep into tests | Flaky, costly, non-deterministic tests; secret leakage | Mock provider first; CI guard that fails on real provider use. |
| Immutability assumed but not enforced | Published versions silently mutated | Enforce immutability at the persistence layer with tests in Phase 1. |
| Idempotency gaps in side effects | Duplicated notifications/webhooks on retry | Require idempotency keys for all side-effect actions in Phase 3+. |

---

## 7. References

- [`AGENTS.md`](../AGENTS.md) — master coding-agent instructions (mission, goals, scope).
- [`CLAUDE.md`](../CLAUDE.md) — project operating rules.
- [`RUNBOOK.md`](./RUNBOOK.md) — operational setup, demo walkthrough, troubleshooting.
- [`SPEC.md`](./SPEC.md) — product specification and acceptance scenarios.
- [`ARCHITECTURE.md`](./ARCHITECTURE.md) — module boundaries and runtime invariants.
- [`DOMAIN_MODEL.md`](./DOMAIN_MODEL.md) — entities and relationships.
- [`AI_AGENT_ACTIONS.md`](./AI_AGENT_ACTIONS.md) — AI action contract details.
- [`SECURITY_MODEL.md`](./SECURITY_MODEL.md) — RBAC, LLM security, secrets policy.
- [`TESTING_STRATEGY.md`](./TESTING_STRATEGY.md) — test layers and golden-path seed.
