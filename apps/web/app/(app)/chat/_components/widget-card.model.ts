/**
 * security: nothing here checks who sent a message. The component
 * (widget-card.tsx) checks it came from its own frame before asking what to do
 * about it.
 */

import { recordOrNull } from '@renkei/guards';
import type { ChatBlock, WidgetDecisionState } from '@/lib/chat/views';

export type ToolResultBlock = Extract<ChatBlock, { type: 'tool_result' }>;

/** invariant: the component adds `jsonrpc: '2.0'` as it posts. */
export type Outgoing = Record<string, unknown>;

export const MIN_HEIGHT = 48;
export const MAX_HEIGHT = 2000;
/** invariant: the frame's height before the card has measured itself. */
export const DEFAULT_HEIGHT = 96;

/** invariant: the effects of one message are carried out in order. */
export type HostEffect =
  | { type: 'post'; message: Outgoing }
  /**
   * invariant: the card finished its handshake; a later `resolved` can be
   * pushed to it from now on.
   */
  | { type: 'initialized' }
  /** invariant: request `id` is answered with `toolCallReply`. */
  | {
      type: 'call-tool';
      id: unknown;
      name: string;
      args: Record<string, unknown>;
      stateKey: string | undefined;
    }
  /** why: recorded so a reload or another device shows the receipt. */
  | {
      type: 'report-decision';
      stateKey: string;
      decision: 'confirmed' | 'cancelled';
      state: WidgetDecisionState;
    }
  | { type: 'open-link'; url: string }
  /**
   * invariant: what the person did on the card. The server records it as a
   * note and opens the model's turn on it.
   */
  | { type: 'model-context'; text: string; stateKey: string | undefined }
  | { type: 'resize'; height: number };

export interface HostContext {
  /** invariant: the page's theme when the message arrives, handed to the card at its handshake. */
  theme: 'light' | 'dark';

  toolInput: unknown;

  result: ToolResultBlock;
}

function textContentOf(content: string): { type: string; text: string }[] {
  return content ? [{ type: 'text', text: content }] : [];
}

export function joinedText(content: unknown): string {
  if (!Array.isArray(content)) return '';
  return content
    .flatMap((block) => {
      const entry = recordOrNull(block);
      return entry?.type === 'text' && typeof entry.text === 'string' ? [entry.text] : [];
    })
    .join('\n');
}

/**
 * invariant: a decision recorded for the card (`resolved`) rides inside its
 * structuredContent, where every card reads it on render and shows its receipt
 * instead of live buttons.
 */
export function toolResultNotification(block: ToolResultBlock): Outgoing {
  return {
    method: 'ui/notifications/tool-result',
    params: {
      isError: block.isError === true,
      content: textContentOf(block.content),
      ...('structuredContent' in block
        ? {
            structuredContent: block.resolved
              ? { ...recordOrNull(block.structuredContent), resolved: block.resolved }
              : block.structuredContent,
          }
        : {}),
    },
  };
}

/**
 * why: the decision's content, not the block's identity, so a re-render that
 * leaves the decision as it was posts nothing.
 *
 * invariant: null with no decision.
 */
export function resolvedKeyOf(block: ToolResultBlock): string | null {
  return block.resolved ? JSON.stringify(block.resolved) : null;
}

/** invariant: null leaves the frame's height as it is. */
export function clampHeight(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  return Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, Math.ceil(raw)));
}

/**
 * invariant: a receipt with the sent tick is a confirmation; anything else the
 * card finished on is a cancel.
 */
export function decisionOf(state: Record<string, unknown>): 'confirmed' | 'cancelled' {
  return state.icon === 'sent' ? 'confirmed' : 'cancelled';
}

export function toolCallReply(
  id: unknown,
  answer: { data: { result: unknown } | null; error: string | null }
): Outgoing {
  if (answer.error || !answer.data) {
    return {
      id,
      error: { code: -32000, message: answer.error ?? 'The tool could not be reached.' },
    };
  }
  return { id, result: answer.data.result };
}

/**
 * why: null when there is nothing to tell the model (lib/chat/card-errors.ts):
 * it worked, it was already decided on another device (409, the card shows the
 * receipt), or the server could not be reached at all (a report would not
 * reach it either). The card shows the person the same error itself.
 */
export function toolCallFailure(answer: {
  data: { result: unknown } | null;
  status: number;
  error: string | null;
}): string | null {
  if (answer.status === 409 || answer.status === 0) return null;
  if (answer.error || !answer.data) return answer.error ?? 'The tool could not be reached.';
  const result = recordOrNull(answer.data.result);
  if (result?.isError !== true) return null;
  const text = joinedText(result.content);
  return text || 'The tool answered with an error and said nothing more.';
}

const stringOr = <T>(value: unknown, fallback: T): string | T =>
  typeof value === 'string' ? value : fallback;

/**
 * invariant: anything that is not JSON-RPC 2.0, a method this host does not
 * speak, or a request that needs an answer but carries no id, does nothing.
 */
export function hostEffects(message: unknown, context: HostContext): HostEffect[] {
  const rpc = recordOrNull(message);
  if (rpc?.jsonrpc !== '2.0') return [];
  // invariant: any id the card sent is echoed back as it came; only a missing
  // one means no answer is owed.
  const id = rpc.id;
  const params = recordOrNull(rpc.params);

  switch (rpc.method) {
    case 'ui/initialize':
      if (id === undefined) return [];
      return [{ type: 'post', message: { id, result: { hostContext: { theme: context.theme } } } }];
    case 'ui/notifications/initialized':
      return [
        { type: 'initialized' },
        {
          type: 'post',
          message: {
            method: 'ui/notifications/tool-input',
            params: { arguments: context.toolInput ?? {} },
          },
        },
        { type: 'post', message: toolResultNotification(context.result) },
      ];
    case 'tools/call':
      if (id === undefined) return [];
      return [
        {
          type: 'call-tool',
          id,
          name: stringOr(params?.name, ''),
          args: recordOrNull(params?.arguments) ?? {},
          stateKey: stringOr(params?.stateKey, undefined),
        },
      ];
    case 'ui/report-decision': {
      if (id === undefined) return [];
      const reply: HostEffect = { type: 'post', message: { id, result: {} } };
      const stateKey = stringOr(params?.stateKey, '');
      const state = recordOrNull(params?.state);
      // why: best-effort, same as ui/update-model-context: a dropped request
      // costs cross-device sync, never the decision itself, which the card
      // already rendered locally before sending this.
      if (!stateKey || !state) return [reply];
      return [
        reply,
        {
          type: 'report-decision',
          stateKey,
          decision: decisionOf(state),
          // why: the server checks the receipt's shape before it records it
          // (widget/decision/route.ts); the host passes it on as sent.
          // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
          state: state as unknown as WidgetDecisionState,
        },
      ];
    }
    case 'ui/open-link': {
      if (id === undefined) return [];
      const url = stringOr(params?.url, '');
      const reply: HostEffect = { type: 'post', message: { id, result: {} } };
      return url ? [reply, { type: 'open-link', url }] : [reply];
    }
    case 'ui/update-model-context': {
      if (id === undefined) return [];
      const reply: HostEffect = { type: 'post', message: { id, result: {} } };
      const text = joinedText(params?.content);
      // why: a card that said nothing has nothing for the model.
      if (!text) return [reply];
      return [
        reply,
        { type: 'model-context', text, stateKey: stringOr(params?.stateKey, undefined) },
      ];
    }
    case 'ui/notifications/size-changed': {
      const height = clampHeight(params?.height);
      return height === null ? [] : [{ type: 'resize', height }];
    }
    default:
      return [];
  }
}
