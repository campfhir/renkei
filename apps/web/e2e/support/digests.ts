/**
 * The organization's file summaries, switched on for a spec: the
 * summary switch, OCR through the sandbox stub's Mistral route, and the
 * stand-in model as the organization's default. All three are
 * organization-wide, written the same by every spec and left on
 * (artifacts.spec.ts; projects.spec.ts for a SharePoint file's details).
 */

import type { APIRequestContext } from '@playwright/test';
import { expect } from '../fixtures';
import { SANDBOX_STUB_URL } from '../constants';
import { createPerson } from './person';
import { addStubModel, removeModel } from './stub-model';

/** The org's default model, the stand-in: one of its kind, left on the roster. */
const DEFAULT_MODEL_LABEL = 'Default stub model (e2e)';

export function field(body: unknown, ...names: string[]): unknown {
  let value = body;
  for (const name of names) {
    value = typeof value === 'object' && value !== null ? Reflect.get(value, name) : undefined;
  }
  return value;
}

/** A file put where the composer or the library's Upload puts it; answers its id. */
export async function upload(
  request: APIRequestContext,
  file: { name: string; type: string; body: string | Buffer },
  home: Record<string, string> = {},
  headers: Record<string, string> = {}
): Promise<string> {
  const query = new URLSearchParams({ filename: file.name, contentType: file.type, ...home });
  const response = await request.put(`/api/chat/attachments?${query.toString()}`, {
    headers: { ...headers, 'content-type': file.type },
    data: Buffer.from(file.body),
  });
  expect(response.status(), await response.text()).toBe(201);
  const id = field(await response.json(), 'attachment', 'id');
  if (typeof id !== 'string') throw new Error(`no attachment id for ${file.name}`);
  return id;
}

/**
 * Summaries on, OCR configured, and the stand-in the org's default model,
 * written the same each time and left on (other tests rely on them side by
 * side; one that makes a default of its own and deletes it leaves the org
 * without one, so this checks on every call). It then proves an upload
 * really is summarized and a scan read — by a person of its own, so no
 * test's library or usage counts the probe — and goes round again if
 * another worker was swapping the default model at that moment (the
 * suite reads settings and the roster afresh: RENKEI_CONFIG_CACHE_TTL_MS).
 * Answers the model's id.
 */
export async function digestsReady(request: APIRequestContext): Promise<string> {
  const operator = await createPerson(request, {
    roles: ['renkei-user', 'renkei-operator'],
    displayName: 'Artifacts operator',
  });
  const headers = operator.headers;
  const settings = await request.put('/api/admin/org-settings', {
    headers,
    data: { artifactDigestEnabled: true },
  });
  expect(settings.ok(), await settings.text()).toBe(true);
  const ocr = await request.put('/api/admin/connectors/mistral-ocr', {
    headers,
    data: {
      endpoint: `${SANDBOX_STUB_URL}/mistral/v1/ocr`,
      model: 'mistral-ocr-4-0',
      apiKey: 'e2e-ocr-key',
      enabled: true,
    },
  });
  expect(ocr.ok(), await ocr.text()).toBe(true);
  let modelId = '';
  await expect(async () => {
    const roster = await request.get('/api/admin/llm-models', { headers });
    const { models }: { models: { id: string; label: string; isDefault: boolean }[] } =
      await roster.json();
    const ours = models.filter((model) => model.label === DEFAULT_MODEL_LABEL);
    const current = ours.find((model) => model.isDefault);
    // A copy left behind when two workers added it at once: never the default,
    // so taking it away moves nothing. (The request context carries the
    // operator's cookie too: signing in set it.)
    for (const stale of ours) if (!stale.isDefault) await removeModel(request, stale.id);
    // Added only when no copy is the default: making another default would
    // move the default under a digest another test is waiting on (the suite
    // reads the roster afresh on every request).
    modelId =
      current?.id ??
      (await addStubModel(request, 'default', {
        label: DEFAULT_MODEL_LABEL,
        isDefault: true,
      }));
    const probe = await upload(
      request,
      { name: 'probe.md', type: 'text/markdown', body: '# Probe\n\nA probe.\n' },
      {},
      headers
    );
    await expect
      .poll(
        async () =>
          field(
            await (await request.get(`/api/chat/artifacts/${probe}`, { headers })).json(),
            'artifact',
            'summary'
          ),
        { timeout: 5_000 }
      )
      .toBe('Stub summary: # Probe');
    const scan = await upload(
      request,
      { name: 'probe.png', type: 'image/png', body: 'probe scan\n' },
      {},
      headers
    );
    const read = await request.post(`/api/chat/artifacts/${scan}/ocr`, { headers, data: {} });
    expect(read.status()).not.toBe(503);
  }).toPass({ timeout: 60_000, intervals: [500] });
  return modelId;
}
