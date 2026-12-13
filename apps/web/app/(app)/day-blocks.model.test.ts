import { dayInWords, layoutDay, linesThatFit, nowOnStrip, type DayEvent } from './day-blocks.model';

const ACTIVE = { from: 8 * 60, to: 20 * 60 };
const event = (start: string, minutes: number | null, title = start): DayEvent => ({
  start,
  minutes,
  title,
  allDay: false,
});
const wholeDay = (title: string): DayEvent => ({
  start: '00:00',
  minutes: null,
  title,
  allDay: true,
});

describe('the strip', () => {
  it('runs the person’s working hours, an hour line each', () => {
    const day = layoutDay([event('11:00', 30)], ACTIVE);
    expect([day.from, day.to]).toEqual([480, 1200]);
    expect(day.hours).toHaveLength(12);
    expect(day.hours[0]).toEqual({ label: '8 AM', top: 0 });
    expect(day.hours[4].label).toBe('12 PM');
  });

  it('stretches to whole hours around a meeting outside those hours', () => {
    const day = layoutDay([event('06:30', 30), event('20:15', 60)], ACTIVE);
    expect([day.from, day.to]).toEqual([360, 1320]);
  });

  it('falls back to 8 to 8 when the hours given do not make a day', () => {
    const day = layoutDay([], { from: 900, to: 600 });
    expect([day.from, day.to]).toEqual([480, 1200]);
  });
});

describe('a block', () => {
  it('sits at its start and is as tall as it is long', () => {
    const [block] = layoutDay([event('11:00', 90, 'Budget call')], ACTIVE).blocks;
    // 11:00 is 3 hours into a 12-hour strip; 90 minutes is an eighth of it.
    expect(block).toMatchObject({
      title: 'Budget call',
      when: '11:00 AM to 12:30 PM',
      top: 0.25,
      height: 0.125,
      column: 0,
      columns: 1,
    });
  });

  it('of unknown length is drawn as half an hour, and says only when it starts', () => {
    const [block] = layoutDay([event('09:00', null)], ACTIVE).blocks;
    expect(block.height).toBeCloseTo(30 / 720);
    expect(block.when).toBe('9:00 AM');
  });

  it('is left out when its time cannot be read', () => {
    expect(layoutDay([event('25:00', 30), event('soon', 30)], ACTIVE).blocks).toEqual([]);
  });
});

describe('meetings that overlap', () => {
  it('stand side by side', () => {
    const day = layoutDay([event('10:00', 60, 'A'), event('10:30', 60, 'B')], ACTIVE);
    expect(day.blocks.map((b) => [b.title, b.column, b.columns])).toEqual([
      ['A', 0, 2],
      ['B', 1, 2],
    ]);
  });

  it('share a column again once the first is over', () => {
    const day = layoutDay(
      [event('10:00', 60, 'A'), event('10:30', 30, 'B'), event('11:00', 30, 'C')],
      ACTIVE
    );
    // C starts as A ends: it takes A's column, in the same group of two.
    expect(day.blocks.map((b) => [b.title, b.column, b.columns])).toEqual([
      ['A', 0, 2],
      ['B', 1, 2],
      ['C', 0, 1],
    ]);
  });

  it('that only touch do not count as overlapping', () => {
    const day = layoutDay([event('10:00', 30, 'A'), event('10:30', 30, 'B')], ACTIVE);
    expect(day.blocks.map((b) => b.columns)).toEqual([1, 1]);
  });

  it('are drawn three across at most, the rest counted on the group', () => {
    const day = layoutDay(
      ['A', 'B', 'C', 'D', 'E'].map((title) => event('14:00', 60, title)),
      ACTIVE
    );
    expect(day.blocks.map((b) => [b.title, b.column, b.columns])).toEqual([
      ['A', 0, 3],
      ['B', 1, 3],
      ['C', 2, 3],
    ]);
    expect(day.more).toEqual([{ count: 2, top: 0.5 }]);
    // The list behind the popup still has all five.
    expect(day.all.map((entry) => entry.title)).toEqual(['A', 'B', 'C', 'D', 'E']);
  });

  it('a quick one is drawn tall enough to say what it is', () => {
    const [block] = layoutDay([event('09:00', 15, 'Stand-up')], ACTIVE).blocks;
    expect(block.height).toBeCloseTo(25 / 720);
    expect(block.when).toBe('9:00 AM to 9:15 AM');
  });

  it('two quick ones in a row get room each', () => {
    const day = layoutDay([event('09:00', 5, 'A'), event('09:05', 5, 'B')], ACTIVE);
    expect(day.blocks.map((b) => [b.title, b.column, b.columns])).toEqual([
      ['A', 0, 2],
      ['B', 1, 2],
    ]);
  });
});

