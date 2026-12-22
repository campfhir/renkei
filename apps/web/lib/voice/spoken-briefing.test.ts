/** The speaker passed from Home to the chat a briefing is talked through in. */

jest.mock('./client', () => ({ voiceClient: {} }));
jest.mock('@/lib/client-logger', () => ({ clientLogger: { warn: jest.fn(), error: jest.fn() } }));

import { SpeechQueue } from './speech-queue';
import { handOverBriefing, releaseBriefing, takeBriefing } from './spoken-briefing';

function handoff(chatId: string) {
  const queue = new SpeechQueue(() => undefined);
  const disposed = jest.spyOn(queue, 'dispose').mockImplementation(() => undefined);
  const words = Promise.resolve({ data: null, error: null });
  return { given: { chatId, queue, words }, disposed };
}

describe('handing the briefing to a chat', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('is taken once, by the chat it was meant for', () => {
    const { given } = handoff('chat-1');
    handOverBriefing(given);
    expect(takeBriefing('chat-2')).toBeNull();
    expect(takeBriefing('chat-1')).toBe(given);
    expect(takeBriefing('chat-1')).toBeNull();
  });

  it('survives the page being taken down and put straight back up', () => {
    const { given, disposed } = handoff('chat-1');
    handOverBriefing(given);
    takeBriefing('chat-1');
    releaseBriefing(given);
    expect(takeBriefing('chat-1')).toBe(given);
    jest.runAllTimers();
    expect(disposed).not.toHaveBeenCalled();
  });

  it('lets the sound go once the page is left', () => {
    const { given, disposed } = handoff('chat-1');
    releaseBriefing(given);
    jest.runAllTimers();
    expect(disposed).toHaveBeenCalledTimes(1);
    expect(takeBriefing('chat-1')).toBeNull();
  });

  it('a second press lets the first one’s sound go', () => {
    const first = handoff('chat-1');
    const second = handoff('chat-2');
    handOverBriefing(first.given);
    handOverBriefing(second.given);
    expect(first.disposed).toHaveBeenCalledTimes(1);
    expect(takeBriefing('chat-2')).toBe(second.given);
  });
});
