import {
  CONNECTOR_SUMMARIES,
  digestSystemPrompt,
  mergeSystemPrompt,
  mergeTask,
  momentIn,
  summaryFor,
} from './prompts';

describe('a connector’s summary, as the organization has it', () => {
  it('is the built-in one when the organization said nothing', () => {
    expect(summaryFor('jira', {})).toBe(CONNECTOR_SUMMARIES.jira);
  });

  it('is none for a connector kept out of briefings', () => {
    expect(summaryFor('jira', { jira: { allowed: false, lookFor: null } })).toBeNull();
    // Its own words do not bring it back.
    expect(
      summaryFor('jira', { jira: { allowed: false, lookFor: 'Anything urgent.' } })
    ).toBeNull();
  });

  it('looks for what the organization wrote, under the built-in name and limits', () => {
    const summary = summaryFor('zoom', { zoom: { allowed: true, lookFor: 'Only decisions.' } });
    expect(summary).toEqual({ ...CONNECTOR_SUMMARIES.zoom, lookFor: 'Only decisions.' });
    expect(summary?.toolCalls).toBe(24);
  });

  it('is none for a connector that offers no summary, whatever the organization wrote', () => {
    expect(summaryFor('onbase', { onbase: { allowed: true, lookFor: 'Everything.' } })).toBeNull();
  });
});

describe('the day it is, as the model is told it', () => {
  // Monday, ten to five in Los Angeles; in UTC it is already Tuesday.
  const now = '2026-12-22T00:50:00.000Z';
  const timeZone = 'America/Los_Angeles';

  it('is the person’s own day, late in an afternoon that is tomorrow in UTC', () => {
    expect(momentIn(now, timeZone)).toBe('Monday 21 December 2026, 16:50');
    // A message sent twenty minutes earlier is today's.
    expect(momentIn('2026-12-22T00:30:00.000Z', timeZone)).toBe('Monday 21 December 2026, 16:30');
    expect(momentIn(now, 'Asia/Tokyo')).toBe('Tuesday 22 December 2026, 09:50');
  });

  it('is what a digest is told, with the instants their today runs between', () => {
    const prompt = digestSystemPrompt({
      person: 'Ada Lovelace',
      label: 'spaces and meetings',
      lookFor: 'Messages.',
      since: '2026-12-21T15:30:00.000Z',
      now,
      timeZone,
      workdayFrom: '08:00',
      workdayTo: '20:00',
      toolCalls: 8,
    });
    expect(prompt).toContain('For them it is Monday 21 December 2026, 16:50');
    expect(prompt).toContain('from 2026-12-21T08:00:00.000Z to 2026-12-22T08:00:00.000Z');
    expect(prompt).toContain('up to Monday 21 December 2026, 07:30 (2026-12-21T15:30:00.000Z)');
    // The bare UTC "now" is what made this afternoon read as yesterday.
    expect(prompt).not.toContain(now);
  });

  it('is what the merge is told, and when each note was read', () => {
    const prompt = mergeSystemPrompt({ person: 'Ada Lovelace', now, timeZone });
    expect(prompt).toContain('For them it is Monday 21 December 2026, 16:50');
    expect(prompt).not.toContain(now);
    expect(
      mergeTask([{ label: 'spaces and meetings', report: 'A.', generatedAt: now }], timeZone)
    ).toContain('read="Monday 21 December 2026, 16:50"');
  });
});
