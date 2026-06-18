import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixedClock } from '../core/clock.ts';
import { createAppContext } from './context.ts';

test('createAppContext wires an isolated store, clock, and audit recorder', async () => {
  const clock = fixedClock('2026-06-17T00:00:00.000Z');
  const ctx = createAppContext({ clock });

  assert.equal(ctx.clock.now().toISOString(), '2026-06-17T00:00:00.000Z');
  assert.deepEqual(await ctx.store.workspaces.list(), []);

  const event = await ctx.audit.record({
    workspaceId: 'ws_1',
    actorType: 'system',
    actorId: null,
    eventType: 'workspace.created',
    entityType: 'Workspace',
    entityId: 'ws_1',
  });

  assert.equal(event.eventType, 'workspace.created');
  assert.equal(event.createdAt, '2026-06-17T00:00:00.000Z');
  assert.equal((await ctx.store.auditEvents.list()).length, 1);
});

test('each createAppContext call is fully isolated', async () => {
  const a = createAppContext();
  const b = createAppContext();
  await a.store.workspaces.insert({
    id: 'ws_a',
    name: 'A',
    createdAt: '2026-06-17T00:00:00.000Z',
  });
  assert.equal((await a.store.workspaces.list()).length, 1);
  assert.equal((await b.store.workspaces.list()).length, 0);
});
