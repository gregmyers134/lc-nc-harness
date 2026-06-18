import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyGraph, graphSchema } from './graph.ts';

test('emptyGraph parses as a structurally valid graph', () => {
  const parsed = graphSchema.parse(emptyGraph());
  assert.equal(parsed.schemaVersion, 1);
  assert.deepEqual(parsed.nodes, []);
});

test('node config defaults to an empty object', () => {
  const graph = graphSchema.parse({
    schemaVersion: 1,
    nodes: [{ id: 'n1', type: 'start', name: 'Start' }],
    edges: [],
  });
  assert.deepEqual(graph.nodes[0]?.config, {});
});

test('graphSchema rejects unknown node types', () => {
  const result = graphSchema.safeParse({
    schemaVersion: 1,
    nodes: [{ id: 'n1', type: 'magic', name: 'X' }],
    edges: [],
  });
  assert.equal(result.success, false);
});

test('graphSchema rejects an unsupported schema version', () => {
  const result = graphSchema.safeParse({
    schemaVersion: 99,
    nodes: [],
    edges: [],
  });
  assert.equal(result.success, false);
});

test('edge condition uses the safe declarative expression format', () => {
  const graph = graphSchema.parse({
    schemaVersion: 1,
    nodes: [
      { id: 'c', type: 'condition', name: 'Check' },
      { id: 'e', type: 'end', name: 'End' },
    ],
    edges: [
      {
        id: 'e1',
        source: 'c',
        target: 'e',
        condition: { field: 'request.amount', operator: 'greater_than', value: 10000 },
      },
    ],
  });
  assert.equal(graph.edges[0]?.condition?.operator, 'greater_than');
});
