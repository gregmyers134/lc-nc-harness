import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluateCondition, readPath } from './conditions.ts';

const vars = {
  approval: { decision: 'approve' },
  request: { amount: 15000, tags: ['urgent', 'finance'], note: '' },
};

test('equals on a nested dot-path', () => {
  assert.equal(
    evaluateCondition({ field: 'approval.decision', operator: 'equals', value: 'approve' }, vars),
    true,
  );
  assert.equal(
    evaluateCondition({ field: 'approval.decision', operator: 'equals', value: 'reject' }, vars),
    false,
  );
});

test('numeric comparison operators', () => {
  assert.equal(
    evaluateCondition({ field: 'request.amount', operator: 'greater_than', value: 10000 }, vars),
    true,
  );
  assert.equal(
    evaluateCondition({ field: 'request.amount', operator: 'less_than_or_equal', value: 15000 }, vars),
    true,
  );
});

test('contains works on arrays and strings', () => {
  assert.equal(
    evaluateCondition({ field: 'request.tags', operator: 'contains', value: 'urgent' }, vars),
    true,
  );
});

test('is_empty / is_not_empty', () => {
  assert.equal(evaluateCondition({ field: 'request.note', operator: 'is_empty' }, vars), true);
  assert.equal(evaluateCondition({ field: 'request.amount', operator: 'is_not_empty' }, vars), true);
});

test('readPath does not traverse the prototype chain', () => {
  assert.equal(readPath({}, 'constructor.name'), undefined);
  assert.equal(readPath({}, '__proto__.polluted'), undefined);
});
