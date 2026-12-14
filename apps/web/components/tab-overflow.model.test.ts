import { allShown, sameSplit, splitTabs } from './tab-overflow.model';

const ids = ['overview', 'plan', 'charter', 'people', 'files'] as const;
type Id = (typeof ids)[number];
// Each tab 60 wide, 20 between them: all five take 380.
const measure = (room: number, current: Id = 'overview') => ({
  ids,
  widths: [60, 60, 60, 60, 60],
  gap: 20,
  room,
  moreWidth: 50,
  current,
});

describe('a row of tabs on a narrow screen', () => {
  it('shows every tab and no More menu when they all fit', () => {
    expect(splitTabs(measure(380))).toEqual(allShown(ids));
    expect(splitTabs(measure(1000)).more).toEqual([]);
  });

  it('keeps the tabs that fit beside More and puts the rest under it, in order', () => {
    // 340 leaves 340 - 50 - 20 = 270 for tabs: room for three (220), not four (300).
    expect(splitTabs(measure(340))).toEqual({
      shown: ['overview', 'plan', 'charter'],
      more: ['people', 'files'],
    });
  });

  it('keeps the open tab in the row, in its place in the order, when there is room for it', () => {
    // Files open takes the third place.
    expect(splitTabs(measure(340, 'files'))).toEqual({
      shown: ['overview', 'plan', 'files'],
      more: ['charter', 'people'],
    });
  });

  it('gives the open tab the place of the last one that fits when it is wider', () => {
    const wide = { ...measure(340, 'people'), widths: [60, 60, 60, 140, 60] };
    // Overview, Plan and Charter fit in 270; People at 140 needs two of them gone.
    expect(splitTabs(wide)).toEqual({
      shown: ['overview', 'people'],
      more: ['plan', 'charter', 'files'],
    });
  });

  it('still shows the open tab on a screen too narrow for any tab beside More', () => {
    expect(splitTabs(measure(90, 'charter'))).toEqual({
      shown: ['charter'],
      more: ['overview', 'plan', 'people', 'files'],
    });
  });

  it('tells a split that draws the same row from one that does not', () => {
    expect(sameSplit(splitTabs(measure(340)), splitTabs(measure(380)))).toBe(false);
    expect(sameSplit(splitTabs(measure(340)), splitTabs(measure(330)))).toBe(true);
  });
});