describe('around the strip', () => {
  it('marks now while it is inside the strip', () => {
    const day = layoutDay([], ACTIVE);
    expect(nowOnStrip(day, 14 * 60)).toBe(0.5);
    expect(nowOnStrip(day, 7 * 60)).toBeNull();
    expect(nowOnStrip(day, 21 * 60)).toBeNull();
  });

  it('says the day in words for a reader that cannot see it', () => {
    expect(dayInWords(layoutDay([event('11:00', 30)], ACTIVE))).toBe(
      '1 meeting between 8:00 AM and 8:00 PM'
    );
    expect(dayInWords(layoutDay([event('11:00', 30), event('12:00', 30)], ACTIVE))).toBe(
      '2 meetings between 8:00 AM and 8:00 PM'
    );
  });
});

describe('a block’s words', () => {
  it('wrap onto as many lines as the block is tall, and never none', () => {
    expect(linesThatFit(20)).toBe(1);
    expect(linesThatFit(40)).toBe(2);
    expect(linesThatFit(90)).toBe(5);
    expect(linesThatFit(6)).toBe(1);
  });
});

describe('what takes the whole day', () => {
  it('is a row over the strip, not a block on it, and does not stretch the strip', () => {
    const day = layoutDay([wholeDay('Company holiday'), event('11:00', 30, 'Budget call')], ACTIVE);
    expect(day.wholeDays.map((d) => d.title)).toEqual(['Company holiday']);
    expect(day.blocks.map((block) => block.title)).toEqual(['Budget call']);
    expect([day.from, day.to]).toEqual([480, 1200]);
  });

  it('is shown three rows at most, the rest counted', () => {
    const day = layoutDay(['A', 'B', 'C', 'D', 'E'].map(wholeDay), ACTIVE);
    expect(day.wholeDays.map((d) => d.title)).toEqual(['A', 'B', 'C']);
    expect(day.moreWholeDays).toBe(2);
  });

  it('leads the list behind the popup, and the words for a reader that cannot see it', () => {
    const day = layoutDay([event('11:00', 30, 'Budget call'), wholeDay('Out of office')], ACTIVE);
    expect(day.all).toEqual([
      { title: 'Out of office', when: 'All day', canceled: false },
      { title: 'Budget call', when: '11:00 AM to 11:30 AM', canceled: false },
    ]);
    expect(dayInWords(day)).toBe('1 all day, 1 meeting between 8:00 AM and 8:00 PM');
  });
});

describe('canceled meetings', () => {
  it('stay on the strip, marked canceled, in the block and in the list', () => {
    const day = layoutDay(
      [{ ...event('09:00', 30, 'Sync'), canceled: true }, event('10:00', 30)],
      ACTIVE
    );
    expect(day.blocks.map((b) => b.canceled)).toEqual([true, false]);
    expect(day.all.map((a) => a.canceled)).toEqual([true, false]);
  });

  it('are marked on an all-day row too', () => {
    const day = layoutDay([{ ...wholeDay('Offsite'), canceled: true }], ACTIVE);
    expect(day.wholeDays).toEqual([{ title: 'Offsite', canceled: true }]);
  });
});
