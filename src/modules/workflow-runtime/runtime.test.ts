import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixedClock } from '../../core/clock.ts';
import { createAppContext, type AppContext } from '../../app/context.ts';
import { newId } from '../../core/ids.ts';
import { GRAPH_SCHEMA_VERSION, type ProcessGraph } from '../../domain/graph.ts';
import { WorkflowRuntime } from './runtime.ts';
import { buildDemoGraph } from '../../testing-fixtures/demo-graph.ts';
import type { WorkItem } from '../../domain/model.ts';

const WS = 'ws_rt';
const ACTOR = { userId: 'user_1' };

/**
 * A runtime-native graph (no AI node) so the engine can be exercised end-to-end
 * "without AI execution yet" (Goal 7):
 *   start -> intake(form) -> approval -> decision -> notify -> end(approved)
 *                                                  \-> end(rejected)
 */
function runtimeGraph(): ProcessGraph {
  return {
    schemaVersion: GRAPH_SCHEMA_VERSION,
    nodes: [
      { id: 'start', type: 'start', name: 'Start', config: {} },
      { id: 'intake', type: 'form_task', name: 'Intake', config: { formDefinitionId: 'form_1', outputKey: 'intake' } },
      { id: 'approval', type: 'approval_task', name: 'Approval', config: { outputKey: 'approval' } },
      { id: 'decision', type: 'condition', name: 'Approved?', config: {} },
      { id: 'notify', type: 'notification', name: 'Notify', config: { channel: 'email', message: 'Approved' } },
      { id: 'end_ok', type: 'end', name: 'End OK', config: {} },
      { id: 'end_no', type: 'end', name: 'End No', config: {} },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'intake' },
      { id: 'e2', source: 'intake', target: 'approval' },
      { id: 'e3', source: 'approval', target: 'decision' },
      { id: 'e4', source: 'decision', target: 'notify', condition: { field: 'approval.decision', operator: 'equals', value: 'approve' } },
      { id: 'e5', source: 'decision', target: 'end_no', isDefault: true },
      { id: 'e6', source: 'notify', target: 'end_ok' },
    ],
  };
}

async function publishGraph(ctx: AppContext, graph: ProcessGraph): Promise<string> {
  const now = '2026-06-17T00:00:00.000Z';
  const definitionId = newId('proc');
  const versionId = newId('pv');
  await ctx.store.processDefinitions.insert({
    id: definitionId,
    workspaceId: WS,
    name: 'RT',
    description: '',
    status: 'published',
    currentDraftVersionId: null,
    latestPublishedVersionId: versionId,
    createdAt: now,
    updatedAt: now,
  });
  await ctx.store.processVersions.insert({
    id: versionId,
    workspaceId: WS,
    processDefinitionId: definitionId,
    versionNumber: 1,
    status: 'published',
    graph,
    variablesSchema: {},
    validationResult: { valid: true, issues: [] },
    immutableHash: 'test-hash',
    publishedAt: now,
    publishedBy: ACTOR.userId,
    createdAt: now,
    updatedAt: now,
  });
  return definitionId;
}

function setup() {
  const ctx = createAppContext({ clock: fixedClock('2026-06-17T00:00:00.000Z', 1) });
  return { ctx, runtime: new WorkflowRuntime(ctx) };
}

async function openWorkItem(ctx: AppContext, runId: string): Promise<WorkItem> {
  const items = await ctx.store.workItems.list(
    (w) => w.workflowRunId === runId && w.status === 'open',
  );
  assert.equal(items.length, 1, 'expected exactly one open work item');
  return items[0]!;
}

test('run pauses at the form task awaiting human input', async () => {
  const { ctx, runtime } = setup();
  const def = await publishGraph(ctx, runtimeGraph());
  const started = await runtime.startRun({ processDefinitionId: def, startedBy: ACTOR.userId });
  assert.equal(started.ok, true);
  if (!started.ok) return;
  assert.equal(started.value.status, 'waiting');
  assert.deepEqual(started.value.currentNodeIds, ['intake']);
  const wi = await openWorkItem(ctx, started.value.id);
  assert.equal(wi.nodeType, 'form_task');
});

test('happy path: approve routes through notification to completed', async () => {
  const { ctx, runtime } = setup();
  const def = await publishGraph(ctx, runtimeGraph());
  const started = await runtime.startRun({ processDefinitionId: def, startedBy: ACTOR.userId });
  if (!started.ok) return;
  const runId = started.value.id;

  // Complete the intake form -> pauses at approval.
  const form = await openWorkItem(ctx, runId);
  await runtime.completeWorkItem({ workItemId: form.id, actor: ACTOR, result: { amount: 500 } });
  const afterForm = await ctx.store.workflowRuns.require(runId);
  assert.equal(afterForm.status, 'waiting');
  assert.deepEqual(afterForm.currentNodeIds, ['approval']);

  // Approve -> condition picks notify -> end_ok -> completed.
  const approval = await openWorkItem(ctx, runId);
  const done = await runtime.completeWorkItem({
    workItemId: approval.id,
    actor: ACTOR,
    result: { comment: 'ok' },
    decision: 'approve',
  });
  assert.equal(done.ok, true);
  if (!done.ok) return;
  assert.equal(done.value.status, 'completed');
  assert.deepEqual(done.value.variables.intake, { amount: 500 });
  assert.equal((done.value.variables.approval as { decision: string }).decision, 'approve');

  // notification step ran
  const steps = await ctx.store.stepRuns.list((s) => s.workflowRunId === runId);
  assert.ok(steps.some((s) => s.nodeType === 'notification' && s.status === 'completed'));
  // end reached is the approved branch
  assert.ok(steps.some((s) => s.nodeId === 'end_ok' && s.status === 'completed'));
  assert.ok(!steps.some((s) => s.nodeId === 'end_no'));
});

