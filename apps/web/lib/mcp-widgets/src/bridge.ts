/**
 * Widget-side MCP Apps bridge (SEP-1865, extension revision 2026-01-26).
 *
 * A preview card runs inside the host's sandboxed iframe and speaks JSON-RPC
 * 2.0 to the host over postMessage: `ui/initialize` handshake first, then the
 * host streams the originating tool call's arguments and result in
 * (`ui/notifications/tool-input` / `tool-result`), and the card calls back
 * through the host with `tools/call` — that is how its Send button reaches
 * the app-only confirm tools. This is deliberately a minimal hand-rolled
 * client rather than a dependency: the protocol surface a preview card needs
 * is five methods, and the bundle ships inline inside a `ui://` resource
 * where every kilobyte is weight the MCP response carries.
 */

import type { DoneState } from './ui';
import { asRecord } from '@renkei/guards';
import { answerText, modelContextBlocks, type AnsweredCall } from './model-context.model';

type Json = Record<string, unknown>;

export interface HostContext {
  theme?: 'light' | 'dark';
  styles?: { variables?: Record<string, string>; css?: { fonts?: string } };
  [key: string]: unknown;
}

export interface ToolResult {
  isError?: boolean;
  structuredContent?: unknown;
  content?: Array<{ type: string; text?: string }>;
}

interface Pending {
  resolve: (value: Json) => void;
  reject: (error: Error) => void;
}

/** Press the card's confirm or its cancel; whether the action went through. */
export type Decide = (decision: 'confirm' | 'cancel') => Promise<boolean>;

/**
 * The live footer's press (ui.ts's cardActions), for a host that decides
 * several cards on one word from the person ("Approve all"): the host asks
 * with `renkei/decide`, and the card runs the same action its own button
 * does — the edits on it, its checks and its receipt included.
 */
let decide: Decide | null = null;
let announce: (() => void) | null = null;

/** The card drew buttons that decide it: tell the host it can be asked. */
export function offerDecision(press: Decide): void {
  decide = press;
  announce?.();
}

/** First text block of a tool result — the human-readable error when isError. */
export function resultText(result: ToolResult): string {
  const block = (result.content ?? []).find((entry) => entry.type === 'text');
  return block?.text ?? '';
}

export class WidgetBridge {
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private onToolResult: Array<(result: ToolResult) => void> = [];
  private onToolInput: Array<(args: Json) => void> = [];
  hostContext: HostContext = {};
  /** The last tool call of this card that answered without an error, until it is reported. */
  private answered: AnsweredCall | null = null;

  constructor(private appName: string) {
    window.addEventListener('message', (event: MessageEvent) => this.receive(event));
  }

  /** Handshake; resolves once the host has answered `ui/initialize`. */
  async connect(): Promise<void> {
    const result = await this.request('ui/initialize', {
      appInfo: { name: this.appName, version: '1.0.0' },
      appCapabilities: {},
      protocolVersion: '2026-01-26',
    });
    this.hostContext = asRecord(result.hostContext);
    applyHostContext(this.hostContext);
    this.notify('ui/notifications/initialized', {});
    announce = () => this.notify('renkei/notifications/decidable', {});
    if (decide) announce();
    this.watchSize();
  }

  toolResult(handler: (result: ToolResult) => void): void {
    this.onToolResult.push(handler);
  }

  toolInput(handler: (args: Json) => void): void {
    this.onToolInput.push(handler);
  }

  /**
   * Call a tool on the MCP server, through the host. `stateKey` — the same
   * key the card remembers its own receipt under (ui.ts's rememberDone) —
   * lets the host refuse the call outright when another device already
   * decided this exact card, rather than running a non-idempotent confirm
   * tool a second time.
   */
  async callTool(name: string, args: Json, stateKey?: string): Promise<ToolResult> {
    const result: ToolResult = await this.request('tools/call', {
      name,
      arguments: args,
      ...(stateKey ? { stateKey } : {}),
    });
    // Kept for the update that follows the decision (updateModelContext):
    // the answer carries the ids and links of what was just made.
    if (!result.isError) this.answered = { tool: name, text: answerText(result.content) };
    return result;
  }

  /**
   * Tell the host the card is done — Confirm or Cancel, whichever the user
   * picked — so the receipt is durable across devices instead of living
   * only in this browser's localStorage (ui.ts's rememberDone). Best-effort,
   * same as `updateModelContext`: a host that predates this, or a dropped
   * request, costs cross-device sync, never the decision itself, which
   * already rendered locally the moment this is called.
   */
  reportDecision(stateKey: string, state: DoneState): void {
    if (!stateKey) return;
    this.request('ui/report-decision', { stateKey, state: { ...state } }).catch(() => undefined);
  }

  /** Open an external URL through the host (new tab / system browser). */
  openLink(url: string): void {
    this.request('ui/open-link', { url }).catch(() => {
      // Host refused or predates ui/open-link — a direct open is the only
      // fallback, and a sandbox without allow-popups just no-ops it.
      window.open(url, '_blank', 'noopener');
    });
  }

