import { relayWhileHeard } from './relay-stream';

const bytes = (text: string) => new TextEncoder().encode(text);

describe('relayWhileHeard', () => {
  it('passes everything on, and says once that it ended', async () => {
    const onEnd = jest.fn();
    const source = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes('a'));
        controller.enqueue(bytes('b'));
        controller.close();
      },
    });
    expect(await new Response(relayWhileHeard(source, 1_000, onEnd)).text()).toBe('ab');
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('ends a stream that has gone silent, and lets go of its source', async () => {
    const cancelled = jest.fn();
    const onEnd = jest.fn();
    const source = new ReadableStream<Uint8Array>({
      start: (controller) => controller.enqueue(bytes('a')),
      cancel: cancelled,
    });
    expect(await new Response(relayWhileHeard(source, 20, onEnd)).text()).toBe('a');
    expect(cancelled).toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('a reader that goes takes the source with it', async () => {
    const cancelled = jest.fn();
    const onEnd = jest.fn();
    const relayed = relayWhileHeard(
      new ReadableStream<Uint8Array>({ cancel: cancelled }),
      1_000,
      onEnd
    );
    await relayed.cancel();
    expect(cancelled).toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('a source that breaks ends the stream rather than failing it', async () => {
    const source = new ReadableStream<Uint8Array>({
      start: (controller) => controller.error(new Error('gone')),
    });
    expect(await new Response(relayWhileHeard(source, 1_000, () => undefined)).text()).toBe('');
  });
});
