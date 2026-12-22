/** The briefing as it is heard: when a script is missing, what stands in for it, and the greeting. */

import { EMPTY_BRIEFING, parseBriefingDocument, type BriefingDocument } from './document';
import {
  GREETING_CHARS,
  greetingSystemPrompt,
  needsScript,
  parseGreeting,
  plainGreeting,
  plainScript,
} from './spoken';

const read = (value: Record<string, unknown>): BriefingDocument => {
  const parsed = parseBriefingDocument(value);
  if (!parsed) throw new Error('not a briefing');
  return parsed;
};
const WRITTEN = read({
  lead: { title: 'Reply to Grace about the budget', why: 'She needs it before noon.' },
  waitingOnYou: [{ title: 'Review the release notes', detail: 'Asked yesterday' }],
  day: [{ start: '09:00', title: 'Stand-up', minutes: 15 }],
});

describe('a script', () => {
  it('is missing only from a briefing with something in it that is to be read aloud', () => {
    expect(needsScript(WRITTEN, true)).toBe(true);
    expect(needsScript(WRITTEN, false)).toBe(false);
    expect(needsScript({ ...WRITTEN, spoken: 'Start with Grace.' }, true)).toBe(false);
    expect(needsScript(EMPTY_BRIEFING, true)).toBe(false);
  });

  it('the model left out is the briefing read as it is written', () => {
    expect(plainScript(WRITTEN)).toBe(
      'First: Reply to Grace about the budget. She needs it before noon. ' +
        'Waiting on you. Review the release notes. Asked yesterday. ' +
        'There is one thing on your calendar.'
    );
  });
});

describe('the greeting', () => {
  const at = new Date('2026-12-22T00:50:00.000Z');

  it('said when the model has none goes by the clock where the person is', () => {
    expect(plainGreeting('Ada', at, 'America/Los_Angeles')).toBe(
      'Good afternoon, Ada. Here is your briefing.'
    );
    expect(plainGreeting(null, at, 'Asia/Tokyo')).toBe('Good morning. Here is your briefing.');
  });

  it('is asked for knowing the time it is now and the time the briefing was written', () => {
    const prompt = greetingSystemPrompt({
      firstName: 'Ada',
      now: at.toISOString(),
      timeZone: 'America/Los_Angeles',
      writtenAt: '2026-12-21T15:30:00.000Z',
    });
    expect(prompt).toContain('For them it is Monday 21 December 2026, 16:50');
    expect(prompt).toContain('written Monday 21 December 2026, 07:30');
  });

  it('is said on one line, and a speech is not a greeting', () => {
    expect(parseGreeting(' Good afternoon, Ada.\nA light one today. ')).toBe(
      'Good afternoon, Ada. A light one today.'
    );
    expect(parseGreeting('  ')).toBeNull();
    expect(parseGreeting('a'.repeat(GREETING_CHARS + 1))).toBeNull();
  });
});
