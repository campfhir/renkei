/**
 * vendor: Mistral Document AI (OCR 4) on Microsoft Foundry bills per page and
 * paginates internally: the caller sends one whole file and gets back one entry
 * per page. So the document-ocr-pipeline batch kind makes one call per source
 * file and never pre-splits into page images.
 *
 * vendor: this targets Mistral's own public OCR contract (`POST /v1/ocr` on
 * api.mistral.ai: `{model, document: {type, ...}}` in, `{pages: [{index,
 * markdown, ...}], usage_info: {pages_processed}}` out). Foundry proxies the
 * model's native API and does not wrap it in the chat-completions shape:
 * Microsoft's guidance says not to append `/v1/chat/completions` to the
 * dashboard's Target URI, and the native `@mistralai/mistralai` SDK works
 * against a Foundry deployment by pointing its `serverURL` at the Azure
 * endpoint. So `config.endpoint` is the Target URI with `/v1/ocr` appended
 * (e.g. `https://<resource>.services.ai.azure.com/v1/ocr`).
 *
 * todo: verify before production use. Foundry's per-model proxying has been
 * known to vary: check the "Sample inference code" tab in the Foundry portal
 * for this deployment and adjust `buildRequestBody`, `parseResponse` and the
 * auth header if it differs. The wire contract is kept to those three spots so
 * a mismatch is a small, local fix.
 *
 * vendor: the Azure-hosted schema rejects Mistral-native-only request fields
 * (e.g. `confidence_scores_granularity`) with a 422 unless the request carries
 * `extra-parameters: pass-through`. `buildRequestBody` sends no such field
 * today; the header is always sent so adding one does not produce that 422.
 */

import { secure } from '@campfhir/bored-logs';
import type { MistralOcrConfig, MistralOcrError, MistralOcrPage, MistralOcrResult } from './types';
import { isRecord } from '@renkei/guards';

const REQUEST_TIMEOUT_MS = 120_000;

/**
 * why: bounded because a successful response's markdown can be sizeable, and
 * the preview is there to show the shape of what Foundry sent back, not the
 * full extracted text.
 */
const DEBUG_BODY_PREVIEW_CHARS = 4_000;

/**
 * why: declared here and not imported from `@campfhir/bored-logs` so this
 * package never constructs a logger of its own. Callers pass their own app's
 * logger, so its adapters (ConsoleAdapter's `maskSecure`, a PostgresAdapter's
 * encryption) are the ones enforcing what `secure()` and `redact()` mean below.
 */
export interface MistralOcrLogger {
  debug(message: string, attrs?: Record<string, unknown>): void;
  /**
   * why: warn, so a failed call reaches the Activity log at the default level
   * and not only under debug.
   */
  warn?(message: string, attrs?: Record<string, unknown>): void;
}

export interface MistralOcrInput {
  bytes: Uint8Array;
  filename: string;
  contentType: string;
}

