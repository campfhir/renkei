/**
 * The machine's answer to a call it was handed
 * (`…/projects/[projectId]/machine`): the text the model reads, and
 * whether it is an error. Only the person whose machine it is answers,
 * and a call answers once; one given up meanwhile (Stop, its time ran
 * out) is 409, and the CLI drops what it had.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { asRecord, isString } from '@renkei/guards';
import { resolveChatAccess } from '@/lib/chat/access';
import { chatRequestContext, jsonError, readJsonBody } from '@/lib/chat/route-support';
import { answerMachineCall } from '@/lib/code/local/machine';
import { isUuid } from '@/lib/uuid';

/** A tool's answer is bounded by the tool on the machine; this is the wall behind it. */
const TEXT_MAX_CHARS = 400_000;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ machineId: string; callId: string }> }
): Promise<Response> {
  const { machineId, callId } = await params;
  const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!isUuid(machineId) || !isUuid(callId)) return notFound();
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const store = getDataStore().codeMachines;
  const machine = await store.get(machineId);
  if (!machine || machine.subject !== session.subject) return notFound();

  const body = asRecord(await readJsonBody(request));
  if (!isString(body.text)) return jsonError(400, 'text', 'An answer has a text.');
  if (body.text.length > TEXT_MAX_CHARS)
    return jsonError(413, 'too-long', 'The answer is too long.');

  const call = await store.getCall(callId);
  if (!call || call.machineId !== machine.id) return notFound();
  const chat = await resolveChatAccess(session.subject, call.chatId);
  if (chat?.role !== 'owner') return notFound();
  const answered = await answerMachineCall({
    machine,
    callId,
    cipher: chat.cipher,
    text: body.text,
    isError: body.isError === true,
  });
  if (!answered) return jsonError(409, 'not-open', 'That call is not waiting for an answer.');
  return new NextResponse(null, { status: 204 });
}
