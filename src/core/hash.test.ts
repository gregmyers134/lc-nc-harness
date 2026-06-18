import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stableHash } from './hash.ts';

test('stableHash is independent of object key order', () => {
  const a = stableHash({ a: 1, b: { c: 2, d: 3 } });
  const b = stableHash({ b: { d: 3, c: 2 }, a: 1 });
  assert.equal(a, b);
});

test('stableHash changes when content changes', () => {
  const base = stableHash({ amount: 100 });
  assert.notEqual(base, stableHash({ amount: 101 }));
});

test('stableHash distinguishes arrays by order', () => {
  assert.notEqual(stableHash([1, 2, 3]), stableHash([3, 2, 1]));
});
