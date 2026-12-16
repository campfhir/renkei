import { briefingSince, nextBriefingAt, type BriefingTimes } from './schedule';

const times = (over: Partial<BriefingTimes> = {}): BriefingTimes => ({
  enabled: true,
  morningAt: 7 * 60 + 30,
  afternoonAt: 13 * 60,
  weekdaysOnly: true,
  timeZone: 'America/New_York',
  ...over,
});

const utc = (iso: string) => new Date(`${iso}Z`);
const next = (prefs: BriefingTimes, now: string, zone = 'UTC') =>
  nextBriefingAt(prefs, utc(now), zone)?.toISOString();

describe('nextBriefingAt', () => {
  // why: 9 December 2026 is a Wednesday; New York is five hours behind UTC.
  it('is the morning time when the day has not got there yet', () => {
    expect(next(times(), '2026-12-09T10:00:00')).toBe('2026-12-09T12:30:00.000Z');
  });

  it('is the afternoon time once the morning one has passed', () => {
    expect(next(times(), '2026-12-09T12:30:00')).toBe('2026-12-09T18:00:00.000Z');
  });

  it('is tomorrow morning after the afternoon one', () => {
    expect(next(times(), '2026-12-09T18:00:00')).toBe('2026-12-10T12:30:00.000Z');
  });

  it('skips the weekend for someone briefed on weekdays', () => {
    expect(next(times(), '2026-12-11T19:00:00')).toBe('2026-12-14T12:30:00.000Z');
  });

  it('comes on Saturday for someone briefed every day', () => {
    expect(next(times({ weekdaysOnly: false }), '2026-12-11T19:00:00')).toBe(
      '2026-12-12T12:30:00.000Z'
    );
  });

  it('reads the times in the organization zone until the person has one', () => {
    expect(next(times({ timeZone: null }), '2026-12-09T05:00:00', 'Europe/Paris')).toBe(
      '2026-12-09T06:30:00.000Z'
    );
  });

  it('follows the person across a daylight saving change', () => {
    // why: New York springs forward on 14 March 2027: 7:30 is 11:30 UTC from
    // then.
    expect(next(times({ weekdaysOnly: false }), '2027-03-13T19:00:00')).toBe(
      '2027-03-14T11:30:00.000Z'
    );
  });

  it('two times set to the same minute are one briefing a day', () => {
    const once = times({ afternoonAt: 7 * 60 + 30 });
    expect(next(once, '2026-12-09T12:30:00')).toBe('2026-12-10T12:30:00.000Z');
  });

  it('takes the earlier of the two first, whichever field holds it', () => {
    const swapped = times({ morningAt: 13 * 60, afternoonAt: 7 * 60 + 30 });
    expect(next(swapped, '2026-12-09T10:00:00')).toBe('2026-12-09T12:30:00.000Z');
  });

  it('is never due for someone who turned it off', () => {
    expect(nextBriefingAt(times({ enabled: false }), utc('2026-12-09T10:00:00'), 'UTC')).toBeNull();
  });
});

describe('briefingSince', () => {
  const now = utc('2026-12-09T12:30:00');

  it('reads from the last briefing', () => {
    const last = utc('2026-12-08T18:00:00');
    expect(briefingSince(last, now)).toEqual(last);
  });

  it('a first briefing looks a day back', () => {
    expect(briefingSince(null, now).toISOString()).toBe('2026-12-08T12:30:00.000Z');
  });

  it('never looks more than three days back', () => {
    expect(briefingSince(utc('2026-11-01T00:00:00'), now).toISOString()).toBe(
      '2026-12-06T12:30:00.000Z'
    );
  });
});
