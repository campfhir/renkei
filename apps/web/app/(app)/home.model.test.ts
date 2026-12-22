import {
  CONNECT_HREF,
  canRefresh,
  canSend,
  dayShown,
  figureShare,
  greeting,
  homeFace,
  homeReducer,
  initHome,
  isUpdating,
  notice,
  refusalWords,
  sendRequest,
  shouldPoll,
  updatedLine,
  writtenZone,
  zoneLine,
  zoneToSave,
  type HomeAction,
  type HomeBriefing,
  type HomeDocument,
  centredLine,
  composerPlace,
  connectLine,
  refreshOffered,
  suggestionsShown,
  waitingOnHome,
} from './home.model';

const EMPTY: HomeDocument = {
  lead: null,
  waitingOnYou: [],
  waitingOnOthers: [],
  day: [],
  figures: [],
  goodToKnow: [],
  prompts: [],
  timeZone: null,
};
const FULL: HomeDocument = {
  ...EMPTY,
  lead: { title: 'Reply to Grace about the budget', why: 'She needs it before noon.', url: null },
};

const briefing = (over: Partial<HomeBriefing> = {}): HomeBriefing => ({
  enabled: true,
  document: FULL,
  generatedAt: '2026-12-09T12:30:00.000Z',
  nextAt: '2026-12-09T18:00:00.000Z',
  timeZone: 'America/New_York',
  followsBrowser: true,
  activeHours: { from: 480, to: 1200 },
  refreshAt: null,
  updating: false,
  problem: null,
  connect: false,
  ...over,
});

const after = (...actions: HomeAction[]) => actions.reduce(homeReducer, initHome);
const NOW = new Date('2026-12-09T15:00:00Z');
const ZONE = 'America/New_York';

describe('which face Home shows', () => {
  it('waits until the briefing has been read', () => {
    expect(homeFace(initHome)).toBe('loading');
  });

  it('shows the latest briefing', () => {
    expect(homeFace(after({ type: 'read', briefing: briefing() }))).toBe('briefing');
  });

  it('is the chat box alone for someone who turned their briefing off', () => {
    const off = briefing({ enabled: false, document: null });
    expect(homeFace(after({ type: 'read', briefing: off }))).toBe('chat');
  });

  it('is the chat box alone when the briefing could not be read', () => {
    expect(homeFace(after({ type: 'readFailed' }))).toBe('chat');
  });

  it('keeps a briefing on screen when a later read fails', () => {
    const state = after({ type: 'read', briefing: briefing() }, { type: 'readFailed' });
    expect(homeFace(state)).toBe('briefing');
  });

  it('says the first one is on its way before any has been written', () => {
    const none = briefing({ document: null, generatedAt: null });
    expect(homeFace(after({ type: 'read', briefing: none }))).toBe('first');
  });

  it('a briefing with nothing in it is a quiet day', () => {
    expect(homeFace(after({ type: 'read', briefing: briefing({ document: EMPTY }) }))).toBe(
      'quiet'
    );
  });
});

describe('back from connecting something a briefing reads', () => {
  it('says one is being written and keeps reading until it is in', () => {
    const none = briefing({ document: null, generatedAt: null });
    const state = after({ type: 'connected' }, { type: 'read', briefing: none });
    expect(isUpdating(state)).toBe(true);
    expect(shouldPoll(state)).toBe(true);
    expect(centredLine(state)).toBe('Your first briefing is being written.');
    const written = after(
      { type: 'connected' },
      { type: 'read', briefing: none },
      { type: 'read', briefing: briefing() }
    );
    expect(isUpdating(written)).toBe(false);
  });

  it('waits for nothing with the briefing off: none was queued', () => {
    const off = briefing({ enabled: false, document: null, generatedAt: null });
    const state = after({ type: 'connected' }, { type: 'read', briefing: off });
    expect(shouldPoll(state)).toBe(false);
  });

  it('the way to Connectors names Home as where to come back to', () => {
    expect(CONNECT_HREF).toBe('/connectors?back=%2F');
  });
});

