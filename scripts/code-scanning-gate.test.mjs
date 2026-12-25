import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addedAlerts, blocks, describe } from './code-scanning-gate.mjs';

const alert = (number, rule, location) => ({
  number,
  rule,
  most_recent_instance: location ? { location } : undefined,
});
const high = { id: 'js/resource-exhaustion', severity: 'warning', security_severity_level: 'high' };
const medium = { id: 'js/log-injection', severity: 'warning', security_severity_level: 'medium' };

test('a high or critical security finding blocks, and so does a rule that is an error', () => {
  assert.equal(blocks(alert(1, high)), true);
  assert.equal(blocks(alert(2, { ...high, security_severity_level: 'critical' })), true);
  assert.equal(blocks(alert(3, { id: 'js/syntax', severity: 'error' })), true);
});

test('a medium finding, a note and an alert with no rule do not block', () => {
  assert.equal(blocks(alert(1, medium)), false);
  assert.equal(blocks(alert(2, { id: 'js/unused', severity: 'note' })), false);
  assert.equal(blocks({ number: 3 }), false);
});

test('an alert the change adds blocks it', () => {
  const added = addedAlerts([alert(140, high), alert(7, high)], [alert(7, high)]);
  assert.deepEqual(
    added.map((a) => a.number),
    [140]
  );
});

test('an alert already open on the base is not the change’s', () => {
  assert.deepEqual(addedAlerts([alert(7, high)], [alert(7, high), alert(9, high)]), []);
});

test('a change that adds only what does not block passes', () => {
  assert.deepEqual(addedAlerts([alert(12, medium)], []), []);
});

test('what is added is listed in the order of its numbers', () => {
  const added = addedAlerts([alert(30, high), alert(4, high), alert(18, high)], []);
  assert.deepEqual(
    added.map((a) => a.number),
    [4, 18, 30]
  );
});

test('an alert reads as its number, its level, its rule and where it is', () => {
  const line = describe(
    alert(
      140,
      { ...high, description: 'Resource exhaustion' },
      { path: 'apps/web/e2e/sandbox-stub.mjs', start_line: 503 }
    )
  );
  assert.equal(line, '#140 [high] Resource exhaustion at apps/web/e2e/sandbox-stub.mjs:503');
  assert.equal(describe(alert(3, { id: 'js/syntax', severity: 'error' })), '#3 [error] js/syntax');
});
