/**
 * Reading a `text/event-stream`: bytes in, whole events out. The web app
 * sends each event as `event:`, an optional `id:` and one `data:` line of
 * JSON, and a comment line (`: ping`) to keep the line open.
 */

export interface SseEvent {
  event: string;
  data: string;
  id: string | null;
}

export interface SseParser {
  /** The events completed by this chunk, in order. */
  feed(chunk: string): SseEvent[];
}

export function createSseParser(): SseParser {
  let buffered = '';
  return {
    feed(chunk) {
      buffered += chunk.replace(/\r\n/g, '\n');
      const events: SseEvent[] = [];
      for (;;) {
        const end = buffered.indexOf('\n\n');
        if (end < 0) return events;
        const frame = buffered.slice(0, end);
        buffered = buffered.slice(end + 2);
        let event = 'message';
        let id: string | null = null;
        const data: string[] = [];
        for (const line of frame.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('id:')) id = line.slice(3).trim();
          else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
        }
        // A frame of comments only is the keep-alive: nothing to hand on.
        if (data.length > 0) events.push({ event, data: data.join('\n'), id });
      }
    },
  };
}
