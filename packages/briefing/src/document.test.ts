import {
  BRIEFING_LIMITS,
  EMPTY_BRIEFING,
  isQuietBriefing,
  parseBriefingDocument,
} from './document';

const item = (title: string) => ({ title });

describe('parseBriefingDocument', () => {
  it('is nothing for what is not an object', () => {
    expect(parseBriefingDocument(null)).toBeNull();
    expect(parseBriefingDocument('a briefing')).toBeNull();
    expect(parseBriefingDocument([item('one')])).toBeNull();
  });

  it('an empty object is a quiet briefing', () => {
    const briefing = parseBriefingDocument({});
    expect(briefing).toEqual(EMPTY_BRIEFING);
    expect(briefing && isQuietBriefing(briefing)).toBe(true);
  });

  it('keeps a whole briefing as it was written', () => {
    const written = {
      lead: {
        title: 'Review two pull requests',
        why: 'The release waits on them.',
        url: 'https://example.test/pulls',
        actions: [],
      },
      waitingOnYou: [
        { title: 'Confirm the renewal terms', detail: 'Before noon', url: null, actions: [] },
      ],
      waitingOnOthers: [
        {
          title: 'QA to unblock the export fix',
          detail: '3 days now',
          url: null,
          actions: ['Ask QA where it stands'],
        },
      ],
      day: [{ start: '09:30', title: 'Stand-up', minutes: 15, allDay: false }],
      figures: [{ label: 'New email', total: 12, part: 3, partLabel: 'want a reply' }],
      goodToKnow: [{ title: 'The budget template arrived', detail: null, url: null, actions: [] }],
      prompts: ['Draft a reply to Priya'],
      timeZone: 'America/New_York',
      doneIds: ['done-1'],
      spoken: 'Start with Grace, who has asked twice.',
    };
    expect(parseBriefingDocument(written)).toEqual(written);
  });

  it('a lead needs both what to do and why', () => {
    expect(parseBriefingDocument({ lead: { title: 'Do this' } })?.lead).toBeNull();
    expect(parseBriefingDocument({ lead: 'Do this' })?.lead).toBeNull();
  });

  it('drops entries with no title and cuts a list at its limit', () => {
    const many = Array.from({ length: 9 }, (_, n) => item(`thing ${n}`));
    const briefing = parseBriefingDocument({
      waitingOnYou: [{ detail: 'no title' }, 'a string', ...many],
      goodToKnow: [...many, ...many],
    });
    expect(briefing?.waitingOnYou).toHaveLength(BRIEFING_LIMITS.listItems);
    expect(briefing?.waitingOnYou[0].title).toBe('thing 0');
    expect(briefing?.goodToKnow).toHaveLength(BRIEFING_LIMITS.goodToKnow);
  });

  it('puts text on one line and cuts it with an ellipsis', () => {
    const long = 'word '.repeat(80);
    const [first] =
      parseBriefingDocument({ goodToKnow: [{ title: ' two\n lines ', detail: long }] })
        ?.goodToKnow ?? [];
    expect(first.title).toBe('two lines');
    expect(first.detail).toHaveLength(BRIEFING_LIMITS.detailChars);
    expect(first.detail?.endsWith('…')).toBe(true);
  });

  it('keeps only web addresses as links', () => {
    const urls = ['https://example.test/a', 'javascript:alert(1)', 'not a link', 7];
    const briefing = parseBriefingDocument({
      goodToKnow: urls.map((url, n) => ({ title: `link ${n}`, url })),
    });
    expect(briefing?.goodToKnow.map((entry) => entry.url)).toEqual([
      'https://example.test/a',
      null,
      null,
      null,
    ]);
  });

  it('orders the day by start time and drops a time it cannot read', () => {
    const briefing = parseBriefingDocument({
      day: [
        { start: '14:00', title: 'Design review', minutes: 60 },
        { start: '9:30', title: 'No leading zero' },
        { start: '09:30', title: 'Stand-up', minutes: 0 },
        { start: '25:00', title: 'Not a time' },
      ],
    });
    expect(briefing?.day).toEqual([
      { start: '09:30', title: 'Stand-up', minutes: null, allDay: false },
      { start: '14:00', title: 'Design review', minutes: 60, allDay: false },
    ]);
  });

  it('puts what takes the whole day first, with no hours of its own', () => {
    const briefing = parseBriefingDocument({
      day: [
        { start: '09:30', title: 'Stand-up', minutes: 15 },
        { title: 'Company holiday', allDay: true },
        { start: '13:00', title: 'Out of office', minutes: 60, allDay: true },
      ],
    });
    expect(briefing?.day).toEqual([
      { start: '00:00', title: 'Company holiday', minutes: null, allDay: true },
      { start: '00:00', title: 'Out of office', minutes: null, allDay: true },
      { start: '09:30', title: 'Stand-up', minutes: 15, allDay: false },
    ]);
  });

  it('a figure keeps its part only when the part is named and fits in the total', () => {
    const briefing = parseBriefingDocument({
      figures: [
        { label: 'New email', total: 12, part: 30, partLabel: 'want a reply' },
        { label: 'Open tickets', total: 5, part: 2 },
        { label: 'Never shown', total: 1 },
      ],
    });
    expect(briefing?.figures).toEqual([
      { label: 'New email', total: 12, part: null, partLabel: null },
      { label: 'Open tickets', total: 5, part: null, partLabel: null },
    ]);
  });

  it('keeps three prompts at most, each a short line', () => {
    const briefing = parseBriefingDocument({ prompts: ['a', '', 'b', 4, 'c', 'd'] });
    expect(briefing?.prompts).toEqual(['a', 'b', 'c']);
  });
});

