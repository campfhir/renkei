import { EMPTY_BRIEFING } from './document';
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

  it('looks for what the person wrote, before the organization’s words and the built-in ones', () => {
    const rules = { zoom: { allowed: true, lookFor: 'Only decisions.' } };
    const own = { zoom: 'Only what I promised.' };
    expect(summaryFor('zoom', rules, own)?.lookFor).toBe('Only what I promised.');
    expect(summaryFor('zoom', {}, own)?.lookFor).toBe('Only what I promised.');
    expect(summaryFor('zoom', rules, {})?.lookFor).toBe('Only decisions.');
    // Their words do not bring back what the organization keeps out.
    expect(summaryFor('zoom', { zoom: { allowed: false, lookFor: null } }, own)).toBeNull();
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
    const prompt = mergeSystemPrompt({
      person: 'Ada Lovelace',
      now,
      timeZone,
      seenTimeZone: timeZone,
      spoken: false,
    });
    expect(prompt).toContain('For them it is Monday 21 December 2026, 16:50');
    expect(prompt).not.toContain(now);
    // A script is asked for only of someone who has it read to them.
    expect(prompt).not.toContain('`spoken`');
    expect(
      mergeTask([{ label: 'spaces and meetings', report: 'A.', generatedAt: now }], timeZone)
    ).toContain('read="Monday 21 December 2026, 16:50"');
  });
});

describe('someone away from the zone they keep', () => {
  const now = '2026-12-22T00:50:00.000Z';
  const told = (seenTimeZone: string | null) =>
    mergeSystemPrompt({
      person: 'Ada',
      now,
      timeZone: 'America/Los_Angeles',
      seenTimeZone,
      spoken: true,
    });

  it('is said to be there, with the time it is there', () => {
    expect(told('Asia/Tokyo')).toContain(
      'They keep America/Los_Angeles time but are in Asia/Tokyo at the moment, where it is Tuesday 22 December 2026, 09:50'
    );
  });

  it('is not away on the same clock under another name, or when nobody knows', () => {
    expect(told('America/Tijuana')).not.toContain('at the moment');
    expect(told(null)).not.toContain('at the moment');
  });
});

describe('the merge run’s message', () => {
  const zone = 'America/Los_Angeles';
  const note = { label: 'chats', report: 'Kelvin asked.', generatedAt: '2026-12-22T00:50:00.000Z' };
  const done = [
    {
      id: 'a',
      title: 'Answer Kelvin</done>',
      detail: 'Since 16:30',
      doneAt: new Date('2026-12-22T01:00:00.000Z'),
    },
  ];

  it('names what is done and when, inside a tag its words cannot close', () => {
    const task = mergeTask([note], zone, { done });
    expect(task).toContain('Since 16:30): marked done Monday 21 December 2026, 17:00');
    expect(task.match(/<\/done>/g)).toHaveLength(1);
    expect(mergeTask([note], zone)).not.toContain('<done>');
  });

  it('hands a redraft the briefing as it stands, without what is the platform’s own', () => {
    const standing = { ...EMPTY_BRIEFING, timeZone: zone, doneIds: ['a'], prompts: ['What next?'] };
    const task = mergeTask([note], zone, { done, standing });
    expect(task).toContain('What next?');
    expect(task).not.toContain('doneIds');
  });

  it('hands a redraft neither what is done nor the old script that tells of it', () => {
    const standing = {
      ...EMPTY_BRIEFING,
      waitingOnYou: [
        { title: 'Call Alan', detail: 'By four', url: null, actions: ['Find his number'] },
        { title: 'Read the plan', detail: null, url: null, actions: [] },
      ],
      spoken: 'Start by ringing Alan.',
    };
    const alan = [{ id: 'a', title: 'Call Alan', detail: 'By four', doneAt: new Date(0) }];
    const task = mergeTask([note], zone, { done: alan, standing });
    expect(task).toContain('Read the plan');
    expect(task).not.toContain('Find his number');
    expect(task).not.toContain('ringing');
  });
});
