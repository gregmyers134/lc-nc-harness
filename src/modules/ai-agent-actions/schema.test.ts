import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildZodSchema } from './schema.ts';

test('builds an object schema with required and optional fields', () => {
  const schema = buildZodSchema({
    type: 'object',
    additionalProperties: false,
    properties: {
      recommendation: { type: 'string', enum: ['approve', 'reject'] },
      confidence: { type: 'number' },
      note: { type: 'string' },
    },
    required: ['recommendation', 'confidence'],
  });
  assert.equal(schema.safeParse({ recommendation: 'approve', confidence: 0.9 }).success, true);
  assert.equal(schema.safeParse({ recommendation: 'maybe', confidence: 0.9 }).success, false);
  assert.equal(schema.safeParse({ confidence: 0.9 }).success, false);
});

test('strict object rejects extra keys (additionalProperties false)', () => {
  const schema = buildZodSchema({
    type: 'object',
    additionalProperties: false,
    properties: { a: { type: 'string' } },
    required: ['a'],
  });
  assert.equal(schema.safeParse({ a: 'x', injected: 'evil' }).success, false);
});
