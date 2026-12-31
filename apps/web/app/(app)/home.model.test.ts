import {
  CONNECT_HREF,
  awayLine,
  doneOf,
  finished,
  canRefresh,
  chatRequest,
  chatUpdate,
  modelInUse,
  dayShown,
  figureShare,
  greeting,
  homeFace,
  homeColumns,
  columnsThatFit,
  figuresInOrder,
  homeReducer,
  readAloudOffer,
  initHome,
  isUpdating,
  notice,
  refusalWords,
  sendBlocked,
  sendRequest,
  shouldPoll,
  updatedLine,
  writtenZone,
  zoneLine,
  zoneToSave,
  type HomeAction,
  type HomeBriefing,
  type HomeDocument,
  type HomePart,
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
  doneIds: [],
};
const FULL: HomeDocument = {
  ...EMPTY,
  lead: {
    title: 'Reply to Grace about the budget',
    why: 'She needs it before noon.',
    url: null,
    actions: ['Draft a reply to Grace'],
  },
};

const briefing = (over: Partial<HomeBriefing> = {}): HomeBriefing => ({
  enabled: true,
  document: FULL,
  generatedAt: '2026-12-09T12:30:00.000Z',
  nextAt: '2026-12-09T18:00:00.000Z',
  timeZone: 'America/New_York',
  followsBrowser: true,
  seenTimeZone: 'America/New_York',
  done: [],
  activeHours: { from: 480, to: 1200 },
  refreshAt: null,
  updating: false,
  problem: null,
  connect: false,
  readAloud: 'off',
  ...over,
});

