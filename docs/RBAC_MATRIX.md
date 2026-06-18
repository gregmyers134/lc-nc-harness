# RBAC Matrix

**Status: Draft / Last updated 2026-06-17**

This document defines the role-based access control (RBAC) model for the low-code/no-code
BPM platform. It operationalizes the requirements in [`../AGENTS.md`](../AGENTS.md) §10.3
and the deny-by-default / audited-denial requirements referenced throughout
[`./SECURITY_MODEL.md`](./SECURITY_MODEL.md). All checks are enforced **server-side, per
resource, per workspace.**

---

## Table of Contents

1. [Roles](#1-roles)
2. [Permission Catalog](#2-permission-catalog)
3. [Role × Permission Matrix](#3-role--permission-matrix)
4. [Enforcement Notes](#4-enforcement-notes)
5. [Test Expectations](#5-test-expectations)
6. [References](#references)

---

## 1. Roles

The nine MVP roles (AGENTS.md §10.3). Roles are scoped to a workspace (tenant) and assigned
via `WorkspaceMembership`.

| Role | Description |
|------|-------------|
| `workspace_admin` | Full control of a workspace: members, roles, settings, processes, runs, AI, connectors, and audit. |
| `process_admin` | Manages process definitions and their lifecycle: create/edit drafts, publish/deprecate versions, and full run operations. |
| `process_designer` | Designs and edits process drafts and forms but cannot publish versions. |
| `process_viewer` | Read-only access to process definitions and workflow runs. |
| `task_worker` | Completes assigned human/form tasks; does not approve or design processes. |
| `approver` | Reviews and approves/rejects approval tasks (material business decisions). |
| `auditor` | Read-only access to audit logs and AI prompts/outputs for compliance review. |
| `integration_admin` | Configures connectors and MCP tools (external integrations). |
| `ai_admin` | Configures AI providers and AI Agent Action definitions. |

> Roles are additive in principle; a user may hold multiple memberships/roles, and effective
> permissions are the union. The matrix below describes each role in isolation.

---

## 2. Permission Catalog

Permission-checked operations (AGENTS.md §10.3) plus sensible additions.

| Permission key | Operation |
|----------------|-----------|
| `process.draft.create` | Create a new process draft. |
| `process.draft.edit` | Edit an existing process draft. |
| `process.version.publish` | Publish an immutable process version. |
| `process.version.deprecate` | Deprecate / archive a published version. |
| `run.start` | Start a workflow run. |
| `run.view` | View workflow runs and their state. |
| `task.complete` | Complete an assigned human/form task. |
| `task.approve` | Approve / reject / request-changes on an approval task. |
| `ai.provider.configure` | Configure AI providers (credentials, models). |
| `ai.action.configure` | Configure AI Agent Action definitions (schemas, prompts, policies). |
| `connector.configure` | Configure connectors / MCP tools. |
| `audit.view` | View audit logs / event timeline. |
| `ai.io.view` | View AI prompts / inputs / outputs (subject to retention policy). |
| `members.manage` | Manage workspace members and role assignments. |
| `form.manage` | Create / edit / version forms. |
| `dataobject.manage` | Create / edit data objects and schemas. |

---

## 3. Role × Permission Matrix

✓ = allowed, ✗ = denied. Deny-by-default: anything not explicitly ✓ is ✗.

| Permission | workspace_admin | process_admin | process_designer | process_viewer | task_worker | approver | auditor | integration_admin | ai_admin |
|------------|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| `process.draft.create` | ✓ | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |
| `process.draft.edit` | ✓ | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |
| `process.version.publish` | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |
| `process.version.deprecate` | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |
| `run.start` | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |
| `run.view` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ |
| `task.complete` | ✓ | ✓ | ✗ | ✗ | ✓ | ✗ | ✗ | ✗ | ✗ |
| `task.approve` | ✓ | ✓ | ✗ | ✗ | ✗ | ✓ | ✗ | ✗ | ✗ |
| `ai.provider.configure` | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ |
| `ai.action.configure` | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ |
| `connector.configure` | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ | ✗ |
| `audit.view` | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ | ✗ | ✗ |
| `ai.io.view` | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ | ✗ | ✓ |
| `members.manage` | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |
| `form.manage` | ✓ | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |
| `dataobject.manage` | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |

Consistency rationale:

- Only `approver`, `process_admin`, and `workspace_admin` can `task.approve`.
- Only `auditor` and `workspace_admin` can `audit.view`; AI I/O viewing adds `ai_admin`.
- Only `ai_admin` and `workspace_admin` configure AI providers/actions.
- Only `integration_admin` and `workspace_admin` configure connectors/MCP tools.
- `process_viewer` is strictly read-only; `task_worker` completes tasks but cannot approve
  or design.
- Only `workspace_admin` manages members/roles.

---

## 4. Enforcement Notes

1. **Server-side enforcement.** Every permission check runs on the backend at the API/service
   boundary. Frontend gating is UX only and is never the security control.
2. **Per resource & per workspace.** Checks combine `(permission, workspaceId, resourceId)`.
   A user must both hold the permission *and* belong to the resource's workspace. Cross-tenant
   access is denied (see [`./SECURITY_MODEL.md`](./SECURITY_MODEL.md) §6).
3. **Deny-by-default.** Any operation not explicitly granted is denied. New operations start
   denied until added to the catalog and matrix.
4. **Audited denials.** Every denied request emits a `permission.denied` `AuditEvent`
   (actor, attempted permission, resource, workspace, timestamp).
5. **No existence leakage.** Cross-tenant or unauthorized lookups respond as not-found rather
   than revealing that a resource exists in another workspace.
6. **AI actions inherit run scope.** AI Agent Actions and their tools operate within the
   workflow run's workspace and permission context; they cannot escalate.

---

## 5. Test Expectations

Per AGENTS.md §16.1, each role has tests proving allowed and rejected operations. Below,
"allowed" = test asserts success; "rejected" = test asserts denial + `permission.denied`
audit event.

| Role | Should be ALLOWED | Should be REJECTED |
|------|-------------------|--------------------|
| `workspace_admin` | All permissions in the catalog. | Cross-tenant access to another workspace. |
| `process_admin` | draft create/edit, publish, deprecate, run start/view, task complete/approve, form/dataobject manage. | ai/provider/connector config, audit.view, members.manage. |
| `process_designer` | draft create/edit, form.manage, run.view. | publish, run.start, task.approve, ai/connector config, audit.view. |
| `process_viewer` | run.view. | any create/edit/publish/start/complete/approve/configure. |
| `task_worker` | task.complete, run.view. | task.approve, draft edit, publish, run.start, any config. |
| `approver` | task.approve, run.view. | task.complete (unless also assigned), publish, draft edit, any config, audit.view. |
| `auditor` | audit.view, ai.io.view, run.view. | any create/edit/publish/start/complete/approve/configure. |
| `integration_admin` | connector.configure. | ai config, publish, draft edit, task ops, audit.view. |
| `ai_admin` | ai.provider.configure, ai.action.configure, ai.io.view. | connector.configure, publish, draft edit, task ops, audit.view (non-AI), members.manage. |

Additional cross-cutting tests:

- **Unauthorized access** — for every permissioned endpoint, a role lacking the permission
  is rejected (maps to Security Test S7 in [`./SECURITY_MODEL.md`](./SECURITY_MODEL.md) §9).
- **Tenant isolation** — a privileged user in workspace A cannot exercise any permission
  against workspace B (Security Test S6).
- **Denial auditing** — each rejection asserts a `permission.denied` audit event.

---

## References

- [`../AGENTS.md`](../AGENTS.md) — master instructions (§10.3 RBAC, §16.1 tests)
- [`../CLAUDE.md`](../CLAUDE.md) — project operating rules
- [`./SECURITY_MODEL.md`](./SECURITY_MODEL.md) — threat model, tenant isolation, test matrix
- [`./AUDIT_MODEL.md`](./AUDIT_MODEL.md) — `permission.denied` and other audit events
- [`./TESTING_STRATEGY.md`](./TESTING_STRATEGY.md) — test layers
- [`./DOMAIN_MODEL.md`](./DOMAIN_MODEL.md) — `Role`, `WorkspaceMembership`, permissions