test('reject path: condition default routes to the not-approved end', async () => {
  const { ctx, runtime } = setup();
  const def = await publishGraph(ctx, runtimeGraph());
  const started = await runtime.startRun({ processDefinitionId: def, startedBy: ACTOR.userId });
  if (!started.ok) return;
  const runId = started.value.id;
  const form = await openWorkItem(ctx, runId);
  await runtime.completeWorkItem({ workItemId: form.id, actor: ACTOR, result: {} });
  const approval = await openWorkItem(ctx, runId);
  const done = await runtime.completeWorkItem({
    workItemId: approval.id,
    actor: ACTOR,
    result: {},
    decision: 'reject',
  });
  if (!done.ok) return;
  assert.equal(done.value.status, 'completed');
  const steps = await ctx.store.stepRuns.list((s) => s.workflowRunId === runId);
  assert.ok(steps.some((s) => s.nodeId === 'end_no' && s.status === 'completed'));
  assert.ok(!steps.some((s) => s.nodeId === 'notify'));
});

test('failure: starting a definition with no published version is rejected', async () => {
  const { ctx, runtime } = setup();
  const now = '2026-06-17T00:00:00.000Z';
  const def = newId('proc');
  await ctx.store.processDefinitions.insert({
    id: def, workspaceId: WS, name: 'X', description: '', status: 'draft',
    currentDraftVersionId: null, latestPublishedVersionId: null, createdAt: now, updatedAt: now,
  });
  const result = await runtime.startRun({ processDefinitionId: def, startedBy: ACTOR.userId });
  assert.equal(result.ok, false);
  assert.ok(!result.ok && result.error === 'no_published_version');
});

test('failure: an AI action node with no executor fails the run', async () => {
  const { ctx, runtime } = setup();
  const def = await publishGraph(
    ctx,
    buildDemoGraph({ formDefinitionId: 'form_1', agentDefinitionId: 'agent_1' }),
  );
  const started = await runtime.startRun({ processDefinitionId: def, startedBy: ACTOR.userId });
  if (!started.ok) return;
  const runId = started.value.id;
  const form = await openWorkItem(ctx, runId);
  const after = await runtime.completeWorkItem({ workItemId: form.id, actor: ACTOR, result: {} });
  assert.equal(after.ok, true);
  if (!after.ok) return;
  assert.equal(after.value.status, 'failed');
  assert.ok(after.value.error?.includes('no_executor_for'));
});

test('failure: completing a work item on a non-waiting run is rejected', async () => {
  const { ctx, runtime } = setup();
  const def = await publishGraph(ctx, runtimeGraph());
  const started = await runtime.startRun({ processDefinitionId: def, startedBy: ACTOR.userId });
  if (!started.ok) return;
  const runId = started.value.id;
  const form = await openWorkItem(ctx, runId);
  await runtime.completeWorkItem({ workItemId: form.id, actor: ACTOR, result: {} });
  // Try to complete the same form item again — it is already completed.
  const again = await runtime.completeWorkItem({ workItemId: form.id, actor: ACTOR, result: {} });
  assert.equal(again.ok, false);
  assert.ok(!again.ok && again.error.startsWith('work_item_not_open'));
});

test('audit timeline records start, node transitions, and completion', async () => {
  const { ctx, runtime } = setup();
  const def = await publishGraph(ctx, runtimeGraph());
  const started = await runtime.startRun({ processDefinitionId: def, startedBy: ACTOR.userId });
  if (!started.ok) return;
  const runId = started.value.id;
  const form = await openWorkItem(ctx, runId);
  await runtime.completeWorkItem({ workItemId: form.id, actor: ACTOR, result: {} });
  const approval = await openWorkItem(ctx, runId);
  await runtime.completeWorkItem({ workItemId: approval.id, actor: ACTOR, result: {}, decision: 'approve' });

  const timeline = await ctx.audit.timelineForRun(runId);
  const types = timeline.map((e) => e.eventType);
  assert.ok(types.includes('run.started'));
  assert.ok(types.includes('node.entered'));
  assert.ok(types.includes('task.assigned'));
  assert.ok(types.includes('task.completed'));
  assert.ok(types.includes('run.completed'));
});
