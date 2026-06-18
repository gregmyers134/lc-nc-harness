import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateGraph } from './graph-validator.ts';
import { buildDemoGraph } from '../../testing-fixtures/demo-graph.ts';
import { emptyGraph } from '../../domain/graph.ts';

function demo() {
  return buildDemoGraph({
    formDefinitionId: 'form_1',
    agentDefinitionId: 'agent_1',
  });
}

function codes(graph: unknown, ctx?: Parameters<typeof validateGraph>[1]) {
  return validateGraph(graph, ctx).issues.map((i) => i.code);
}

test('the demo graph is valid', () => {
  const result = validateGraph(demo(), {
    formDefinitionIds: new Set(['form_1']),
    agentDefinitionIds: new Set(['agent_1']),
  });
  assert.equal(result.valid, true, JSON.stringify(result.issues));
});

test('an empty graph reports missing start and missing end', () => {
  const c = codes(emptyGraph());
  assert.ok(c.includes('invalid_start'));
  assert.ok(c.includes('missing_end'));
});

test('two start nodes are rejected', () => {
  const g = demo();
  g.nodes.push({ id: 'start2', type: 'start', name: 'Start 2', config: {} });
  g.edges.push({ id: 'e_x', source: 'start2', target: 'intake' });
  assert.ok(codes(g).includes('invalid_start'));
});

test('disconnected node is reported as unreachable', () => {
  const g = demo();
  g.nodes.push({ id: 'orphan', type: 'notification', name: 'Orphan', config: { message: 'hi' } });
  g.edges.push({ id: 'e_orphan', source: 'orphan', target: 'end_approved' });
  assert.ok(codes(g).includes('unreachable_node'));
});

test('edge referencing an unknown node is rejected', () => {
  const g = demo();
  g.edges.push({ id: 'e_bad', source: 'ghost', target: 'end_approved' });
  const c = codes(g);
  assert.ok(c.includes('invalid_edge_source'));
});

test('a non-end node with no outgoing edge is a dead end', () => {
  const g = demo();
  g.edges = g.edges.filter((e) => e.source !== 'notify');
  assert.ok(codes(g).includes('dead_end_node'));
});

test('an unconfigured AI action is rejected', () => {
  const g = demo();
  const ai = g.nodes.find((n) => n.id === 'ai_review')!;
  ai.config = { failurePolicy: 'fail_run' };
  assert.ok(codes(g).includes('ai_action_unconfigured'));
});

test('an AI action without a failure policy is rejected', () => {
  const g = demo();
  const ai = g.nodes.find((n) => n.id === 'ai_review')!;
  ai.config = { agentDefinitionId: 'agent_1' };
  assert.ok(codes(g).includes('ai_action_missing_failure_policy'));
});

test('a form task referencing an unknown form is rejected when context is given', () => {
  const c = codes(demo(), {
    formDefinitionIds: new Set(['other_form']),
    agentDefinitionIds: new Set(['agent_1']),
  });
  assert.ok(c.includes('form_task_unknown_form'));
});

test('a webhook action requires a permission policy', () => {
  const g = demo();
  g.nodes.push({
    id: 'hook',
    type: 'webhook_action',
    name: 'Call API',
    config: { url: 'https://example.test/hook' },
  });
  g.edges = g.edges.map((e) =>
    e.id === 'e_notify_end' ? { ...e, target: 'hook' } : e,
  );
  g.edges.push({ id: 'e_hook_end', source: 'hook', target: 'end_approved' });
  assert.ok(codes(g).includes('webhook_missing_permission_policy'));
});

test('a condition operator requiring a value is rejected without one', () => {
  const g = demo();
  const edge = g.edges.find((e) => e.id === 'e_decision_notify')!;
  // greater_than needs a value; strip it
  edge.condition = { field: 'approval.decision', operator: 'greater_than' };
  assert.ok(codes(g).includes('invalid_condition'));
});

test('an unsupported schema version is rejected', () => {
  const c = codes({ schemaVersion: 99, nodes: [], edges: [] });
  assert.ok(c.includes('unsupported_schema_version'));
});
