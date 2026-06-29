import { test } from 'node:test';
import assert from 'node:assert/strict';
import { swapKey } from '../src/idempotency.ts';

test('swapKey: stable and deterministic for identical inputs', () => {
  assert.equal(swapKey('2026-06-29', 'rule-1'), 'swap:2026-06-29:rule-1');
  assert.equal(swapKey('2026-06-29', 'rule-1'), swapKey('2026-06-29', 'rule-1'));
});

test('swapKey: escaping prevents delimiter collisions', () => {
  // ('a:b','c') and ('a','b:c') must not collapse to the same key.
  assert.notEqual(swapKey('a:b', 'c'), swapKey('a', 'b:c'));
});
