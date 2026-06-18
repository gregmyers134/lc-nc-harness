import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderTemplate } from './prompt.ts';

test('renders nested placeholders', () => {
  const out = renderTemplate('Hi {{user.name}}', { user: { name: 'Sam' } });
  assert.equal(out, 'Hi Sam');
});

test('serializes object values as JSON data', () => {
  const out = renderTemplate('<request>{{request}}</request>', {
    request: { amount: 500 },
  });
  assert.equal(out, '<request>{"amount":500}</request>');
});

test('unknown placeholders render empty, never the raw template', () => {
  assert.equal(renderTemplate('A{{missing}}B', {}), 'AB');
});
