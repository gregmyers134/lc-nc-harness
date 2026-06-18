import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixedClock } from '../core/clock.ts';
import { createAppContext } from '../app/context.ts';
import { runDemoWorkflow, seedDemoWorkspace } from './seed.ts';

function setup() {
  return createAppContext({ clock: fixedClock('2026-06-17T00:00:00.000Z', 1) });
}

test('E2E: the demo workflow publishes and runs to completion', async () => {
  const ctx = setup();
  const seed = await seedDemoWorkspace(ctx);

  // The published version is immutable and points the definition at it.
  const def = await ctx.store.processDefinitions.require(seed.processDefinitionId);
  assert.equal(def.latestPublishedVersionId, seed.publishedVersionId);
  const version = await ctx.store.processVersions.require(seed.publishedVersionId);
  assert.equal(version.status, 'published');
  assert.ok(version.immutableHash);

  const result = await runDemoWorkflow(ctx, seed, {
    amount: 500,
    description: 'Small office expense.',
    category: 'expense',
  });
  assert.equal(result.status, 'completed');
  assert.equal(result.recommendation, 'approve');
  assert.equal(result.decision, 'approve');
});

test('E2E: high-value request is recommended for rejection and branches accordingly', async () => {
  const ctx = setup();
  const seed = await seedDemoWorkspace(ctx);
  const result = await runDemoWorkflow(ctx, seed, {
    amount: 50000,
    description: 'Large vendor contract.',
    category: 'contract',
  });
  assert.equal(result.status, 'completed');
  assert.equal(result.recommendation, 'reject');
  assert.equal(result.decision, 'reject');

  // Rejected path must NOT have sent the approval notification.
  const steps = await ctx.store.stepRuns.list(
    (s) => s.workflowRunId === result.runId,
  );
  assert.ok(!steps.some((s) => s.nodeType === 'notification'));
  assert.ok(steps.some((s) => s.nodeId === 'end_other' && s.status === 'completed'));
});

test('E2E: the AI agent only recommends; the human decision is recorded separately', async () => {
  const ctx = setup();
  const seed = await seedDemoWorkspace(ctx);
  const result = await runDemoWorkflow(ctx, seed, {
    amount: 500,
    description: 'Expense.',
    category: 'expense',
  });

  // An AgentRun was recorded (AI is an action, not the engine).
  const agentRuns = await ctx.store.agentRuns.list(
    (r) => r.workflowRunId === result.runId,
  );
  assert.equal(agentRuns.length, 1);
  assert.equal(agentRuns[0]?.status, 'completed');

  // The approval WorkItem carries the AI recommendation as context, and records
  // the human's decision distinctly.
  const items = await ctx.store.workItems.list(
    (w) => w.workflowRunId === result.runId && w.nodeType === 'approval_task',
  );
  assert.equal(items.length, 1);
  assert.equal(items[0]?.decision, 'approve');
  assert.ok(items[0]?.context);
});

test('E2E: the audit timeline captures the full governed sequence', async () => {
  const ctx = setup();
  const seed = await seedDemoWorkspace(ctx);
  const result = await runDemoWorkflow(ctx, seed, {
    amount: 500,
    description: 'Expense.',
    category: 'expense',
  });

  const timeline = await ctx.audit.timelineForRun(result.runId);
  const types = timeline.map((e) => e.eventType);
  for (const expected of [
    'run.started',
    'task.assigned',
    'task.completed',
    'ai.action.started',
    'ai.action.completed',
    'notification.sent',
    'run.completed',
  ]) {
    assert.ok(types.includes(expected), `missing audit event: ${expected}`);
  }

  // Timeline is chronologically ordered.
  const sorted = [...timeline].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  );
  assert.deepEqual(
    timeline.map((e) => e.id),
    sorted.map((e) => e.id),
  );
});

test('E2E: published demo version passes an integrity check', async () => {
  const ctx = setup();
  const seed = await seedDemoWorkspace(ctx);
  const { ProcessService } = await import(
    '../modules/process-definitions/process-service.ts'
  );
  const processes = new ProcessService(ctx);
  assert.equal(await processes.verifyIntegrity(seed.publishedVersionId), true);
});
