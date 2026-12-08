/**
 * A turn as the terminal shows it: the stream's events in, what to print
 * out. The web app sends a turn two ways (its stream route says why):
 * live deltas when the turn runs in the process the stream reached, and
 * whole snapshots of the turn's rows, re-read every second, when it does
 * not. Both arrive here, sometimes one after the other on a reconnect, so
 * what was already printed is remembered per message and block, and each
 * event prints only what is new.
 *
 * No terminal in here: `take` answers plain items and the caller draws
 * them.
 */

import { asRecord, isRecord, isString } from '@renkei/guards';

export interface PermissionAsk {
  toolUseId: string;
  name: string;
  /** The organization locks this tool: it can be allowed once or denied, never remembered. */
  locked: boolean;
}

export type Printed =
  /** The model's words, as they come: no newline of its own. */
  | { kind: 'text'; text: string }
  | { kind: 'tool'; name: string; summary: string }
  | { kind: 'result'; summary: string; failed: boolean }
  | { kind: 'ask'; ask: PermissionAsk }
  | { kind: 'end'; status: string; error: string | null };

const SUMMARY_CHARS = 120;

const oneLine = (text: string) => {
  const line = text.trim().split('\n')[0] ?? '';
  return line.length > SUMMARY_CHARS ? `${line.slice(0, SUMMARY_CHARS)}…` : line;
};

/** What a tool call is about, in a line: its command, its path, else its input. */
export function toolSummary(input: unknown): string {
  const fields = asRecord(input);
  for (const key of ['command', 'path', 'pattern', 'glob', 'message', 'from', 'action']) {
    if (isString(fields[key]) && fields[key]) return oneLine(fields[key]);
  }
  const text = JSON.stringify(fields);
  return text === '{}' ? '' : oneLine(text);
}

export class Transcript {
  /** Characters printed of each text block, by `messageId:index`. */
  private readonly textShown = new Map<string, number>();
  /** Tool calls and results already printed, by `messageId:index`. */
  private readonly shown = new Set<string>();
  private readonly asked = new Set<string>();
  /** Rows that are not the model's or its tools': the prompt, a nudge, a note. */
  private readonly silent = new Set<string>();
  private ended = false;

  private text(key: string, whole: string): Printed[] {
    const shown = this.textShown.get(key) ?? 0;
    if (whole.length <= shown) return [];
    this.textShown.set(key, whole.length);
    return [{ kind: 'text', text: whole.slice(shown) }];
  }

  private block(messageId: string, index: number, block: unknown, complete: boolean): Printed[] {
    if (!isRecord(block) || this.silent.has(messageId)) return [];
    const key = `${messageId}:${index}`;
    if (block.type === 'text' && isString(block.text)) return this.text(key, block.text);
    if (this.shown.has(key)) return [];
    if (block.type === 'tool_use' && isString(block.name) && complete) {
      this.shown.add(key);
      return [{ kind: 'tool', name: block.name, summary: toolSummary(block.input) }];
    }
    if (block.type === 'tool_result' && isString(block.content)) {
      this.shown.add(key);
      return [{ kind: 'result', summary: oneLine(block.content), failed: block.isError === true }];
    }
    return [];
  }

  private ask(permission: unknown): Printed[] {
    if (!isRecord(permission) || !isString(permission.toolUseId) || !isString(permission.name)) {
      return [];
    }
    if (this.asked.has(permission.toolUseId)) return [];
    this.asked.add(permission.toolUseId);
    return [
      {
        kind: 'ask',
        ask: {
          toolUseId: permission.toolUseId,
          name: permission.name,
          locked: permission.locked === true,
        },
      },
    ];
  }

  private end(status: unknown, error: unknown): Printed[] {
    if (this.ended || !isString(status) || status === 'running') return [];
    this.ended = true;
    return [{ kind: 'end', status, error: isString(error) ? error : null }];
  }

  /** One event of the turn's stream, as parsed JSON. */
  take(event: unknown): Printed[] {
    if (!isRecord(event) || !isString(event.type)) return [];
    const messageId = isString(event.messageId) ? event.messageId : '';
    const index = typeof event.index === 'number' ? event.index : 0;
    switch (event.type) {
      case 'message_start':
        if (event.kind !== 'assistant' && event.kind !== 'tool_results') this.silent.add(messageId);
        return [];
      case 'text_delta': {
        if (!isString(event.text)) return [];
        const key = `${messageId}:${index}`;
        this.textShown.set(key, (this.textShown.get(key) ?? 0) + event.text.length);
        return [{ kind: 'text', text: event.text }];
      }
      case 'block_start':
        // A tool call starts empty and fills as it streams: wait for its stop.
        return this.block(messageId, index, event.block, false);
      case 'block_stop':
        return this.block(messageId, index, event.block, true);
      case 'tool_permission_request':
        return this.ask(event.permission);
      case 'snapshot': {
        const out: Printed[] = [];
        const messages = Array.isArray(event.messages) ? event.messages : [];
        for (const message of messages) {
          if (!isRecord(message) || !isString(message.id) || !Array.isArray(message.blocks))
            continue;
          // The person's own prompt is not echoed back at them, nor the app's notes to the model.
          if (message.kind !== 'assistant' && message.kind !== 'tool_results') continue;
          const complete = message.status !== 'streaming';
          message.blocks.forEach((block, at) => {
            out.push(...this.block(String(message.id), at, block, complete));
          });
        }
        const turn = asRecord(event.turn);
        out.push(...this.ask(turn.pendingPermission));
        out.push(...this.end(turn.status, turn.error));
        return out;
      }
      case 'turn_end':
        return this.end(event.status, event.error);
      default:
        return [];
    }
  }
}
