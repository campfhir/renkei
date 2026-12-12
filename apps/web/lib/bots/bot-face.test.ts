import { botFace, FACE_TONES } from './bot-face';

describe("a bot's face", () => {
  it('shows the first letters of its first two words', () => {
    expect(botFace('a', 'Inbox helper').letters).toBe('IH');
    expect(botFace('a', 'release notes writer').letters).toBe('RN');
  });

  it('shows one letter for a one-word name, and skips punctuation', () => {
    expect(botFace('a', 'Scheduler').letters).toBe('S');
    expect(botFace('a', '(beta) triage').letters).toBe('BT');
  });

  it('shows a question mark for a name with no letters', () => {
    expect(botFace('a', '  ').letters).toBe('?');
  });

  it('keeps one colour for one bot, whatever it is renamed to', () => {
    expect(botFace('agent-1', 'Before').tone).toBe(botFace('agent-1', 'After').tone);
    expect(botFace('agent-1', 'x').tone).toBeLessThan(FACE_TONES);
  });
});