describe('a person with nothing connected for a briefing to read', () => {
  const none = briefing({ document: null, generatedAt: null, connect: true });
  const empty = briefing({ document: EMPTY, connect: true });

  it('is pointed at connecting something, not told a briefing is on its way or the day is quiet', () => {
    for (const read of [none, empty]) {
      const state = after({ type: 'read', briefing: read });
      expect(homeFace(state)).toBe('connect');
      expect(centredLine(state)).toBe(
        'Connect your mail and calendar and your first briefing is written for you.'
      );
      expect(composerPlace(state)).toBe('centre');
    }
  });

  it('says the same while one is being written from what the organization knows', () => {
    const state = after({ type: 'read', briefing: { ...none, updating: true } });
    expect(centredLine(state)).toContain('Connect your mail and calendar');
  });

  it('can still ask anything, and sends no briefing with it', () => {
    const state = after({ type: 'read', briefing: none }, { type: 'typed', text: 'hello' });
    expect(canSend(state)).toBe(true);
    expect(sendRequest(state, ZONE)).toEqual({ text: 'hello', briefing: false, timeZone: ZONE });
  });

  it('a briefing that has something in it is shown, with what connecting would add over it', () => {
    const state = after({ type: 'read', briefing: briefing({ connect: true }) });
    expect(homeFace(state)).toBe('briefing');
    expect(connectLine(state)).toBe(
      'Connect your mail and calendar and your briefing can include them.'
    );
  });

  it('nothing is said of connecting once something of theirs is connected, or with the briefing off', () => {
    expect(connectLine(after({ type: 'read', briefing: briefing() }))).toBeNull();
    const off = briefing({ enabled: false, document: null, connect: false });
    expect(homeFace(after({ type: 'read', briefing: off }))).toBe('chat');
    expect(centredLine(after({ type: 'read', briefing: off }))).toBeNull();
  });
});

describe('the chat box', () => {
  it('sends only once something is written', () => {
    expect(canSend(initHome)).toBe(false);
    expect(canSend(after({ type: 'typed', text: '   ' }))).toBe(false);
    expect(canSend(after({ type: 'typed', text: 'Draft my reply' }))).toBe(true);
  });

  it('a suggestion goes into the box, for the person to send or change', () => {
    const state = after({ type: 'suggested', text: 'Draft my reply to Grace' });
    expect(state.draft).toBe('Draft my reply to Grace');
    expect(state.leaving).toBe(false);
  });

  it('sending pushes the briefing away and cannot be pressed twice', () => {
    const state = after({ type: 'typed', text: 'Draft my reply' }, { type: 'sendStarted' });
    expect(state.leaving).toBe(true);
    expect(canSend(state)).toBe(false);
  });

  it('a send that fails brings the briefing back with the words still in the box', () => {
    const state = after(
      { type: 'read', briefing: briefing() },
      { type: 'typed', text: 'Draft my reply' },
      { type: 'sendStarted' },
      { type: 'sendFailed', problem: 'You have reached your token limit.' }
    );
    expect(state.leaving).toBe(false);
    expect(state.draft).toBe('Draft my reply');
    expect(state.problem).toBe('You have reached your token limit.');
    expect(canSend(state)).toBe(true);
  });

  it('typing again clears the problem', () => {
    const state = after({ type: 'sendFailed', problem: 'No' }, { type: 'typed', text: 'Again' });
    expect(state.problem).toBeNull();
  });

  it('sends the words with the briefing the person was looking at', () => {
    const state = after(
      { type: 'read', briefing: briefing() },
      { type: 'typed', text: '  Draft my reply  ' }
    );
    expect(sendRequest(state, ZONE)).toEqual({
      text: 'Draft my reply',
      briefing: true,
      timeZone: ZONE,
    });
  });

  it('sends no briefing when there is none to speak of', () => {
    const quiet = after(
      { type: 'read', briefing: briefing({ document: EMPTY }) },
      { type: 'typed', text: 'Hello' }
    );
    expect(sendRequest(quiet, null)).toEqual({ text: 'Hello', briefing: false });
    const off = after(
      { type: 'read', briefing: briefing({ enabled: false, document: null }) },
      { type: 'typed', text: 'Hello' }
    );
    expect(sendRequest(off, null).briefing).toBe(false);
  });
});

