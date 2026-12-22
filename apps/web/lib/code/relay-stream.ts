/**
 * A stream passed on byte for byte until it ends, its reader goes, or
 * nothing at all has come down it for `silenceMs`: the other end may be
 * frozen rather than gone, which a socket never says. `onEnd` runs once,
 * however it ended.
 */
export function relayWhileHeard(
  source: ReadableStream<Uint8Array>,
  silenceMs: number,
  onEnd: () => void
): ReadableStream<Uint8Array> {
  const reader = source.getReader();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    reader.cancel().catch(() => undefined);
    onEnd();
  };
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const finish = () => {
        if (ended) return;
        end();
        controller.close();
      };
      const listen = () => {
        clearTimeout(timer);
        timer = setTimeout(finish, silenceMs);
      };
      listen();
      void (async () => {
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done || ended) break;
            listen();
            controller.enqueue(value);
          }
        } catch {
          // Hung up on; the reader is told the stream is over.
        }
        finish();
      })();
    },
    cancel: end,
  });
}
