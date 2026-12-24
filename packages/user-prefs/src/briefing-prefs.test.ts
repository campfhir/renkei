import { DEFAULT_BRIEFING_PREFS, parseBriefingPatch, parseBriefingPrefs } from './prefs';

describe('parseBriefingPrefs', () => {
  it('is on, at 7:30 and 13:00 on weekdays, for someone who never chose', () => {
    expect(parseBriefingPrefs(undefined)).toEqual(DEFAULT_BRIEFING_PREFS);
    expect(parseBriefingPrefs('nonsense')).toEqual(DEFAULT_BRIEFING_PREFS);
    expect(DEFAULT_BRIEFING_PREFS).toMatchObject({
      enabled: true,
      morningAt: 450,
      afternoonAt: 780,
      weekdaysOnly: true,
      // Hearing it is asked for, never assumed.
      readAloud: false,
    });
  });

  it('keeps what a person chose', () => {
    expect(
      parseBriefingPrefs({
        enabled: false,
        morningAt: 360,
        afternoonAt: 900,
        weekdaysOnly: false,
        activeFrom: 420,
        activeTo: 960,
        timeZone: 'America/New_York',
        excludedConnectors: ['jira'],
        lookFor: { zoom: 'Only decisions.' },
        readAloud: true,
      })
    ).toEqual({
      enabled: false,
      morningAt: 360,
      afternoonAt: 900,
      weekdaysOnly: false,
      activeFrom: 420,
      activeTo: 960,
      timeZone: 'America/New_York',
      excludedConnectors: ['jira'],
      lookFor: { zoom: 'Only decisions.' },
      readAloud: true,
    });
  });

  it('falls back field by field on values it cannot read', () => {
    expect(
      parseBriefingPrefs({ morningAt: 1440, afternoonAt: 12.5, timeZone: 'Mars/Olympus' })
    ).toEqual(DEFAULT_BRIEFING_PREFS);
  });

  it('lists each left-out connector once, sorted', () => {
    expect(
      parseBriefingPrefs({ excludedConnectors: ['teams', 'jira', 'teams', '', 7] })
        .excludedConnectors
    ).toEqual(['jira', 'teams']);
  });
});

describe('what a person has their briefing look for', () => {
  it('is nothing of their own until they write some, and blank words are none', () => {
    expect(DEFAULT_BRIEFING_PREFS.lookFor).toEqual({});
    expect(
      parseBriefingPrefs({ lookFor: { jira: '  Only mine. ', zoom: '  ', github: 7 } }).lookFor
    ).toEqual({ jira: 'Only mine.' });
    expect(parseBriefingPrefs({ lookFor: ['Only mine.'] }).lookFor).toEqual({});
  });

  it('is refused when it is too long, rather than saved cut short', () => {
    expect(parseBriefingPatch({ lookFor: { jira: 'x'.repeat(2001) } })).toEqual({
      ok: false,
      error: 'What to look for can be at most 2000 characters',
    });
    expect(parseBriefingPatch({ lookFor: { jira: 'x'.repeat(2000) } }).ok).toBe(true);
    // Back to the organization's words everywhere.
    expect(parseBriefingPatch({ lookFor: {} })).toEqual({ ok: true, patch: { lookFor: {} } });
  });
});

describe('the hours a person is at work', () => {
  it('are 8 to 8 for someone who never chose', () => {
    expect(DEFAULT_BRIEFING_PREFS).toMatchObject({ activeFrom: 480, activeTo: 1200 });
  });

  it('fall back together when stored hours do not make a day', () => {
    expect(parseBriefingPrefs({ activeFrom: 1200, activeTo: 480 })).toMatchObject({
      activeFrom: 480,
      activeTo: 1200,
    });
    expect(parseBriefingPrefs({ activeFrom: 540 })).toMatchObject({
      activeFrom: 480,
      activeTo: 1200,
    });
  });

  it('are changed together, and the day must end after it starts', () => {
    expect(parseBriefingPatch({ activeFrom: 540, activeTo: 1020 })).toEqual({
      ok: true,
      patch: { activeFrom: 540, activeTo: 1020 },
    });
    expect(parseBriefingPatch({ activeFrom: 540 }).ok).toBe(false);
    expect(parseBriefingPatch({ activeFrom: 1020, activeTo: 540 })).toEqual({
      ok: false,
      error: 'Your day must end after it starts',
    });
    expect(parseBriefingPatch({ activeFrom: 540, activeTo: 2000 }).ok).toBe(false);
  });
});

describe('parseBriefingPatch', () => {
  it('carries only the fields sent', () => {
    expect(parseBriefingPatch({ enabled: false })).toEqual({ ok: true, patch: { enabled: false } });
    expect(parseBriefingPatch({ morningAt: 480, timeZone: 'Europe/Paris' })).toEqual({
      ok: true,
      patch: { morningAt: 480, timeZone: 'Europe/Paris' },
    });
  });

  it('lets the zone be cleared', () => {
    expect(parseBriefingPatch({ timeZone: null })).toEqual({ ok: true, patch: { timeZone: null } });
  });

  it('refuses a time that is not a minute of the day', () => {
    expect(parseBriefingPatch({ morningAt: 1440 }).ok).toBe(false);
    expect(parseBriefingPatch({ afternoonAt: '13:00' }).ok).toBe(false);
  });

  it('refuses a zone nobody knows', () => {
    expect(parseBriefingPatch({ timeZone: 'Mars/Olympus' }).ok).toBe(false);
  });

  it('refuses a field the briefing does not have, and an empty patch', () => {
    expect(parseBriefingPatch({ eveningAt: 1200 }).ok).toBe(false);
    expect(parseBriefingPatch({}).ok).toBe(false);
  });
});