describe('a fresh briefing', () => {
  it('may be asked for when it is on and none is being written', () => {
    expect(canRefresh(after({ type: 'read', briefing: briefing() }), NOW)).toBe(true);
    expect(canRefresh(after({ type: 'read', briefing: briefing({ updating: true }) }), NOW)).toBe(
      false
    );
    expect(canRefresh(after({ type: 'read', briefing: briefing({ enabled: false }) }), NOW)).toBe(
      false
    );
    expect(canRefresh(initHome, NOW)).toBe(false);
  });

  it('is not offered within the hour of the last one written', () => {
    // NOW is 15:00; the server says the hour is up at 15:40.
    const soon = after({
      type: 'read',
      briefing: briefing({ refreshAt: '2026-12-09T15:40:00.000Z' }),
    });
    expect(refreshOffered(soon, NOW)).toBe(false);
    expect(canRefresh(soon, NOW)).toBe(false);
  });

  it('is offered again once the hour is up, without another read', () => {
    const soon = after({
      type: 'read',
      briefing: briefing({ refreshAt: '2026-12-09T15:40:00.000Z' }),
    });
    const later = new Date('2026-12-09T15:41:00Z');
    expect(refreshOffered(soon, later)).toBe(true);
    expect(canRefresh(soon, later)).toBe(true);
  });

  it('stays on screen, turning, while the one asked for is written', () => {
    const asked = after({ type: 'read', briefing: briefing() }, { type: 'refreshAsked' });
    expect(refreshOffered(asked, NOW)).toBe(true);
    expect(canRefresh(asked, NOW)).toBe(false);
    // Written: the hour starts, and the button goes.
    const written = homeReducer(asked, {
      type: 'read',
      briefing: briefing({
        generatedAt: '2026-12-09T15:00:00.000Z',
        refreshAt: '2026-12-09T16:00:00.000Z',
      }),
    });
    expect(refreshOffered(written, NOW)).toBe(false);
  });

  it('a first briefing may always be asked for', () => {
    const first = after({
      type: 'read',
      briefing: briefing({ document: null, generatedAt: null }),
    });
    expect(canRefresh(first, NOW)).toBe(true);
  });

  it('shows as updating from the press, and reads again until a new one is in', () => {
    const asked = after({ type: 'read', briefing: briefing() }, { type: 'refreshAsked' });
    expect(isUpdating(asked)).toBe(true);
    expect(shouldPoll(asked)).toBe(true);
    expect(updatedLine(asked, NOW, ZONE)).toBe('Updating…');

    // The same briefing read again: still waiting.
    const same = homeReducer(asked, { type: 'read', briefing: briefing() });
    expect(isUpdating(same)).toBe(true);

    const writing = homeReducer(asked, { type: 'read', briefing: briefing({ updating: true }) });
    expect(isUpdating(writing)).toBe(true);

    const fresh = homeReducer(writing, {
      type: 'read',
      briefing: briefing({ generatedAt: '2026-12-09T15:01:00.000Z' }),
    });
    expect(isUpdating(fresh)).toBe(false);
    expect(shouldPoll(fresh)).toBe(false);
  });

  it('stops waiting when the attempt ends in a problem', () => {
    const asked = after({ type: 'read', briefing: briefing() }, { type: 'refreshAsked' });
    const failed = homeReducer(asked, { type: 'read', briefing: briefing({ problem: 'failed' }) });
    expect(isUpdating(failed)).toBe(false);
  });

  it('a refused ask says why and stops waiting', () => {
    const state = after(
      { type: 'read', briefing: briefing() },
      { type: 'refreshAsked' },
      { type: 'refreshFailed', problem: 'A fresh briefing could not be started' }
    );
    expect(isUpdating(state)).toBe(false);
    expect(state.problem).toBe('A fresh briefing could not be started');
  });

  it('does not read again once the person has sent a message', () => {
    const state = after(
      { type: 'read', briefing: briefing({ updating: true }) },
      { type: 'typed', text: 'Hi' },
      { type: 'sendStarted' }
    );
    expect(shouldPoll(state)).toBe(false);
  });
});

