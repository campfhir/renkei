/**
 * Describing a file in a project's SharePoint folder: its text is read
 * (by OCR for a scan or a picture, where the organization has OCR), the
 * organization's model says what it is — a title, a description, tags,
 * and a value for each of the library's columns the file answers — and
 * that is kept on the project and written to the file's fields in
 * SharePoint. What is asked and what of the answer is kept is
 * file-details.ts's.
 *
 * ADVISORY, NEVER BLOCKING, as a library file's digest is
 * (lib/chat/artifact-digest.ts), and behind the same switch
 * (`artifactDigestEnabled`): while it is off no file's text goes to a
 * model on its own and files stay `pending`. A file is described after
 * the response that added it, or the next time someone who keeps the
 * project's files looks at them. Everything in SharePoint is read and
 * written as that person; the text goes to the model redacted as an
 * upload's is.
 */

import { getDataStore, type ProjectSharePointFileRecord } from '@renkei/db';
import { resolveAgentLlm, type ResolvedLlm } from '@renkei/agent-llm';
import { recordLlmCall } from '@renkei/agents/runs';
import { callMistralOcr, resolveMistralOcrConfig } from '@renkei/connector-mistral-ocr';
import { graphDownload, graphRequest } from '@renkei/connector-microsoft';
import type { AuthedFetch } from '@renkei/delegate-client';
import { extractText } from '@renkei/document-text';
import { asRecord } from '@renkei/guards';
import { getOrgSettings } from '@renkei/settings';
import { digestsEnabled } from '@/lib/chat/artifact-digest';
import { isOcrCandidate } from '@/lib/chat/attachments';
import { createOutboundRedactor } from '@/lib/chat/outbound-redaction';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import { recordDocumentUsage } from '@/lib/usage/document-usage';
import {
  DETAILS_SYSTEM_PROMPT,
  FILE_DETAILS_TOOL,
  columnsPath,
  detailsPrompt,
  detailsToolDef,
  fieldsPath,
  parseDetails,
  writableColumns,
  type DetailsStatus,
  type LibraryColumn,
} from './file-details';
import { sharePointFor } from './sharepoint-folder';

const COMPONENT = 'projects/file-details';
/** How many waiting files one look at a project's files describes. */
export const DESCRIBE_BATCH = 3;
/** A file left `running` this long is taken for dropped and described again. */
const RUNNING_STALE_MS = 10 * 60_000;

type File = ProjectSharePointFileRecord;

/**
 * A file's text: what is written in it, or what OCR reads off a scan or
 * a picture. Null when it has none that can be read here.
 */
async function textOf(file: File, bytes: Uint8Array): Promise<string | null> {
  const extracted = await extractText(bytes, {
    fileName: file.filename,
    contentType: file.contentType,
  });
  if (extracted.ok && extracted.val.text.trim()) return extracted.val.text;
  if (!isOcrCandidate(file.filename, file.contentType)) return null;
  const config = await resolveMistralOcrConfig();
  if (!config.ok) return null;
  const read = await callMistralOcr(config.val, {
    bytes,
    filename: file.filename,
    contentType: file.contentType,
  });
  if (!read.ok) return null;
  await recordDocumentUsage({
    subject: file.addedBy,
    artifactId: null,
    kind: 'ocr',
    pages: read.val.pagesProcessed,
  });
  const text = read.val.pages.map((page) => page.markdown).join('\n\n');
  return text.trim() ? text : null;
}

/** The library's columns the model may fill; none when they cannot be read. */
async function columnsOf(auth: AuthedFetch, driveId: string): Promise<LibraryColumn[]> {
  const listed = await graphRequest(auth, columnsPath(driveId), { lane: 'background' });
  if (!listed.ok) return [];
  const rows = asRecord(listed.val).value;
  return writableColumns(Array.isArray(rows) ? rows : []);
}

/** Write a file's fields in its library; false when SharePoint did not take them. */
export async function writeFields(
  auth: AuthedFetch,
  file: Pick<File, 'driveId' | 'itemId'>,
  fields: Record<string, unknown>
): Promise<boolean> {
  if (Object.keys(fields).length === 0) return true;
  const written = await graphRequest(auth, fieldsPath(file.driveId, file.itemId), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(fields),
    lane: 'background',
  });
  return written.ok;
}

/**
 * Describe one file as `subject`, who can write to the project's
 * folder. `bytes` are the file's when they are already in hand (it was
 * just uploaded); else it is read back from SharePoint. Answers where
 * the file ended; never throws.
 */
