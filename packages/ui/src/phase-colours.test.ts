import { PHASE_COLOURS, phaseBgClass } from './phase-colours';

describe('the colours of a plan’s phases', () => {
  it('are twenty, each its own in both themes, and go round after the last', () => {
    expect(PHASE_COLOURS).toHaveLength(20);
    expect(new Set(PHASE_COLOURS.map((colour) => colour.bg)).size).toBe(20);
    expect(new Set(PHASE_COLOURS.map((colour) => colour.name)).size).toBe(20);
    expect(PHASE_COLOURS.every((colour) => /^bg-\S+ dark:bg-\S+$/.test(colour.bg))).toBe(true);
    expect(phaseBgClass(20)).toBe(phaseBgClass(0));
  });

  it('leave red to what is blocked or late', () => {
    expect(PHASE_COLOURS.map((colour) => colour.name)).not.toContain('Red');
  });
});
