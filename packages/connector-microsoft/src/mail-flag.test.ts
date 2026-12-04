/**
 * What a flag request becomes on the wire: the follow-up dates Outlook's
 * list sorts by, the reminder, and the requests that are refused before
 * Graph is asked.
 */

import { describeFlag, followUpPatch } from './mail-flag';

const patchOf = (input: Parameters<typeof followUpPatch>[0]) => {
  const result = followUpPatch(input);
  if (!result.ok) throw new Error(result.error);
  return result.patch;
};

const errorOf = (input: Parameters<typeof followUpPatch>[0]) => {
  const result = followUpPatch(input);
  return result.ok ? '' : result.error;
};

describe('followUpPatch', () => {
  it('sets a bare flag state and nothing else', () => {
    expect(patchOf({ status: 'flagged' })).toEqual({ flag: { flagStatus: 'flagged' } });
    expect(patchOf({ status: 'complete' })).toEqual({ flag: { flagStatus: 'complete' } });
    expect(patchOf({ status: 'notFlagged' })).toEqual({ flag: { flagStatus: 'notFlagged' } });
  });

  it('gives a flagged message its start and due dates in the timezone named', () => {
    expect(
      patchOf({
        status: 'flagged',
        startDate: '2026-12-08',
        dueDate: '2026-12-10T17:30',
        timezone: 'America/Chicago',
      }).flag
    ).toEqual({
      flagStatus: 'flagged',
      startDateTime: { dateTime: '2026-12-08T00:00:00', timeZone: 'America/Chicago' },
      dueDateTime: { dateTime: '2026-12-10T17:30:00', timeZone: 'America/Chicago' },
    });
  });

  it('lets one date stand for both, since Graph refuses a due date with no start', () => {
    const dueOnly = patchOf({ status: 'flagged', dueDate: '2026-12-10' }).flag;
    expect(dueOnly.startDateTime).toEqual({ dateTime: '2026-12-10T00:00:00', timeZone: 'UTC' });
    expect(dueOnly.dueDateTime).toEqual(dueOnly.startDateTime);

    const startOnly = patchOf({ status: 'flagged', startDate: '2026-12-08' }).flag;
    expect(startOnly.dueDateTime).toEqual(startOnly.startDateTime);
  });

  it('refuses a start after the due date, and anything that is not a date', () => {
    expect(errorOf({ status: 'flagged', startDate: '2026-12-11', dueDate: '2026-12-10' })).toMatch(
      /cannot be after/
    );
    expect(errorOf({ status: 'flagged', dueDate: 'next Friday' })).toMatch(/not a date/);
    expect(errorOf({ status: 'flagged', dueDate: '2026-13-40' })).toMatch(/not a date/);
  });

  it('refuses dates or a reminder on a message that is not being flagged', () => {
    expect(errorOf({ status: 'complete', dueDate: '2026-12-10' })).toMatch(/only go with/);
    expect(errorOf({ status: 'notFlagged', reminderAt: '2026-12-10T09:00:00Z' })).toMatch(
      /only go with/
    );
    expect(errorOf({ status: 'starred' })).toMatch(/status must be/);
  });

  it('sets the reminder as a UTC instant on the three reminder properties', () => {
    const patch = patchOf({ status: 'flagged', reminderAt: '2026-12-10T09:00:00-06:00' });
    expect(patch.singleValueExtendedProperties?.map((property) => property.value)).toEqual([
      'true',
      '2026-12-10T15:00:00.000Z',
      '2026-12-10T15:00:00.000Z',
    ]);
  });

  it('refuses a reminder with no offset, which could mean any moment', () => {
    expect(errorOf({ status: 'flagged', reminderAt: '2026-12-10T09:00:00' })).toMatch(/offset/);
    expect(errorOf({ status: 'flagged', reminderAt: 'soonZ' })).toMatch(/not a valid/);
  });
});

describe('describeFlag', () => {
  it('says nothing for an unflagged message', () => {
    expect(describeFlag({ flagStatus: 'notFlagged' })).toBe('');
    expect(describeFlag(undefined)).toBe('');
  });

  it('names the due date, and the start only when it differs', () => {
    const at = (day: string) => ({ dateTime: `${day}T00:00:00.0000000`, timeZone: 'UTC' });
    expect(describeFlag({ flagStatus: 'flagged' })).toBe('flagged');
    expect(
      describeFlag({
        flagStatus: 'flagged',
        startDateTime: at('2026-12-10'),
        dueDateTime: at('2026-12-10'),
      })
    ).toBe('flagged, due 2026-12-10');
    expect(
      describeFlag({
        flagStatus: 'flagged',
        startDateTime: at('2026-12-08'),
        dueDateTime: at('2026-12-10'),
      })
    ).toBe('flagged, start 2026-12-08, due 2026-12-10');
    expect(describeFlag({ flagStatus: 'complete', completedDateTime: at('2026-12-09') })).toBe(
      'complete, completed 2026-12-09'
    );
  });
});