export interface MistralOcrCallOptions {
  /**
   * security: debug logging shows the request with the API key wrapped in
   * `secure()`, masked to `[secure]` wherever the adapter has `maskSecure` on
   * (every app here sets it from NODE_ENV=production). Document bytes are never
   * logged.
   *
   * why: the response's body preview is not wrapped in `redact()`: the same
   * maskSecure rule would hide it from the console output this option exists to
   * show.
   *
   * invariant: off by default. It shows only with the caller's app logger
   * passed in and the organization's log level set to debug (admin → Settings →
   * Data & logs).
   */
  logger?: MistralOcrLogger;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** vendor: Mistral's OCR API accepts an inline document as a data: URL. */
function dataUrl(bytes: Uint8Array, contentType: string): string {
  return `data:${contentType};base64,${Buffer.from(bytes).toString('base64')}`;
}

/** why: one function for the request builder and the debug log line, so the two cannot disagree. */
function documentTypeFor(input: MistralOcrInput): 'document_url' | 'image_url' {
  const isPdf = input.contentType === 'application/pdf' || /\.pdf$/i.test(input.filename);
  return isPdf ? 'document_url' : 'image_url';
}

function buildRequestBody(
  config: MistralOcrConfig,
  input: MistralOcrInput
): Record<string, unknown> {
  const type = documentTypeFor(input);
  const url = dataUrl(input.bytes, input.contentType);
  return {
    model: config.model,
    document: type === 'document_url' ? { type, document_url: url } : { type, image_url: url },
  };
}

function parseResponse(
  body: unknown
): { ok: true; val: MistralOcrResult } | { ok: false; message: string } {
  if (!isRecord(body) || !Array.isArray(body.pages)) {
    return { ok: false, message: 'answered no pages array' };
  }
  const pages: MistralOcrPage[] = [];
  for (const raw of body.pages) {
    if (!isRecord(raw) || typeof raw.index !== 'number' || typeof raw.markdown !== 'string') {
      return { ok: false, message: 'a page entry was missing index/markdown' };
    }
    pages.push({ index: raw.index, markdown: raw.markdown });
  }
  const usage = isRecord(body.usage_info) ? body.usage_info : {};
  const pagesProcessed =
    typeof usage.pages_processed === 'number' ? usage.pages_processed : pages.length;
  return { ok: true, val: { pages, pagesProcessed } };
}

export async function callMistralOcr(
  config: MistralOcrConfig,
  input: MistralOcrInput,
  options: MistralOcrCallOptions = {}
): Promise<{ ok: true; val: MistralOcrResult } | { ok: false; err: MistralOcrError }> {
  const log = options.logger;
  const component = 'connector-mistral-ocr';
  const documentType = documentTypeFor(input);

  log?.debug('mistral ocr request POST {endpoint}', {
    component,
    endpoint: config.endpoint,
    model: config.model,
    documentType,
    filename: input.filename,
    contentType: input.contentType,
    bytesLength: input.bytes.byteLength,
    // security: secure() is masked to `[secure]` by any adapter with maskSecure
    // on (every app sets that from NODE_ENV=production, baked into every Docker
    // stage). It is the codebase's own mechanism, so the key degrades the way
    // every other secret in these logs does.
    headers: {
      authorization: secure(`Bearer ${config.apiKey}`),
      'content-type': 'application/json',
      'extra-parameters': 'pass-through',
    },
  });

  let response: Response;
  try {
    response = await fetch(config.endpoint, {
      method: 'POST',
      headers: {
        // vendor: most Azure AI Foundry serverless deployments accept a bearer
        // token here; some model-as-a-service resources expect `api-key`
        // instead.
        authorization: `Bearer ${config.apiKey}`,
        'content-type': 'application/json',
        // vendor: tells the Azure gateway to forward request fields it does not
        // recognize to the model instead of rejecting them with a 422.
        'extra-parameters': 'pass-through',
      },
      body: JSON.stringify(buildRequestBody(config, input)),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log?.debug('mistral ocr request failed: {error}', { component, error: message });
    log?.warn?.('mistral ocr request failed: {error}', {
      component,
      error: message,
      filename: input.filename,
    });
    return { ok: false, err: { type: 'unreachable', message } };
  }

  // why: the raw bytes are read once, up front. .json() consumes the body
  // stream and gives no access to it on a parse failure, and the debug log
  // wants the raw shape on every path.
  //
  // why: decoded strictly (fatal: true) and not via response.text(), which
  // silently replaces bad bytes with U+FFFD. A binary or wrongly encoded body
  // is then detected, and an empty preview means the body really was empty.
  const bodyBytes = new Uint8Array(await response.arrayBuffer().catch(() => new ArrayBuffer(0)));
  let bodyText: string;
  try {
    bodyText = new TextDecoder('utf-8', { fatal: true }).decode(bodyBytes);
  } catch {
    bodyText = '';
  }
  log?.debug('mistral ocr response {status}', {
    component,
    status: response.status,
    ok: response.ok,
    bodyBytesLength: bodyBytes.byteLength,
    // why: stringified so an empty or absent body reads as "" and not as a
    // value that failed to render, and embedded braces or newlines cannot be
    // misread as separate attrs in the raw log line.
    bodyPreview: JSON.stringify(bodyText.slice(0, DEBUG_BODY_PREVIEW_CHARS)),
    // why: when there are bytes that did not decode as UTF-8 (bad encoding, or
    // binary), the raw bytes go in so nothing is lost to the failed decode.
    ...(bodyText === '' && bodyBytes.byteLength > 0
      ? { bodyBase64: Buffer.from(bodyBytes).toString('base64').slice(0, DEBUG_BODY_PREVIEW_CHARS) }
      : {}),
  });

  if (!response.ok) {
    const message = bodyText.slice(0, 500);
    log?.warn?.('mistral ocr refused {status}: {error}', {
      component,
      status: response.status,
      error: message,
      filename: input.filename,
    });
    return { ok: false, err: { type: 'refused', status: response.status, message } };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(bodyText);
  } catch {
    // security: not the parser's message. V8 quotes the body in it, and a 200
    // body is the document's text.
    log?.warn?.('mistral ocr answered a response that was not valid JSON', {
      component,
      status: response.status,
      bodyBytesLength: bodyBytes.byteLength,
      filename: input.filename,
    });
    return { ok: false, err: { type: 'malformed', message: 'response was not valid JSON' } };
  }
  const parsed = parseResponse(parsedJson);
  if (!parsed.ok) {
    log?.warn?.('mistral ocr answered an unexpected shape: {error}', {
      component,
      status: response.status,
      error: parsed.message,
      filename: input.filename,
    });
    return { ok: false, err: { type: 'malformed', message: parsed.message } };
  }
  return { ok: true, val: parsed.val };
}

export function describeMistralOcrError(error: MistralOcrError): string {
  switch (error.type) {
    case 'unconfigured':
      return 'The Mistral OCR connector is not configured for this org.';
    case 'unreachable':
      return `Could not reach the Mistral OCR endpoint: ${error.message}`;
    case 'refused':
      return `The Mistral OCR endpoint refused the request (${error.status}): ${str(error.message)}`;
    case 'malformed':
      return `The Mistral OCR endpoint answered an unexpected shape: ${error.message}`;
    default:
      return 'Unknown Mistral OCR error.';
  }
}
