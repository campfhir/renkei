/** A category's colour, between the name a person says and Graph's preset. */

import { CATEGORY_COLORS, categoryColorName, categoryPreset } from './mail-categories';

describe('category colours', () => {
  it('turns a colour name into its preset, however it is spaced or cased', () => {
    expect(categoryPreset('red')).toBe('preset0');
    expect(categoryPreset('Dark Blue')).toBe('preset22');
    expect(categoryPreset('darkCranberry')).toBe('preset24');
    expect(categoryPreset('dark-grey')).toBe('preset13');
    expect(categoryPreset('none')).toBe('none');
  });

  it('accepts a preset as Graph spells it and refuses one that does not exist', () => {
    expect(categoryPreset('preset7')).toBe('preset7');
    expect(categoryPreset('Preset07')).toBe('preset7');
    expect(categoryPreset('preset25')).toBeNull();
    expect(categoryPreset('turquoise')).toBeNull();
    expect(categoryPreset('')).toBeNull();
  });

  it('names a preset, and shows a value it does not know as given', () => {
    expect(categoryColorName('preset0')).toBe('red');
    expect(categoryColorName('preset22')).toBe('dark blue');
    expect(categoryColorName('None')).toBe('none');
    expect(categoryColorName('')).toBe('none');
    expect(categoryColorName('preset99')).toBe('preset99');
  });

  it('round-trips every colour it offers', () => {
    expect(CATEGORY_COLORS).toHaveLength(26);
    for (const color of CATEGORY_COLORS) {
      expect(categoryColorName(categoryPreset(color) ?? '')).toBe(color);
    }
  });
});
