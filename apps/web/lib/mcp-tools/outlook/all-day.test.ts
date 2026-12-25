import { allDaySpan, allDayTimes, daysOfEvent, describeAllDay } from './all-day';

describe('allDaySpan', () => {
  it('reads start and end as the first and last day, by their dates alone', () => {
    expect(allDaySpan('2026-12-28', '2026-12-30')).toEqual({
      ok: true,
      val: { firstDay: '2026-12-28', lastDay: '2026-12-30' },
    });
    expect(allDaySpan('2026-12-28T09:00:00', '2026-12-28T17:00:00')).toEqual({
      ok: true,
      val: { firstDay: '2026-12-28', lastDay: '2026-12-28' },
    });
  });

  it('is one day when no end is given', () => {
    expect(allDaySpan('2026-12-28', '')).toEqual({
      ok: true,
      val: { firstDay: '2026-12-28', lastDay: '2026-12-28' },
    });
  });

  it('refuses what is not a date, and an end before the start', () => {
    expect(allDaySpan('Monday', '')).toMatchObject({ ok: false });
    expect(allDaySpan('2026-02-30', '')).toMatchObject({ ok: false });
    expect(allDaySpan('2026-12-28', 'later')).toMatchObject({ ok: false });
    expect(allDaySpan('2026-12-28', '2026-12-27')).toMatchObject({ ok: false });
  });
});

describe('daysOfEvent', () => {
  it('is the one day of a meeting within a day', () => {
    expect(daysOfEvent('2026-12-28T09:00:00.0000000', '2026-12-28T17:00:00.0000000')).toEqual({
      firstDay: '2026-12-28',
      lastDay: '2026-12-28',
    });
  });

  it('leaves out the day an event ends on at midnight', () => {
    expect(daysOfEvent('2026-12-28T00:00:00.0000000', '2026-12-31T00:00:00.0000000')).toEqual({
      firstDay: '2026-12-28',
      lastDay: '2026-12-30',
    });
    expect(daysOfEvent('2026-12-28T21:00:00', '2026-12-29T00:00:00')).toEqual({
      firstDay: '2026-12-28',
      lastDay: '2026-12-28',
    });
  });

  it('keeps the day an event runs into past midnight', () => {
    expect(daysOfEvent('2026-12-28T21:00:00', '2026-12-29T01:00:00')).toEqual({
      firstDay: '2026-12-28',
      lastDay: '2026-12-29',
    });
  });

  it('is null for times it cannot read', () => {
    expect(daysOfEvent('', '2026-12-29T01:00:00')).toBeNull();
  });
});

describe('allDayTimes', () => {
  it('ends at the midnight after the last day, across a month and a year', () => {
    expect(
      allDayTimes({ firstDay: '2026-12-28', lastDay: '2026-12-31' }, 'America/Chicago')
    ).toEqual({
      start: { dateTime: '2026-12-28T00:00:00', timeZone: 'America/Chicago' },
      end: { dateTime: '2027-01-01T00:00:00', timeZone: 'America/Chicago' },
    });
  });
});

describe('describeAllDay', () => {
  it('names one day, or the first and last', () => {
    expect(describeAllDay({ firstDay: '2026-12-28', lastDay: '2026-12-28' })).toBe(
      'all day on 2026-12-28'
    );
    expect(describeAllDay({ firstDay: '2026-12-28', lastDay: '2026-12-30' })).toBe(
      'all day from 2026-12-28 through 2026-12-30'
    );
  });
});
