/**
 * vendor: MCP Apps (SEP-1865, extension revision 2026-01-26). A card runs
 * inside the host's sandboxed iframe and speaks JSON-RPC 2.0 to the host
 * over postMessage: the `ui/initialize` handshake first, then the host
 * streams the originating tool call's arguments and result in
 * (`ui/notifications/tool-input` / `tool-result`), and the card calls back
 * through the host with `tools/call`, which is how its Send button reaches
 * the app-only confirm tools.
 *
 * why: a hand-rolled client rather than a dependency. A preview card needs
 * five methods of the protocol, and the bundle ships inline inside a
 * `ui://` resource where every kilobyte is weight the MCP response carries.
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

/** invariant: the first text block is the human-readable error when isError. */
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
  /** invariant: the last tool call of this card that answered without an error, until it is reported. */
  private answered: AnsweredCall | null = null;

  constructor(private appName: string) {
    window.addEventListener('message', (event: MessageEvent) => this.receive(event));
  }

  async connect(): Promise<void> {
    const result = await this.request('ui/initialize', {
      appInfo: { name: this.appName, version: '1.0.0' },
      appCapabilities: {},
      protocolVersion: '2026-01-26',
    });
    this.hostContext = asRecord(result.hostContext);
    applyHostContext(this.hostContext);
    this.notify('ui/notifications/initialized', {});
    this.watchSize();
  }

  toolResult(handler: (result: ToolResult) => void): void {
    this.onToolResult.push(handler);
  }

  toolInput(handler: (args: Json) => void): void {
    this.onToolInput.push(handler);
  }

  /**
   * why: `stateKey`, the same key the card remembers its own receipt under
   * (ui.ts's rememberDone), lets the host refuse the call outright when
   * another device already decided this exact card, rather than running a
   * non-idempotent confirm tool a second time.
   */
  async callTool(name: string, args: Json, stateKey?: string): Promise<ToolResult> {
    const result: ToolResult = await this.request('tools/call', {
      name,
      arguments: args,
      ...(stateKey ? { stateKey } : {}),
    });
    // why: kept for the update that follows the decision (updateModelContext):
    // the answer carries the ids and links of what was just made.
    if (!result.isError) this.answered = { tool: name, text: answerText(result.content) };
    return result;
  }

  /**
   * why: the host is told so the receipt is durable across devices instead
   * of living only in this browser's localStorage (ui.ts's rememberDone).
   * Best-effort, same as `updateModelContext`: a host that predates this, or
   * a dropped request, costs cross-device sync, never the decision itself,
   * which already rendered locally the moment this is called.
   */
  reportDecision(stateKey: string, state: DoneState): void {
    if (!stateKey) return;
    this.request('ui/report-decision', { stateKey, state: { ...state } }).catch(() => undefined);
  }

  openLink(url: string): void {
    this.request('ui/open-link', { url }).catch(() => {
      // why: the host refused or predates ui/open-link. A direct open is the
      // only fallback, and a sandbox without allow-popups just no-ops it.
      window.open(url, '_blank', 'noopener');
    });
  }

  /**
   * why: without this the conversation's record stops at "a preview was
   * shown": the send or the discard happened outside the model's view, and
   * its next reply would guess. Best-effort: a host that rejects it loses
   * nothing but fidelity.
   *
   * why: `stateKey`, the same key `reportDecision` uses, lets the host hold
   * off replying until every card from the same reply is decided, so one
   * reply presenting several cards gets one answer, informed by all of
   * them, instead of one answer per card.
   *
   * why: when the decision ran a tool, its answer rides along as a second
   * block (model-context.model.ts), so the model gets the ids and links the
   * next step stands on without each card repeating them in its sentence.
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

    // vendor: in JSON-RPC a message with an id and no method is a response to
    // one of our requests.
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
        // vendor: the params are the CallToolResult itself.
        this.onToolResult.forEach((handler) => handler(params));
        break;
      case 'ui/notifications/host-context-changed':
        this.hostContext = { ...this.hostContext, ...params };
        applyHostContext(this.hostContext);
        break;
      case 'ping':
        if (message.id !== undefined) this.respond(message.id, {});
        break;
      case 'ui/resource-teardown':
        if (message.id !== undefined) this.respond(message.id, {});
        break;
    }
  }

  /**
   * vendor: in an iframe `documentElement.scrollHeight` is at least the
   * viewport height, and the viewport is whatever the host last sized the
   * frame to.
   *
   * why: so the height is measured on BODY, not documentElement. Once a tall
   * card had been rendered the number could never come back down: replacing
   * a form with a two-line receipt left the frame at its old height, a small
   * message floating in a large blank box. `body` is a plain block that
   * wraps its content, so its border-box height shrinks with it.
   */
  private watchSize(): void {
    let last = -1;
    const report = () => {
      const height = Math.ceil(document.body.getBoundingClientRect().height);
      // why: the host resizing the frame resizes the body's containing block,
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