describe('the lines around the briefing', () => {
  it('greets by the day in the person’s zone and their first name', () => {
    expect(greeting(NOW, ZONE, 'Ada Lovelace')).toBe('Your Wednesday, Ada');
    // 03:00 UTC on Thursday is still Wednesday evening in New York.
    expect(greeting(new Date('2026-12-10T03:00:00Z'), ZONE, 'Ada')).toBe('Your Wednesday, Ada');
  });

  it('greets without a name when all it has is an address', () => {
    expect(greeting(NOW, ZONE, 'ada@example.com')).toBe('Your Wednesday');
    expect(greeting(NOW, ZONE, null)).toBe('Your Wednesday');
  });

  it('says when it was written and when the next comes', () => {
    const state = after({ type: 'read', briefing: briefing() });
    expect(updatedLine(state, NOW, ZONE)).toBe('Updated 7:30 AM. Next at 1:00 PM.');
  });

  it('names the day of a briefing that is not from today, and leaves out a next time that has passed', () => {
    const old = after({
      type: 'read',
      briefing: briefing({
        generatedAt: '2026-12-08T18:00:00.000Z',
        nextAt: '2026-12-09T12:30:00.000Z',
      }),
    });
    expect(updatedLine(old, NOW, ZONE)).toBe('Updated Tuesday at 1:00 PM.');
  });

  it('shows the day only for a briefing written today', () => {
    expect(dayShown(briefing(), NOW, ZONE)).toBe(true);
    const old = briefing({ generatedAt: '2026-12-08T18:00:00.000Z' });
    expect(dayShown(old, NOW, ZONE)).toBe(false);
    expect(dayShown(briefing({ generatedAt: null }), NOW, ZONE)).toBe(false);
    expect(dayShown(null, NOW, ZONE)).toBe(false);
  });

  it('asks for a sign-in when the person’s key is why there is no new one', () => {
    const state = after({ type: 'read', briefing: briefing({ problem: 'needs-sign-in' }) });
    expect(notice(state)).toEqual({
      words: 'This is your last briefing. Sign in again to bring it up to date.',
      signIn: true,
    });
    const none = after({
      type: 'read',
      briefing: briefing({ problem: 'needs-sign-in', document: null }),
    });
    expect(notice(none)?.words).toBe('Sign in again and your first briefing will be written.');
  });

  it('says a briefing is the last one when updating it failed, and nothing when all is well', () => {
    const failed = after({ type: 'read', briefing: briefing({ problem: 'failed' }) });
    expect(notice(failed)).toEqual({
      words: 'Your briefing could not be brought up to date. This is the last one.',
      signIn: false,
    });
    expect(notice(after({ type: 'read', briefing: briefing() }))).toBeNull();
  });

  it('fills a figure’s bar by the part that needs the person', () => {
    expect(figureShare({ total: 12, part: 3 })).toBe(0.25);
    expect(figureShare({ total: 12, part: null })).toBe(0);
    expect(figureShare({ total: 0, part: 3 })).toBe(0);
    expect(figureShare({ total: 2, part: 5 })).toBe(1);
  });
});

describe('the person’s time zone', () => {
  it('is saved from the browser when the briefing has none', () => {
    const none = after({ type: 'read', briefing: briefing({ timeZone: null }) });
    expect(zoneToSave(none, 'Europe/Paris')).toBe('Europe/Paris');
    expect(zoneToSave(none, null)).toBeNull();
  });

  it('is saved again when the person has travelled', () => {
    const home = after({ type: 'read', briefing: briefing() });
    expect(zoneToSave(home, 'Europe/Paris')).toBe('Europe/Paris');
    expect(zoneToSave(home, ZONE)).toBeNull();
  });

  it('is left alone when they chose one, or the briefing is off', () => {
    const chose = after({ type: 'read', briefing: briefing({ followsBrowser: false }) });
    expect(zoneToSave(chose, 'Europe/Paris')).toBeNull();
    const off = after({ type: 'read', briefing: briefing({ enabled: false, timeZone: null }) });
    expect(zoneToSave(off, 'Europe/Paris')).toBeNull();
    expect(zoneToSave(initHome, 'Europe/Paris')).toBeNull();
  });
});

describe('a briefing written in another zone', () => {
  const written = briefing({ document: { ...FULL, timeZone: 'America/New_York' } });

  it('keeps its own clock, and says so', () => {
    expect(writtenZone(written, 'Europe/Paris')).toBe('America/New_York');
    expect(zoneLine(written, 'Europe/Paris')).toBe('Times in this briefing are New York time.');
  });

  it('says nothing while the clocks agree, under either name', () => {
    expect(zoneLine(written, 'America/New_York')).toBeNull();
    expect(zoneLine(written, 'America/Toronto')).toBeNull();
  });

  it('is taken to be in the zone shown when it was written before its zone was kept', () => {
    expect(writtenZone(briefing(), 'Europe/Paris')).toBe('Europe/Paris');
    expect(zoneLine(briefing(), 'Europe/Paris')).toBeNull();
  });
});