/** What the box hands over on Send: words alone. */
const words = (text: string) => ({ text, attachments: [] });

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
    expect(CONNECT_HREF).toBe('/preferences/connectors?back=%2F');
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
    expect(sendBlocked(state)).toBeNull();
    expect(sendRequest(state, words('hello'), 'usual').briefing).toBe(false);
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
  it('sends nothing while the model it would run on is at its limit', () => {
    const typed = after({ type: 'typed', text: 'Draft my reply' });
    expect(sendBlocked(typed, { limitReached: null })).toBeNull();
    expect(sendBlocked(typed, { limitReached: 'Used up until Monday' })).toBe(
      'Used up until Monday'
    );
  });

  it('a press puts its words in the box again each time, even the same ones', () => {
    const press: HomeAction = { type: 'suggested', text: 'Draft my reply' };
    const once = after(press);
    expect(once.filled).toEqual({ text: 'Draft my reply' });
    expect(homeReducer(once, press).filled).not.toBe(once.filled);
    // Typing is the box's own: nothing is put back in it.
    expect(homeReducer(once, { type: 'typed', text: 'Draft' }).filled).toBe(once.filled);
  });

  it('a suggestion goes into the box, for the person to send or change', () => {
    const state = after({ type: 'suggested', text: 'Draft my reply to Grace' });
    expect(state.draft).toBe('Draft my reply to Grace');
    expect(state.leaving).toBe(false);
  });

  it('sending pushes the briefing away and cannot be pressed twice', () => {
    const state = after({ type: 'typed', text: 'Draft my reply' }, { type: 'sendStarted' });
    expect(state.leaving).toBe(true);
    expect(sendBlocked(state)).not.toBeNull();
    // The box is emptied as it goes; the suggestions do not come back for it.
    expect(suggestionsShown(homeReducer(state, { type: 'typed', text: '' }))).toBe('never');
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
    expect(sendBlocked(state)).toBeNull();
  });

  it('typing again clears the problem', () => {
    const state = after({ type: 'sendFailed', problem: 'No' }, { type: 'typed', text: 'Again' });
    expect(state.problem).toBeNull();
  });

  it('starts the chat with what was picked under the box, and only that', () => {
    expect(chatRequest(initHome)).toEqual({});
    const state = after(
      { type: 'toolsPicked', connectors: ['jira'] },
      { type: 'modelPicked', modelId: 'big' },
      { type: 'thinkingSet', on: true }
    );
    expect(chatRequest(state)).toEqual({
      toolConfig: { connectors: ['jira'] },
      llmModelId: 'big',
      thinkingEnabled: true,
    });
    // Picking no tools at all is a pick; going back to the defaults is none.
    const picked = (connectors: string[] | null) =>
      chatRequest(after({ type: 'toolsPicked', connectors }));
    expect(picked([])).toEqual({ toolConfig: { connectors: [] } });
    expect(picked(null)).toEqual({});
  });

  it('brings a chat a file already started up to what is picked now', () => {
    expect(chatUpdate(initHome)).toEqual({ toolConfig: null, thinkingEnabled: false });
    const state = after(
      { type: 'toolsPicked', connectors: ['jira'] },
      { type: 'modelPicked', modelId: 'big' }
    );
    expect(chatUpdate(state)).toEqual({
      toolConfig: { connectors: ['jira'] },
      llmModelId: 'big',
      thinkingEnabled: false,
    });
  });

  it('keeps the picks when a send fails', () => {
    const state = after(
      { type: 'toolsPicked', connectors: ['jira'] },
      { type: 'typed', text: 'Hello' },
      { type: 'sendStarted' },
      { type: 'sendFailed', problem: 'No' }
    );
    expect(state.connectors).toEqual(['jira']);
  });

  it('names the model the chat would run on: picked, preferred, the default, the first', () => {
    const models = [
      { id: 'small', isDefault: false },
      { id: 'usual', isDefault: true },
    ];
    const picked = after({ type: 'modelPicked', modelId: 'big' });
    expect(modelInUse(picked, models, 'mine')).toBe('big');
    expect(modelInUse(initHome, models, 'mine')).toBe('mine');
    expect(modelInUse(initHome, models, null)).toBe('usual');
    expect(modelInUse(initHome, models.slice(0, 1), null)).toBe('small');
    expect(modelInUse(initHome, [], null)).toBeNull();
  });

  it('sends the words with the briefing the person was looking at', () => {
    const state = after({ type: 'read', briefing: briefing() });
    expect(sendRequest(state, words('Draft my reply'), 'usual')).toEqual({
      text: 'Draft my reply',
      attachmentIds: [],
      llmModelId: 'usual',
      briefing: true,
    });
  });

  it('sends the files with them, and who they are for', () => {
    const state = after({ type: 'read', briefing: briefing() });
    const input = { text: '@Scout look', attachments: [{ id: 'one' }], agentId: 'scout' };
    expect(sendRequest(state, input, 'usual')).toEqual({
      text: '@Scout look',
      attachmentIds: ['one'],
      llmModelId: 'usual',
      agentId: 'scout',
      briefing: true,
    });
  });

  it('sends no briefing when there is none to speak of', () => {
    const quiet = after(
      { type: 'read', briefing: briefing({ document: EMPTY }) },
      { type: 'typed', text: 'Hello' }
    );
    expect(sendRequest(quiet, words('Hello'), 'usual').briefing).toBe(false);
    const off = after(
      { type: 'read', briefing: briefing({ enabled: false, document: null }) },
      { type: 'typed', text: 'Hello' }
    );
    expect(sendRequest(off, words('Hello'), 'usual').briefing).toBe(false);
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
    const none = after({
      type: 'read',
      briefing: briefing({ timeZone: null, seenTimeZone: null }),
    });
    expect(zoneToSave(none, 'Europe/Paris')).toBe('Europe/Paris');
    expect(zoneToSave(none, null)).toBeNull();
  });

  it('is saved again when the person has travelled', () => {
    const home = after({ type: 'read', briefing: briefing() });
    expect(zoneToSave(home, 'Europe/Paris')).toBe('Europe/Paris');
    expect(zoneToSave(home, ZONE)).toBeNull();
  });

  it('says where they are when they chose another to go by, and once', () => {
    const chose = briefing({ followsBrowser: false, timeZone: 'America/Los_Angeles' });
    expect(zoneToSave(after({ type: 'read', briefing: chose }), 'Asia/Tokyo')).toBe('Asia/Tokyo');
    const said = { ...chose, seenTimeZone: 'Asia/Tokyo' };
    expect(zoneToSave(after({ type: 'read', briefing: said }), 'Asia/Tokyo')).toBeNull();
  });

  it('waits for the briefing to be read', () => {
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

describe('someone in Tokyo who chose Los Angeles time', () => {
  const now = new Date('2026-12-22T01:00:00.000Z');
  const chose = briefing({ followsBrowser: false, timeZone: 'America/Los_Angeles' });

  it('is told whose times these are and what time it is where they are', () => {
    expect(awayLine(chose, 'Asia/Tokyo', now)).toBe(
      'Times here are Los Angeles time. Where you are it is Tuesday 10:00 AM.'
    );
  });

  it('is told nothing at home, or when they go by their browser', () => {
    expect(awayLine(chose, 'America/Los_Angeles', now)).toBeNull();
    expect(awayLine(briefing(), 'Asia/Tokyo', now)).toBeNull();
  });
});

describe('marking something done', () => {
  const LEAD = { title: 'Reply to Grace about the budget', detail: 'She needs it before noon.' };
  const AT = '2026-12-09T13:00:00.000Z';
  const read: HomeAction = { type: 'read', briefing: briefing() };
  const marked: HomeAction = { type: 'doneMarked', item: LEAD, at: AT };
  const saved: HomeAction = { type: 'doneSaved', item: LEAD, id: 'done-1' };
  const entry = { id: 'done-1', ...LEAD, doneAt: AT };

  it('crosses it off at once, and keeps it so if the page reads again before it is saved', () => {
    expect(doneOf(after(read), LEAD)).toBeNull();
    expect(doneOf(after(read, marked), LEAD)).toMatchObject({ id: null });
    expect(doneOf(after(read, marked, read), LEAD)).toMatchObject({ id: null });
  });

  it('reads again once saved, until the briefing written without it is in', () => {
    const waiting = after(read, marked, saved);
    expect(doneOf(waiting, LEAD)?.id).toBe('done-1');
    expect(shouldPoll(waiting)).toBe(true);
    expect(updatedLine(waiting, new Date(AT), 'UTC')).toBe('Updating…');

    const stillOld = homeReducer(waiting, { type: 'read', briefing: briefing({ done: [entry] }) });
    expect(shouldPoll(stillOld)).toBe(true);
    const redrafted = homeReducer(stillOld, {
      type: 'read',
      briefing: briefing({ document: { ...EMPTY, doneIds: ['done-1'] }, done: [entry] }),
    });
    expect(shouldPoll(redrafted)).toBe(false);
    // Gone from the briefing, and still there to put back.
    expect(finished(redrafted)).toEqual([entry]);
  });

  it('gives up waiting on a redraft that does not come; it stays crossed off', () => {
    const state = after(read, marked, saved, { type: 'redraftOverdue' });
    expect(shouldPoll(state)).toBe(false);
    expect(doneOf(state, LEAD)).not.toBeNull();
  });

  it('is open again, with the reason, when it could not be saved', () => {
    const state = after(read, marked, { type: 'doneFailed', item: LEAD, problem: 'No.' });
    expect(doneOf(state, LEAD)).toBeNull();
    expect(state.problem).toBe('No.');
  });

  it('can be undone, and is done again if that fails', () => {
    const undone = after(read, marked, saved, { type: 'putBack', id: 'done-1' });
    expect(doneOf(undone, LEAD)).toBeNull();
    const failed = homeReducer(undone, { type: 'putBackFailed', done: entry, problem: 'No.' });
    expect(doneOf(failed, LEAD)).toEqual(entry);
  });

  it('does not list what was done on an earlier briefing', () => {
    const old = { ...entry, doneAt: '2026-12-08T13:00:00.000Z' };
    const state = after({ type: 'read', briefing: briefing({ document: EMPTY, done: [old] }) });
    expect(finished(state)).toEqual([]);
  });

  it('the same matter in other words is not done', () => {
    const state = after(read, marked);
    expect(doneOf(state, { ...LEAD, detail: 'She wrote again.' })).toBeNull();
  });
});

describe('following up on something', () => {
  const title = 'Review the notes';

  it('puts an action in the box with what it is about, to be sent by the person', () => {
    const state = after({ type: 'followedUp', title, ask: 'Summarize them' });
    expect(state.draft).toBe('About “Review the notes”: Summarize them');
    expect(sendBlocked(state)).toBeNull();
  });

  it('something else puts just the item there, and waits for the rest', () => {
    const state = after({ type: 'followedUp', title, ask: null });
    expect(state.draft).toBe('About “Review the notes”: ');
    expect(sendBlocked(state)).not.toBeNull();
    expect(
      sendBlocked(homeReducer(state, { type: 'typed', text: `${state.draft}ping Sam` }))
    ).toBeNull();
  });

  it('another press takes the first one’s place, and never the person’s own words', () => {
    const first: HomeAction = { type: 'followedUp', title, ask: 'Summarize them' };
    const second: HomeAction = { type: 'followedUp', title, ask: null };
    expect(after(first, second).draft).toBe('About “Review the notes”: ');
    expect(after({ type: 'typed', text: 'Tell Sam I am late.' }, first).draft).toBe(
      'Tell Sam I am late.\nAbout “Review the notes”: Summarize them'
    );
  });
});

describe('the columns of the briefing', () => {
  const all: HomePart[] = [
    'lead',
    'waitingOnYou',
    'waitingOnOthers',
    'day',
    'figures',
    'goodToKnow',
    'done',
  ];
  const drawn = (fit: 1 | 2 | 3, without: HomePart[] = []) =>
    homeColumns(fit, new Set(all.filter((part) => !without.includes(part)))).map(
      ({ parts }) => parts
    );

  it('on a phone are one, ending with what is good to know and what is done', () => {
    expect(drawn(1)).toEqual([all]);
  });

  it('are two on a desktop: what is theirs to do, and who and what they wait on', () => {
    expect(drawn(2)).toEqual([
      ['lead', 'waitingOnYou', 'goodToKnow', 'done'],
      ['waitingOnOthers', 'day', 'figures'],
    ]);
  });

  it('are three given the room, with the calendar and the counts on the right', () => {
    expect(drawn(3)).toEqual([
      ['lead', 'waitingOnYou', 'goodToKnow'],
      ['waitingOnOthers', 'done'],
      ['day', 'figures'],
    ]);
  });

  it('close up around a column with nothing in it', () => {
    expect(drawn(3, ['waitingOnOthers', 'done'])).toHaveLength(2);
    expect(drawn(2, ['waitingOnOthers', 'day', 'figures'])).toHaveLength(1);
    expect(drawn(3, all)).toEqual([]);
  });

  it('give what is done no column of its own', () => {
    expect(drawn(3, ['waitingOnOthers'])).toEqual([
      ['lead', 'waitingOnYou', 'goodToKnow', 'done'],
      ['day', 'figures'],
    ]);
  });

  it('go by the window, and by the room the menu leaves', () => {
    expect(columnsThatFit(390, 358)).toBe(1);
    expect(columnsThatFit(1280, 944)).toBe(2);
    expect(columnsThatFit(1920, 1584)).toBe(3);
  });

  it('draw the counts of work before the counts of mail', () => {
    const figure = (label: string) => ({ label, total: 3, part: null, partLabel: null });
    const labels = ['New email', 'Open work items', 'Unread mail', 'Tickets due'];
    expect(figuresInOrder(labels.map(figure)).map(({ label }) => label)).toEqual([
      'Open work items',
      'Tickets due',
      'New email',
      'Unread mail',
    ]);
  });
});

describe('hearing the briefing', () => {
  const ready: HomeAction = { type: 'read', briefing: briefing({ readAloud: 'ready' }) };
  const writing: HomeAction = { type: 'read', briefing: briefing({ readAloud: 'writing' }) };

  it('is offered to someone who has theirs read aloud, and nobody else', () => {
    expect(readAloudOffer(after(ready))).toEqual({ ready: true });
    expect(readAloudOffer(after({ type: 'read', briefing: briefing() }))).toBeNull();
    const quiet = briefing({ document: EMPTY, readAloud: 'ready' });
    expect(readAloudOffer(after({ type: 'read', briefing: quiet }))).toBeNull();
  });

  it('waits for a script being written, reading again until it is there', () => {
    expect(readAloudOffer(after(writing))).toEqual({ ready: false });
    expect(after(writing).redrafting).toBe(true);
    expect(after(writing, ready).redrafting).toBe(false);
    expect(readAloudOffer(after(writing, ready))).toEqual({ ready: true });
  });

  it('a script that never comes is not waited on for good', () => {
    expect(after(writing, { type: 'redraftOverdue' }, writing).redrafting).toBe(false);
  });

  it('is not played while it still says something just marked done', () => {
    const marked = after(ready, {
      type: 'doneMarked',
      item: { title: 'Reply', detail: null },
      at: '2026-12-09T13:00:00.000Z',
    });
    expect(readAloudOffer(marked)).toEqual({ ready: false });
  });

  it('goes from getting ready to playing, held, and over', () => {
    const says = (...states: ('idle' | 'loading' | 'speaking' | 'paused')[]) =>
      after(
        ready,
        { type: 'listenAsked' },
        ...states.map((state): HomeAction => ({ type: 'speaker', state }))
      ).listening;
    expect(says()).toBe('getting');
    expect(says('loading')).toBe('getting');
    expect(says('loading', 'speaking')).toBe('playing');
    // The gap before the next sentence is not "getting ready" again.
    expect(says('loading', 'speaking', 'loading')).toBe('playing');
    expect(says('speaking', 'paused')).toBe('paused');
    expect(says('speaking', 'idle')).toBe('idle');
  });

  it('that fails says why and can be tried again', () => {
    const state = after(ready, { type: 'listenAsked' }, { type: 'listenFailed', problem: 'No.' });
    expect(state).toMatchObject({ listening: 'idle', problem: 'No.' });
    expect(after(ready, { type: 'listenAsked' }).problem).toBeNull();
  });
});
