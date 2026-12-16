/**
 * invariant: the Renkei CLI keeps one event stream open to the web app (`POST
 * /api/code/local/spaces/[spaceId]/machine`), and while it is open the
 * person's chats in that space have somewhere to work. When the model calls a
 * file or command tool (tools.ts), `callMachine` stores the call, the stream
 * hands it to the CLI, the CLI runs it there and posts the answer
 * (`…/machines/[machineId]/calls/[callId]`), and the turn carries on.
 *
 * why: the turn and the stream may be in different processes, so the call
 * travels as a row: the stream looks for new ones every second, the turn for
 * its answer. In the same process the two wake each other at once (`wake`),
 * so the second is only the fallback.
 *
 * security: a call's input and answer are the chat's content (file text,
 * command output) and sit in the row as ciphertext under the chat's key, for
 * the moments the call is in flight. The transcript keeps them after.
 */

import { getDataStore, type CodeMachineRecord } from '@renkei/db';
import type { McpToolResult } from '@renkei/mcp-client';
import { resolveChatAccess, resolveSpaceAccess } from '@/lib/chat/access';
import type { ContentCipher } from '@/lib/chat/content-crypto';
import { errorResult } from '@/lib/chat/local-tools';

/**
 * invariant: how often a stream says it is still there, and looks for calls
 * it was not woken for.
 */
export const MACHINE_POLL_MS = 1_000;
/** invariant: a machine whose stream has not been seen for this long reads as gone. */
export const MACHINE_SEEN_WITHIN_MS = 45_000;

export interface MachineCallEvent {
  id: string;
  /** invariant: null for a call the space page made itself (files.ts). */
  chatId: string | null;
  tool: string;
  input: Record<string, unknown>;
}

// why: on globalThis, like the turn channels. Next keeps separate module
// graphs for routes and for the turn, and they must find each other.
declare global {
  var __renkeiCodeMachineWakers: Map<string, Set<() => void>> | undefined;
}

function wakers(): Map<string, Set<() => void>> {
  return (globalThis.__renkeiCodeMachineWakers ??= new Map());
}

/** invariant: wakes only whoever waits on this machine or call in this process. */
export function wake(key: string): void {
  for (const listener of wakers().get(key) ?? []) listener();
}

export function onWake(key: string, listener: () => void): () => void {
  const all = wakers();
  const listeners = all.get(key) ?? new Set();
  all.set(key, listeners.add(listener));
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) all.delete(key);
  };
}

function woken(key: string, ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      unsubscribe();
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    const unsubscribe = onWake(key, done);
    signal?.addEventListener('abort', done, { once: true });
  });
}

export interface MachineView {
  label: string;
  root: string;
  sendsQueue: boolean;
}

export function machineView(machine: CodeMachineRecord | null): MachineView | null {
  return machine
    ? { label: machine.label, root: machine.root, sendsQueue: machine.sendsQueue }
    : null;
}

/** invariant: null unless the machine's CLI is connected now. */
export async function connectedMachine(
  spaceId: string,
  subject: string
): Promise<CodeMachineRecord | null> {
  return getDataStore().codeMachines.getForSpace(
    spaceId,
    subject,
    new Date(Date.now() - MACHINE_SEEN_WITHIN_MS)
  );
}

const GONE =
  'The person’s machine is no longer connected, so this did not run. Do not call another ' +
  'code_* tool in this turn; tell the person, and the work carries on when their Renkei CLI is connected again.';

/** invariant: Stop (`signal`) and the deadline both tell the machine to give the call up. */
export async function callMachine(input: {
  machine: CodeMachineRecord;
  /** invariant: null for the space page's own call, sealed under the space's key. */
  chatId: string | null;
  cipher: ContentCipher;
  tool: string;
  input: Record<string, unknown>;
  waitMs: number;
  signal?: AbortSignal;
}): Promise<McpToolResult> {
  const store = getDataStore().codeMachines;
  const sealed = input.cipher.seal(JSON.stringify(input.input));
  if (!sealed.ok) return errorResult('This chat’s key is not available, so the call was not sent.');
  const call = await store.createCall({
    machineId: input.machine.id,
    chatId: input.chatId,
    tool: input.tool,
    input: sealed.val,
  });
  wake(input.machine.id);

  const giveUp = async (text: string) => {
    await store.cancelCall(call.id, new Date());
    wake(input.machine.id);
    return errorResult(text);
  };
  const deadline = Date.now() + input.waitMs;
  for (;;) {
    const row = await store.getCall(call.id);
    // why: the row goes with its machine. No row means the stream closed, or
    // was replaced and the call lost with the old one.
    if (!row) return errorResult(GONE);
    if (row.answeredAt && row.result !== null) {
      await store.deleteCall(call.id);
      const text = input.cipher.open(row.result);
      return { content: [{ type: 'text', text }], isError: row.isError, meta: {} };
    }
    if (input.signal?.aborted) return giveUp('Stopped before the machine answered.');
    if (Date.now() >= deadline) {
      return giveUp(
        (await connectedMachine(input.machine.spaceId, input.machine.subject))
          ? 'The machine did not answer in time; the call was given up.'
          : GONE
      );
    }
    await woken(call.id, Math.min(MACHINE_POLL_MS, deadline - Date.now()), input.signal);
  }
}

/**
 * security: a call travels under its chat's key, which only the chat's owner
 * may open, or under the space's for a call the page made (no chat). Null
 * when the person may not open it, or the key is not available.
 */
export async function callCipher(
  subject: string,
  machine: CodeMachineRecord,
  call: { chatId: string | null }
): Promise<ContentCipher | null> {
  if (call.chatId) {
    const chat = await resolveChatAccess(subject, call.chatId);
    return chat?.role === 'owner' && !chat.cipher.unavailable ? chat.cipher : null;
  }
  const space = await resolveSpaceAccess(subject, machine.spaceId);
  return space && !space.cipher.unavailable ? space.cipher : null;
}

/** invariant: false when the call is not open any more (stopped, or timed out). */
export async function answerMachineCall(input: {
  machine: CodeMachineRecord;
  callId: string;
  cipher: ContentCipher;
  text: string;
  isError: boolean;
}): Promise<boolean> {
  const sealed = input.cipher.seal(input.text);
  if (!sealed.ok) return false;
  const changed = await getDataStore().codeMachines.answerCall({
    id: input.callId,
    machineId: input.machine.id,
    result: sealed.val,
    isError: input.isError,
    now: new Date(),
  });
  if (changed > 0) wake(input.callId);
  return changed > 0;
}
