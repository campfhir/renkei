/** How a file is cut into parts: the sizes, the count, and what is left to send. */

import {
  MAX_PARTS,
  MAX_PLANNED_BYTES,
  missingParts,
  partBytesFor,
  partCountFor,
  partLength,
} from './plan';

const MIB = 1_048_576;
const GIB = 1024 * MIB;

describe('the part size', () => {
  it('is 8 MiB for anything up to 50,000 of them, and grows only when it must', () => {
    expect(partBytesFor(1)).toBe(8 * MIB);
    expect(partBytesFor(8 * MIB * MAX_PARTS)).toBe(8 * MIB);
    expect(partBytesFor(8 * MIB * MAX_PARTS + 1)).toBe(16 * MIB);
    expect(partBytesFor(4096 * GIB)).toBe(100 * MIB);
  });

  it('is none for an empty file or one no part size can carry', () => {
    expect(partBytesFor(0)).toBeNull();
    expect(partBytesFor(-5)).toBeNull();
    expect(partBytesFor(1.5)).toBeNull();
    expect(partBytesFor(MAX_PLANNED_BYTES)).toBe(100 * MIB);
    expect(partBytesFor(MAX_PLANNED_BYTES + 1)).toBeNull();
  });

  it('can be lowered to whole mebibytes, as long as the file still fits', () => {
    expect(partBytesFor(3 * MIB, MIB)).toBe(MIB);
    expect(partBytesFor(3 * MIB, 1000)).toBe(8 * MIB);
    expect(partBytesFor(3 * MIB, MIB + 1)).toBe(8 * MIB);
    expect(partBytesFor(MIB * MAX_PARTS + 1, MIB)).toBe(8 * MIB);
  });
});

describe('the parts of a file', () => {
  const plan = { sizeBytes: 20 * MIB + 7, partBytes: 8 * MIB, partCount: 3 };

  it('are as many as it takes, one for a file smaller than a part', () => {
    expect(partCountFor(plan.sizeBytes, plan.partBytes)).toBe(3);
    expect(partCountFor(16 * MIB, 8 * MIB)).toBe(2);
    expect(partCountFor(5, 8 * MIB)).toBe(1);
  });

  it('are the part size each, the last one what is left', () => {
    expect(partLength(plan, 0)).toBe(8 * MIB);
    expect(partLength(plan, 1)).toBe(8 * MIB);
    expect(partLength(plan, 2)).toBe(4 * MIB + 7);
    expect(partLength({ sizeBytes: 16 * MIB, partBytes: 8 * MIB, partCount: 2 }, 1)).toBe(8 * MIB);
    expect(partLength({ sizeBytes: 5, partBytes: 8 * MIB, partCount: 1 }, 0)).toBe(5);
  });

  it('have no part before the first or after the last', () => {
    expect(partLength(plan, -1)).toBeNull();
    expect(partLength(plan, 3)).toBeNull();
    expect(partLength(plan, 0.5)).toBeNull();
  });

  it('still to send are the ones not in, in order', () => {
    expect(missingParts(plan, [])).toEqual([0, 1, 2]);
    expect(missingParts(plan, [2, 0])).toEqual([1]);
    expect(missingParts(plan, [0, 1, 2])).toEqual([]);
  });
});
