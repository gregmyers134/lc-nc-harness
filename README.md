# BPM AI Platform

A low-code/no-code Business Process Management (BPM) platform where **AI agents are governed workflow actions** — never uncontrolled orchestrators. The workflow engine performs deterministic, auditable state transitions; AI agents produce structured recommendations within strict boundaries; humans approve material decisions.

See [AGENTS.md](./AGENTS.md) for the master product specification and [`docs/`](./docs) for design documents.

## Status

MVP, built in vertical slices — all complete:

1. ✅ Project foundation (composition root, in-memory store, audit recorder)
2. ✅ Core domain schema (entities, RBAC roles, workspace bootstrap)
3. ✅ Process graph validation (§8.2 publish invariants)
4. ✅ Draft/publish lifecycle (immutable, hash-stamped published versions)
5. ✅ Workflow runtime (deterministic single-token engine, pause/resume, conditions)
6. ✅ AI Agent Action runtime (mock provider, schema validation, tool allowlist, injection-resistant)
7. ✅ Seeded demo: `Start → Intake Form → AI Review → Manager Approval → Notification → End`

Run `npm run seed` to watch the demo publish and execute end-to-end with a full audit timeline. `npm test` runs 63 tests across all slices.

## Stack

- **Runtime:** Node.js ≥ 22.6 with native TypeScript execution (`--experimental-transform-types`)
- **Validation:** [Zod](https://zod.dev)
- **Tests:** `node:test` (built-in runner)
- **Persistence:** in-memory `Repository` abstraction (swappable for Postgres/Prisma later)

No build step is required to run; TypeScript executes directly.

## Setup

```bash
npm install
cp .env.example .env   # FAKE/TEST values only — never commit real secrets
```

## Scripts

| Command | Purpose |
|---|---|
| `npm start` | Boot the app (composition-root health check) |
| `npm run dev` | Boot in watch mode |
| `npm run seed` | Load the demo workflow and run it end-to-end |
| `npm test` | Run the `node:test` suite |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm run build` | Type-emit to `dist/` |

## Architecture

The composition root ([`src/app/context.ts`](./src/app/context.ts)) wires a `Store`, a `Clock`, and an `AuditRecorder`. Services receive an `AppContext` and never construct collections directly, so persistence and time are injectable — tests build isolated contexts with a fixed clock.

```
src/
  core/          ids, Result type, Clock abstraction
  persistence/   Repository interface, in-memory collection, Store registry
  domain/        enums, graph schema (Zod), entity model types
  modules/
    audit/       append-only AuditRecorder
  app/           AppContext composition root
```

### Core invariants

- **AI is an action, not the engine.** AI agents only write `AgentRun` records; they never mutate run state directly.
- **Published versions are immutable.** Lifecycle: `draft → validated → published → archived`. Edits create a new draft.
- **Audit is first-class.** Every meaningful transition emits an append-only `AuditEvent`.
- **Tenant isolation.** Every business entity is scoped by `workspaceId`.

## Testing & security guarantees

- No real external LLM provider is ever called in tests; a deterministic mock provider is used.
- AI output is schema-validated and quarantined on mismatch.
- Prompt-injection fixtures assert that document/user text is treated as data, not instructions.
