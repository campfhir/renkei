import { briefingAsText } from './as-text';
import { EMPTY_BRIEFING } from './document';

describe('briefingAsText', () => {
  it('says each section that has something, in the order Home draws them', () => {
    const text = briefingAsText({
      ...EMPTY_BRIEFING,
      lead: {
        title: 'Reply to Grace about the budget',
        why: 'She needs it before noon.',
        url: null,
        actions: [],
      },
      waitingOnYou: [
        {
          title: 'Review the release notes',
          detail: 'Asked yesterday',
          url: 'https://example.com/n',
          actions: [],
        },
      ],
      day: [
        { start: '00:00', title: 'Company holiday', minutes: null, allDay: true },
        { start: '11:00', title: 'Budget call', minutes: 30, allDay: false },
      ],
      figures: [{ label: 'New email', total: 12, part: 3, partLabel: 'want a reply' }],
    });
    expect(text).toBe(
      [
        'The one thing to do first: Reply to Grace about the budget. She needs it before noon.',
        'Waiting on them:\n- Review the release notes (Asked yesterday) https://example.com/n',
        'Their day:\n- All day: Company holiday\n- 11:00 Budget call (30 min)',
        'Counts:\n- New email: 12, 3 want a reply',
      ].join('\n\n')
    );
  });

  it('says which zone its times are in, when it knows', () => {
    const text = briefingAsText({
      ...EMPTY_BRIEFING,
      goodToKnow: [{ title: 'Stand-up moved to 10:00', detail: null, url: null, actions: [] }],
      timeZone: 'America/New_York',
    });
    expect(text).toMatch(/^Times and days in it are in America\/New_York\.\n\n/);
    expect(briefingAsText({ ...EMPTY_BRIEFING, timeZone: 'America/New_York' })).toBe('');
  });

  it('is empty for a briefing with nothing in it', () => {
    expect(briefingAsText(EMPTY_BRIEFING)).toBe('');
  });
});