  /**
   * Tell the model what the user did in the card. Without this the
   * conversation's record stops at "a preview was shown" — the send or the
   * discard happened outside the model's view, and its next reply would
   * guess. Best-effort: a host that rejects it loses nothing but fidelity.
   *
   * `stateKey` — the same key `reportDecision` uses — lets the host hold
   * off replying until every card from the same reply is decided, so one
   * reply presenting several cards gets one answer, informed by all of
   * them, instead of one answer per card.
   *
   * When the decision ran a tool, its answer rides along as a second
   * block (model-context.model.ts): the card shows the person a receipt,
   * and the model gets the ids and links the next step stands on, without
   * each card having to repeat them in its own sentence.
   */
  updateModelContext(text: string, stateKey?: string): void {
    const content = modelContextBlocks(text, this.answered);
    this.answered = null;
    this.request('ui/update-model-context', {
      content,
      ...(stateKey ? { stateKey } : {}),
    }).catch(() => undefined);
  }

  private request(method: string, params: Json): Promise<Json> {
    const id = this.nextId++;
    const promise = new Promise<Json>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
    });
    // To the page that framed this card, whatever its origin: the frame is
    // sandboxed without `allow-same-origin`, so it has no origin of its own
    // to name and cannot learn the page's in every browser, and the page
    // takes a message only from this frame's own window (widget-card.tsx).
    // What the scan reads as a secret is a tool's name.
    // codeql[js/cross-window-information-leak]
    window.parent.postMessage({ jsonrpc: '2.0', id, method, params }, '*');
    return promise;
  }

  private notify(method: string, params: Json): void {
    window.parent.postMessage({ jsonrpc: '2.0', method, params }, '*');
  }

  private respond(id: unknown, result: Json): void {
    window.parent.postMessage({ jsonrpc: '2.0', id, result }, '*');
  }

  private receive(event: MessageEvent): void {
    const message = asRecord(event.data);
    if (message.jsonrpc !== '2.0') return;

    // A response to one of our requests.
    if (message.id !== undefined && !('method' in message)) {
      const waiting = this.pending.get(Number(message.id));
      if (!waiting) return;
      this.pending.delete(Number(message.id));
      if ('error' in message) {
        const error = asRecord(message.error);
        waiting.reject(new Error(typeof error.message === 'string' ? error.message : 'Host error'));
      } else {
        waiting.resolve(asRecord(message.result));
      }
      return;
    }

    const params = asRecord(message.params);
    switch (message.method) {
      case 'ui/notifications/tool-input':
        this.onToolInput.forEach((handler) => handler(asRecord(params.arguments)));
        break;
      case 'ui/notifications/tool-result':
        // Params ARE the CallToolResult.
        this.onToolResult.forEach((handler) => handler(params));
        break;
      case 'ui/notifications/host-context-changed':
        this.hostContext = { ...this.hostContext, ...params };
        applyHostContext(this.hostContext);
        break;
      case 'ping':
        if (message.id !== undefined) this.respond(message.id, {});
        break;
      case 'renkei/decide': {
        // Answered once the press has run its course, so the host can
        // take the next card only after this one has said what it did.
        const id = message.id;
        if (id === undefined) break;
        const pressed = decide?.(params.decision === 'cancel' ? 'cancel' : 'confirm');
        void (pressed ?? Promise.resolve(false)).then((done) => this.respond(id, { done }));
        break;
      }
      case 'ui/resource-teardown':
        if (message.id !== undefined) this.respond(message.id, {});
        break;
    }
  }

  /**
   * Report content height so the host sizes the iframe to the card.
   *
   * Measured on BODY, not documentElement. In an iframe
   * `documentElement.scrollHeight` is at least the viewport height, and the
   * viewport is whatever the host last sized the frame to — so once a tall
   * card had been rendered the number could never come back down. Replacing
   * a form with a two-line receipt left the frame at its old height and the
   * card became a small message floating in a large blank box.
   *
   * `body` is a plain block that wraps its content, so its border-box
   * height shrinks with it.
   */
  private watchSize(): void {
    let last = -1;
    const report = () => {
      const height = Math.ceil(document.body.getBoundingClientRect().height);
      // The host resizing the frame resizes the body's containing block,
      // which fires the observer again. Reporting only real changes stops
      // that from becoming a loop.
      if (height === last) return;
      last = height;
      this.notify('ui/notifications/size-changed', { height });
    };
    new ResizeObserver(report).observe(document.body);
    report();
  }
}

/** Host theme + style variables onto the document, re-applied on change. */
function applyHostContext(context: HostContext): void {
  if (context.theme === 'dark' || context.theme === 'light') {
    document.documentElement.dataset.theme = context.theme;
  }
  const variables = context.styles?.variables ?? {};
  for (const [key, value] of Object.entries(variables)) {
    if (key.startsWith('--') && typeof value === 'string') {
      document.documentElement.style.setProperty(key, value);
    }
  }
}
