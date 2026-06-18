# Claude Code Project Instructions

Read and follow the full project instructions here:

@AGENTS.md

## Project-specific operating rules

- Use `/goal` for implementation work.
- Work in small, verifiable vertical slices.
- Always run tests, lint, typecheck, and build when relevant.
- Never remove or weaken tests to satisfy a goal.
- Never call real external LLM providers in tests.
- AI agents must be workflow actions, not uncontrolled workflow orchestrators.
- Published workflow versions must be immutable.
- Every workflow execution event must be auditable.