export async function describeFile(
  subject: string,
  file: File,
  bytes?: Uint8Array,
  llm?: ResolvedLlm
): Promise<DetailsStatus> {
  const store = getDataStore().projects;
  const end = async (status: DetailsStatus): Promise<DetailsStatus> => {
    await store.setFileDetails(file.projectId, file.id, { status, now: new Date() });
    return status;
  };
  const about = async () => ({
    component: COMPONENT,
    ...(await whoIs(subject)),
    filename: file.filename,
    projectId: file.projectId,
    fileId: file.id,
  });
  try {
    const auth = await sharePointFor(subject, true);
    if (typeof auth === 'string') return end('pending');
    let content = bytes;
    if (!content) {
      const read = await graphDownload(auth, file.driveId, file.itemId, { lane: 'background' });
      // Gone from SharePoint, or too large to read: asking again will not help.
      if (!read.ok)
        return end(
          read.err.cause === 404 || read.err.type === 'CONTENT_TOO_LARGE' ? 'failed' : 'pending'
        );
      content = read.val.bytes;
    }
    const text = await textOf(file, content);
    if (!text) return end('none');

    const model = llm ?? (await organizationModel());
    if (!model) return end('pending');
    const settings = await getOrgSettings();
    const redactor = settings.ok ? createOutboundRedactor(settings.val) : null;
    const columns = await columnsOf(auth, file.driveId);
    const startedAt = Date.now();
    const completion = await model.provider.complete({
      system: DETAILS_SYSTEM_PROMPT,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: detailsPrompt(file, redactor ? redactor.apply(text).text : text, columns),
            },
          ],
        },
      ],
      tools: [detailsToolDef(columns)],
      toolChoice: { name: FILE_DETAILS_TOOL },
      maxTokens: Math.min(model.maxOutputTokens, 2_048),
      ...(model.temperature !== undefined ? { temperature: model.temperature } : {}),
    });
    if (!completion.ok) {
      logger.warn(
        'the model did not say what "{filename}", added to a project by {actor}, is about ({message}); it stays waiting and will be asked about again',
        { ...(await about()), message: completion.err.message ?? completion.err.type }
      );
      return end('pending');
    }
    await recordLlmCall({
      subject: file.addedBy,
      agentId: null,
      purpose: 'project_file_details',
      inputTokens: completion.val.usage.inputTokens,
      outputTokens: completion.val.usage.outputTokens,
      durationMs: Date.now() - startedAt,
      model: { provider: model.providerName, model: model.model, llmModelId: model.modelConfigId },
    });
    const call = completion.val.content.find(
      (block) => block.type === 'tool_use' && block.name === FILE_DETAILS_TOOL
    );
    const described = parseDetails(call?.type === 'tool_use' ? call.input : null, columns);
    if (!described) {
      logger.warn(
        'the model said nothing usable about "{filename}", added to a project by {actor}; the file keeps no description and its SharePoint fields were not written',
        await about()
      );
      return end('failed');
    }
    await store.setFileDetails(file.projectId, file.id, {
      status: 'done',
      details: described.details,
      now: new Date(),
    });
    if (!(await writeFields(auth, file, described.fields))) {
      logger.warn(
        'SharePoint did not take the fields of "{filename}" as {actor}; the project keeps its description and the library’s columns were not written',
        { ...(await about()), fields: Object.keys(described.fields).join(', ') }
      );
    }
    return 'done';
  } catch (error) {
    logger.warn(
      'describing "{filename}" of a project as {actor} crashed ({message}); it stays waiting and will be tried again',
      {
        ...(await about()),
        message: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      }
    );
    return end('pending').catch(() => 'pending');
  }
}

/** The organization's default model; null when it has none to ask. */
async function organizationModel(): Promise<ResolvedLlm | null> {
  try {
    const resolved = await resolveAgentLlm(null);
    return resolved.ok ? resolved.val : null;
  } catch {
    return null;
  }
}

/**
 * Describe the files of a project that still wait for it, a few at a
 * time, as `subject`. `inHand` are the bytes of a file just uploaded,
 * by its id.
 */
export async function describeWaitingFiles(
  subject: string,
  projectId: string,
  inHand: ReadonlyMap<string, Uint8Array> = new Map()
): Promise<void> {
  if (!(await digestsEnabled())) return;
  const store = getDataStore().projects;
  const stale = Date.now() - RUNNING_STALE_MS;
  const waiting = (await store.listSharePointFiles([projectId]))
    .filter(
      (file) =>
        file.detailsStatus === 'pending' ||
        (file.detailsStatus === 'running' && (file.detailsAt?.getTime() ?? 0) < stale)
    )
    // The one just added first.
    .sort((a, b) => Number(inHand.has(b.id)) - Number(inHand.has(a.id)))
    .slice(0, DESCRIBE_BATCH);
  if (waiting.length === 0) return;
  const llm = await organizationModel();
  if (!llm) return;
  for (const file of waiting) {
    if (!(await store.claimFileDetails(file.id, new Date(), new Date(stale)))) continue;
    await describeFile(subject, file, inHand.get(file.id), llm);
  }
}

/**
 * Ask for that after the response: Next's `after()` where a request is
 * being served. The caller never waits on a model.
 */
export function deferDescribe(
  subject: string,
  projectId: string,
  defer: (task: () => Promise<void>) => void,
  inHand?: ReadonlyMap<string, Uint8Array>
): void {
  const task = async () => {
    try {
      await describeWaitingFiles(subject, projectId, inHand);
    } catch (error) {
      logger.warn(
        'the files of a project were not described after {actor} looked at them ({message}); they stay waiting',
        {
          component: COMPONENT,
          ...(await whoIs(subject)),
          projectId,
          message: error instanceof Error ? error.message : String(error),
        }
      );
    }
  };
  try {
    defer(task);
  } catch {
    void task();
  }
}
