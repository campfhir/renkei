/**
 * Text in, audio out. The browser sends one sentence or paragraph at a time
 * (lib/voice/speech-queue.ts cuts a reply as it streams) and plays what
 * comes back in order, so this stays a short, cacheable-nowhere call: no
 * store, streamed straight through from the vendor.
 *
 * Bounded per person and per org (inbound-rate-limit), because every call
 * is billed by the vendor and a runaway page must not be able to spend
 * without limit. The text itself is capped well under any vendor ceiling;
 * the client splits longer replies before asking.
 *
 * The voice asked for is the person's; the language is the reply's, which
 * with language detection on is whatever they were heard speaking. When
 * their voice cannot speak it, one that can stands in for this piece
 * (`voiceForLocale`, from the org's cached catalog), so a reply heard in
 * Japanese is read in Japanese rather than in a British accent.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { parseVoiceId } from '@renkei/user-prefs/prefs';
import { clampRate, normalizeLocale, type SpeechFormat } from '@renkei/voice';
import { getSessionFromRequest } from '@/lib/session';
import { checkInboundLimit } from '@/lib/inbound-rate-limit';
import { voiceForLocale } from '@/lib/voice/catalog';
import { listVoicesCached, resolveVoiceProvider } from '@/lib/voice/config';
import { encodedDurationMs, recordVoiceUsage } from '@/lib/voice/usage';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';
import { isRecord } from '@renkei/guards';

/** A vendor ceiling is far higher; this keeps one request to one breath of audio. */
export const SPEECH_MAX_CHARS = 3_000;

const LIMITS = {
  perClient: { limit: 120, windowMs: 60_000 },
  global: { limit: 2_000, windowMs: 60_000 },
};

export async function POST(request: NextRequest): Promise<Response> {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const verdict = checkInboundLimit(`voice/speech:${session.subject}`, request, LIMITS);
  if (!verdict.allowed) {
    return NextResponse.json(
      { error: 'Too many speech requests; slow down a little.' },
      { status: 429, headers: { 'retry-after': String(verdict.retryAfterSeconds) } }
    );
  }

  const body: unknown = await request.json().catch(() => null);
  if (!isRecord(body)) return NextResponse.json({ error: 'JSON body required' }, { status: 400 });
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text) return NextResponse.json({ error: 'Nothing to say' }, { status: 400 });
  if (text.length > SPEECH_MAX_CHARS) {
    return NextResponse.json(
      { error: `Speech requests are limited to ${SPEECH_MAX_CHARS} characters.` },
      { status: 413 }
    );
  }

  // No voice named is the org's default; one that is named and cannot be a
  // voice is refused, never read in another voice as if it were the one asked.
  const asked = parseVoiceId(body.voice);
  if (asked === null && body.voice !== null && body.voice !== undefined) {
    return NextResponse.json({ error: 'That is not a voice id.' }, { status: 400 });
  }

  const resolved = await resolveVoiceProvider();
  if (!resolved) {
    return NextResponse.json(
      { error: 'Voice is not configured for this organization.' },
      { status: 404 }
    );
  }
  const locale = normalizeLocale(body.locale) ?? resolved.config.defaultLocale;
  // Raw samples, playable from the first chunk, for the piece the person
  // is waiting on (lib/voice/speech-queue.ts); MP3 for the rest.
  const format: SpeechFormat = body.format === 'pcm' ? 'pcm' : 'mp3';
  // A catalog that cannot be read leaves the voice as asked.
  const catalog = await listVoicesCached(resolved);
  const voice = catalog.ok
    ? voiceForLocale(catalog.val, asked, resolved.config.defaultVoice, locale)
    : asked;

  const result = await resolved.provider.synthesize({
    text,
    voice,
    rate: clampRate(body.rate),
    locale,
    format,
    signal: request.signal,
  });
  if (!result.ok) {
    logger.warn(
      '{actor} asked for {chars} characters to be read aloud in {locale}, but {provider} did not synthesize them ({kind}); that piece of the reply was not spoken: {error}',
      {
        component: 'api/voice/speech',
        ...who(session),
        provider: resolved.provider.kind,
        voice: voice ?? resolved.config.defaultVoice,
        locale,
        chars: text.length,
        kind: result.error.kind,
        error: result.error.message,
      }
    );
    const status =
      result.error.kind === 'rate_limit' ? 429 : result.error.kind === 'timeout' ? 504 : 502;
    return NextResponse.json({ error: result.error.message, kind: result.error.kind }, { status });
  }
  // The ledger row (migration 110), written once the audio has gone by:
  // the characters the vendor billed and, from the bytes that reached the
  // person at the encoding's constant bitrate, how long they listened —
  // never the text. A stream the person cut short (Stop) counts what
  // they heard.
  const bitrateKbps = result.val.bitrateKbps ?? 0;
  let bytes = 0;
  let recorded = false;
  const record = () => {
    if (recorded) return;
    recorded = true;
    void recordVoiceUsage({
      subject: session.subject,
      kind: 'speech',
      characters: text.length,
      audioMs: encodedDurationMs(bytes, bitrateKbps),
      provider: resolved.provider.kind,
      voice: voice ?? resolved.config.defaultVoice,
      locale,
    });
  };
  const reader = result.val.body.getReader();
  const metered = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) {
        record();
        controller.close();
        return;
      }
      bytes += value.byteLength;
      controller.enqueue(value);
    },
    cancel(reason) {
      record();
      return reader.cancel(reason);
    },
  });
  return new Response(metered, {
    status: 200,
    headers: {
      'content-type': result.val.contentType,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}
