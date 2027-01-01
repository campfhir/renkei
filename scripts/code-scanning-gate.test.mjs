import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addedAlerts,
  blocks,
  describe,
  dismissals,
  DISMISSAL_COMMENT,
  isSuppressed,
  suppressedIn,
} from './code-scanning-gate.mjs';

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

const critical = {
  id: 'js/command-line-injection',
  severity: 'error',
  security_severity_level: 'critical',
};
const spawnAt = { path: 'apps/worker-sandbox/src/workspaces.ts', start_line: 632 };
/** A scan's results with one finding, suppressed in the source or not. */
const scan = (suppressions) => ({
  runs: [
    {
      results: [
        {
          ruleId: critical.id,
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: spawnAt.path },
                region: { startLine: spawnAt.start_line },
              },
            },
          ],
          ...(suppressions ? { suppressions } : {}),
        },
      ],
    },
  ],
});

test('a finding marked in the source is read from the scan as suppressed', () => {
  const suppressed = suppressedIn(scan([{ kind: 'inSource' }]));
  assert.equal(isSuppressed(alert(141, critical, spawnAt), suppressed), true);
});

test('a marked finding in a route folder named in brackets is found, though the scan writes its path as a URI', () => {
  const path = 'apps/web/app/api/auth/sign-in/[provider]/callback/route.ts';
  const sarif = scan([{ kind: 'inSource' }]);
  sarif.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri =
    'apps/web/app/api/auth/sign-in/%5Bprovider%5D/callback/route.ts';
  const suppressed = suppressedIn(sarif);
  assert.equal(isSuppressed(alert(151, critical, { ...spawnAt, path }), suppressed), true);
});

test('a finding with no marker, or one suppressed some other way, is not', () => {
  assert.equal(suppressedIn(scan()).size, 0);
  assert.equal(suppressedIn(scan([{ kind: 'external' }])).size, 0);
  assert.equal(suppressedIn({}).size, 0);
});

test('the marker covers its own rule on its own line, and nothing else', () => {
  const suppressed = suppressedIn(scan([{ kind: 'inSource' }]));
  assert.equal(
    isSuppressed(alert(1, critical, { ...spawnAt, start_line: 700 }), suppressed),
    false
  );
  assert.equal(
    isSuppressed(alert(2, critical, { ...spawnAt, path: 'other.ts' }), suppressed),
    false
  );
  assert.equal(isSuppressed(alert(3, high, spawnAt), suppressed), false);
  assert.equal(isSuppressed(alert(4, critical), suppressed), false);
});

test('a change that adds a finding it marks as accepted is not blocked by it', () => {
  const suppressed = suppressedIn(scan([{ kind: 'inSource' }]));
  const onChange = [
    alert(141, critical, spawnAt),
    alert(142, high, { path: 'a.ts', start_line: 3 }),
  ];
  assert.deepEqual(
    addedAlerts(onChange, [], suppressed).map((a) => a.number),
    [142]
  );
});

test('on main, an open alert suppressed in the source is dismissed', () => {
  const suppressed = suppressedIn(scan([{ kind: 'inSource' }]));
  const plan = dismissals([alert(141, critical, spawnAt), alert(7, high)], [], suppressed);
  assert.deepEqual(
    plan.dismiss.map((a) => a.number),
    [141]
  );
  assert.deepEqual(plan.reopen, []);
});

test('an alert dismissed here is opened again once its comment is gone from the source', () => {
  const ours = { ...alert(141, critical, spawnAt), dismissed_comment: DISMISSAL_COMMENT };
  assert.deepEqual(
    dismissals([], [ours], new Set()).reopen.map((a) => a.number),
    [141]
  );
  const suppressed = suppressedIn(scan([{ kind: 'inSource' }]));
  assert.deepEqual(dismissals([], [ours], suppressed).reopen, []);
});

test('an alert a person dismissed is never opened again', () => {
  const theirs = { ...alert(85, high, spawnAt), dismissed_comment: 'Not reachable.' };
  const unsaid = { ...alert(86, high, spawnAt), dismissed_comment: null };
  assert.deepEqual(dismissals([], [theirs, unsaid], new Set()).reopen, []);
});
