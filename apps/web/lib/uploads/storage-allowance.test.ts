/**
 * The storage allowance: what fits, what a refusal says, and what the
 * Artifacts page shows.
 */

import { fits, nearlyFull, overAllowance, roomLeft, usageWords } from './storage-allowance';

const GB = 1024 ** 3;
const use = (usedGb: number, reservedGb = 0, quotaGb = 100) => ({
  usedBytes: usedGb * GB,
  reservedBytes: reservedGb * GB,
  quotaBytes: quotaGb * GB,
});

it('room is the allowance less what is owned and what uploads on their way hold', () => {
  expect(roomLeft(use(60, 10))).toBe(30 * GB);
  expect(roomLeft(use(120))).toBe(0);
});

it('a file fits when it is no larger than the room; deleting files makes room', () => {
  expect(fits(use(60, 10), 30 * GB)).toBe(true);
  expect(fits(use(60, 10), 30 * GB + 1)).toBe(false);
  expect(fits(use(20, 10), 30 * GB + 1)).toBe(true);
});

it('an allowance of 0 is no limit', () => {
  expect(roomLeft(use(500, 0, 0))).toBeNull();
  expect(fits(use(500, 0, 0), 4000 * GB)).toBe(true);
  expect(nearlyFull(use(500, 0, 0))).toBe(false);
});

it('a refusal says the size, the room and how to make more', () => {
  expect(overAllowance(use(60, 10), 50 * GB)).toBe(
    'The file is 50 GB and you have 30 GB left of 100 GB. Deleting files under Artifacts makes room.'
  );
  expect(overAllowance(use(100), GB, 'they have')).toContain('they have no room left of 100 GB');
});

it('the page shows used of allowed, the size alone with no limit, and when it is nearly full', () => {
  expect(usageWords(use(12.5))).toBe('12.5 GB of 100 GB');
  expect(usageWords(use(12.5, 0, 0))).toBe('12.5 GB');
  expect(nearlyFull(use(85, 5))).toBe(true);
  expect(nearlyFull(use(85))).toBe(false);
});