describe('refusalWords', () => {
  it('is the server’s words, else the plain ones', () => {
    expect(refusalWords({ message: 'Too many replies running.' }, 'No')).toBe(
      'Too many replies running.'
    );
    expect(refusalWords({ error: 'Not signed in' }, 'No')).toBe('Not signed in');
    expect(refusalWords(null, 'Could not start the chat.')).toBe('Could not start the chat.');
  });
});

describe('the suggestions over the chat box', () => {
  const SUGGESTING: HomeDocument = { ...FULL, prompts: ['Draft my reply to Grace'] };
  const read: HomeAction = { type: 'read', briefing: briefing({ document: SUGGESTING }) };

  it('on a phone wait until the person is in the box; a wide window always has them', () => {
    expect(suggestionsShown(after(read))).toBe('composing');
    expect(suggestionsShown(after(read, { type: 'boxEntered' }))).toBe('always');
  });

  it('wait again once the person leaves the box with nothing written', () => {
    expect(suggestionsShown(after(read, { type: 'boxEntered' }, { type: 'boxLeft' }))).toBe(
      'composing'
    );
  });

  it('go once something is in the box, typed or suggested', () => {
    expect(
      suggestionsShown(after(read, { type: 'boxEntered' }, { type: 'typed', text: 'Dr' }))
    ).toBe('never');
    expect(
      suggestionsShown(
        after(read, { type: 'boxEntered' }, { type: 'suggested', text: 'Draft my reply to Grace' })
      )
    ).toBe('never');
  });

  it('are not there when the briefing suggests nothing, or there is no briefing', () => {
    expect(
      suggestionsShown(after({ type: 'read', briefing: briefing() }, { type: 'boxEntered' }))
    ).toBe('never');
    expect(
      suggestionsShown(
        after({ type: 'read', briefing: briefing({ document: null }) }, { type: 'boxEntered' })
      )
    ).toBe('never');
    expect(suggestionsShown(after({ type: 'boxEntered' }))).toBe('never');
  });
});

describe('where the chat box sits', () => {
  it('is docked at the bottom under a briefing, and while one is being read', () => {
    expect(composerPlace(initHome)).toBe('bottom');
    expect(composerPlace(after({ type: 'read', briefing: briefing() }))).toBe('bottom');
  });

  it('is in the middle of the page when there is no briefing over it', () => {
    const off = after({ type: 'read', briefing: briefing({ enabled: false, document: null }) });
    const first = after({ type: 'read', briefing: briefing({ document: null }) });
    const quiet = after({ type: 'read', briefing: briefing({ document: EMPTY }) });
    expect(composerPlace(off)).toBe('centre');
    expect(composerPlace(first)).toBe('centre');
    expect(composerPlace(quiet)).toBe('centre');
    expect(composerPlace(after({ type: 'readFailed' }))).toBe('centre');
  });

  it('says one line over the box, and none when the briefing is off', () => {
    const first = after({ type: 'read', briefing: briefing({ document: null }) });
    expect(centredLine(first)).toBe('Your first briefing is on its way.');
    expect(
      centredLine(
        after({ type: 'read', briefing: briefing({ document: null }) }, { type: 'refreshAsked' })
      )
    ).toBe('Your first briefing is being written.');
    expect(centredLine(after({ type: 'read', briefing: briefing({ document: EMPTY }) }))).toBe(
      'Nothing needs you right now.'
    );
    expect(
      centredLine(after({ type: 'read', briefing: briefing({ enabled: false, document: null }) }))
    ).toBeNull();
  });
});

describe('what waits on the person’s OK', () => {
  it('is not mentioned when nothing waits', () => {
    expect(waitingOnHome([])).toBeNull();
  });

  it('names the first three and counts the rest', () => {
    expect(waitingOnHome(['A', 'B'])).toEqual({ shown: ['A', 'B'], more: 0 });
    expect(waitingOnHome(['A', 'B', 'C', 'D', 'E'])).toEqual({ shown: ['A', 'B', 'C'], more: 2 });
  });
});