describe('isQuietBriefing', () => {
  it('prompts alone do not make a briefing worth showing', () => {
    expect(isQuietBriefing({ ...EMPTY_BRIEFING, prompts: ['Anything new?'] })).toBe(true);
    expect(
      isQuietBriefing({
        ...EMPTY_BRIEFING,
        goodToKnow: [{ ...item('x'), detail: null, url: null, actions: [] }],
      })
    ).toBe(false);
  });
});

describe('a canceled meeting', () => {
  it('keeps its mark, and one that was not canceled carries none', () => {
    const doc = parseBriefingDocument({
      day: [
        { start: '09:00', title: 'Sync', canceled: true },
        { start: '10:00', title: 'Review' },
      ],
    });
    expect(doc?.day[0].canceled).toBe(true);
    expect(doc?.day[1].canceled).toBeUndefined();
  });
});

describe('what an assistant could do about an item', () => {
  it('is three short lines at most, on the lead too, and none on an old briefing', () => {
    const briefing = parseBriefingDocument({
      lead: { title: 'Reply', why: 'Soon.', actions: ['a', 'b', 'c', 'd'] },
      waitingOnYou: [{ title: 'Review', actions: ['x'.repeat(200), 4] }, { title: 'Old' }],
    });
    expect(briefing?.lead?.actions).toEqual(['a', 'b', 'c']);
    expect(briefing?.waitingOnYou[0].actions).toHaveLength(1);
    expect(briefing?.waitingOnYou[0].actions[0].length).toBeLessThanOrEqual(
      BRIEFING_LIMITS.promptChars
    );
    expect(briefing?.waitingOnYou[1].actions).toEqual([]);
  });

  it('keeps every word of a suggestion that runs longer than was asked for', () => {
    const ask =
      'Draft a reply to Grace Hopper confirming I can join the referral automation demo this morning';
    const briefing = parseBriefingDocument({
      lead: { title: 'Reply', why: 'Soon.', actions: [ask] },
      prompts: [ask],
    });
    expect(briefing?.lead?.actions).toEqual([ask]);
    expect(briefing?.prompts).toEqual([ask]);
  });
});
