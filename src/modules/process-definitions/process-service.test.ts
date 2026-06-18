import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixedClock } from '../../core/clock.ts';
import { createAppContext, type AppContext } from '../../app/context.ts';
import { ProcessService } from './process-service.ts';
import { buildDemoGraph } from '../../testing-fixtures/demo-graph.ts';
import type { AgentDefinition, FormDefinition } from '../../domain/model.ts';

const ACTOR = { userId: 'user_admin' };
const WS = 'ws_test';

async function seedRefs(ctx: AppContext) {
  const form: FormDefinition = {
    id: 'form_1',
    workspaceId: WS,
    name: 'Intake',
    version: 1,
    fields: [],
    createdAt: '2026-06-17T00:00:00.000Z',
  };
  const agent: AgentDefinition = {
    id: 'agent_1',
    workspaceId: WS,
    name: 'Reviewer',
    description: '',
    provider: 'mock',
    model: 'mock-1',
    systemPromptTemplate: '',
    userPromptTemplate: '',
    inputSchema: {},
    outputSchema: {},
    allowedTools: [],
    maxTokens: 1000,
    maxCostUsd: 1,
    timeoutSeconds: 30,
    humanReviewPolicy: 'recommend_only',
    retryPolicy: { maxAttempts: 1 },
    createdAt: '2026-06-17T00:00:00.000Z',
  };
  await ctx.store.forms.insert(form);
  await ctx.store.agentDefinitions.insert(agent);
}

function setup() {
  const ctx = createAppContext({ clock: fixedClock('2026-06-17T00:00:00.000Z') });
  return { ctx, service: new ProcessService(ctx) };
}

async function setupWithDemoDraft() {
  const { ctx, service } = setup();
  await seedRefs(ctx);
  const { definition, draft } = await service.createDefinition({
    workspaceId: WS,
    name: 'Demo',
    actor: ACTOR,
  });
  await service.updateDraftGraph(
    draft.id,
    buildDemoGraph({ formDefinitionId: 'form_1', agentDefinitionId: 'agent_1' }),
    ACTOR,
  );
  return { ctx, service, definition, draft };
}

test('createDefinition creates a definition with an empty draft', async () => {
  const { service } = setup();
  const { definition, draft } = await service.createDefinition({
    workspaceId: WS,
    name: 'Demo',
    actor: ACTOR,
  });
  assert.equal(definition.status, 'draft');
  assert.equal(definition.currentDraftVersionId, draft.id);
  assert.equal(draft.versionNumber, 1);
  assert.equal(draft.graph.nodes.length, 0);
});

test('validateDraft on the demo graph transitions draft -> validated', async () => {
  const { ctx, service, draft } = await setupWithDemoDraft();
  const result = await service.validateDraft(draft.id, ACTOR);
  assert.equal(result.ok, true);
  assert.equal(result.ok && result.value.valid, true);
  const version = await ctx.store.processVersions.require(draft.id);
  assert.equal(version.status, 'validated');
});

test('publishing freezes the version and stamps an immutable hash', async () => {
  const { ctx, service, draft, definition } = await setupWithDemoDraft();
  const published = await service.publish(draft.id, ACTOR);
  assert.equal(published.ok, true);
  if (!published.ok) return;
  assert.equal(published.value.status, 'published');
  assert.ok(published.value.immutableHash);
  assert.equal(published.value.publishedBy, ACTOR.userId);

  const def = await ctx.store.processDefinitions.require(definition.id);
  assert.equal(def.latestPublishedVersionId, draft.id);
  assert.equal(def.status, 'published');
});

test('a published version cannot be edited (immutability)', async () => {
  const { service, draft } = await setupWithDemoDraft();
  await service.publish(draft.id, ACTOR);
  const attempt = await service.updateDraftGraph(
    draft.id,
    buildDemoGraph({ formDefinitionId: 'form_1', agentDefinitionId: 'agent_1' }),
    ACTOR,
  );
  assert.equal(attempt.ok, false);
  assert.ok(!attempt.ok && attempt.error.startsWith('version_not_editable'));
});

test('publishing twice is rejected', async () => {
  const { service, draft } = await setupWithDemoDraft();
  await service.publish(draft.id, ACTOR);
  const second = await service.publish(draft.id, ACTOR);
  assert.equal(second.ok, false);
  assert.ok(!second.ok && second.error === 'already_published');
});

test('publishing an invalid draft fails with validation errors', async () => {
  const { ctx, service } = setup();
  await seedRefs(ctx);
  const { draft } = await service.createDefinition({
    workspaceId: WS,
    name: 'Empty',
    actor: ACTOR,
  });
  const result = await service.publish(draft.id, ACTOR);
  assert.equal(result.ok, false);
  assert.ok(!result.ok && result.error.startsWith('validation_failed'));
});

test('createDraftFromPublished clones the graph into a new draft version', async () => {
  const { service, draft, definition } = await setupWithDemoDraft();
  await service.publish(draft.id, ACTOR);
  const next = await service.createDraftFromPublished(definition.id, ACTOR);
  assert.equal(next.ok, true);
  if (!next.ok) return;
  assert.equal(next.value.status, 'draft');
  assert.equal(next.value.versionNumber, 2);
  assert.equal(next.value.graph.nodes.length, draft.graph.nodes.length || 8);
  // editable again
  assert.notEqual(next.value.id, draft.id);
});

test('verifyIntegrity detects tampering of a published graph', async () => {
  const { ctx, service, draft } = await setupWithDemoDraft();
  await service.publish(draft.id, ACTOR);
  assert.equal(await service.verifyIntegrity(draft.id), true);

  // Simulate out-of-band tampering by mutating the stored row directly.
  const tampered = await ctx.store.processVersions.require(draft.id);
  tampered.graph.nodes.push({ id: 'evil', type: 'end', name: 'Evil', config: {} });
  await ctx.store.processVersions.replace(tampered);
  assert.equal(await service.verifyIntegrity(draft.id), false);
});

test('lifecycle emits the full audit trail', async () => {
  const { ctx, service, draft } = await setupWithDemoDraft();
  await service.validateDraft(draft.id, ACTOR);
  await service.publish(draft.id, ACTOR);
  const events = await ctx.store.auditEvents.list((e) => e.workspaceId === WS);
  const types = events.map((e) => e.eventType);
  assert.ok(types.includes('process.created'));
  assert.ok(types.includes('draft.edited'));
  assert.ok(types.includes('process.validated'));
  assert.ok(types.includes('version.published'));
});
