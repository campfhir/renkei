/**
 * What a tool call's answer becomes, without running anything: the
 * result block the model reads, the files and tools a result hands back
 * in its `_meta`, and the order a round's calls run in. Pure; the round
 * that runs them is turn-tool-round.ts.
 */
import { parseArtifactSource } from './artifact-source';
import { isChartResultTool } from '@/lib/mockups/chart';
import type { LlmContentBlock, LlmToolDef } from '@renkei/agent-llm';
import { isRecord } from '@renkei/guards';
import type { McpToolResult } from '@renkei/mcp-client';
import { parseDigest } from './artifact-digest-input';
import { PROMPT_FILE_MAX_BYTES } from './attachments';
import { clip } from './turn-run';
import type { ArtifactFile, TurnLimits } from './turn-runner';

const IMAGE_MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

const EXTENSION_BY_MEDIA_TYPE: Record<string, string> = {
  'application/pdf': '.pdf',
  'image/png': '.png',
  'image/svg+xml': '.svg',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/tiff': '.tiff',
  'text/plain': '.txt',
  'text/csv': '.csv',
  'text/tab-separated-values': '.tsv',
  'text/markdown': '.md',
  'text/html': '.html',
  'application/json': '.json',
  'application/xml': '.xml',
  'application/yaml': '.yaml',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
};

/** One well-formed entry of a tool's `_meta.renkeiDocuments`. */
interface MetaDocument {
  /** The entry as the tool sent it, for the fields only one reader wants (the digest). */
  entry: Record<string, unknown>;
  mediaType: string;
  dataBase64: string;
  title: string | null;
}

/**
 * The files a tool handed back in `_meta.renkeiDocuments`: every entry with
 * a media type and some data, in the tool's order; anything else skipped.
 */
function documentsOfMeta(meta: Record<string, unknown>): MetaDocument[] {
  const raw = meta.renkeiDocuments;
  if (!Array.isArray(raw)) return [];
  const out: MetaDocument[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const { mediaType, dataBase64, title } = entry;
    if (typeof mediaType !== 'string' || typeof dataBase64 !== 'string' || !dataBase64) continue;
    out.push({ entry, mediaType, dataBase64, title: typeof title === 'string' ? title : null });
  }
  return out;
}

/**
 * Every file a tool handed back in `_meta.renkeiDocuments`, for keeping —
 * unlike `attachmentBlocksOfMeta`, which picks what the model gets to see
 * under the turn's budget. A file without a title is named after the tool.
 */
export function artifactsOfMeta(
  meta: Record<string, unknown>,
  toolName: string,
  ordinal: number
): ArtifactFile[] {
  return documentsOfMeta(meta).map((document, index) => {
    const title = document.title?.trim() ? document.title : null;
    const extension = EXTENSION_BY_MEDIA_TYPE[document.mediaType] ?? '';
    return {
      filename: title ?? `${toolName}-${ordinal}-${index + 1}${extension}`,
      mediaType: document.mediaType,
      dataBase64: document.dataBase64,
      digest: parseDigest(document.entry),
      source: parseArtifactSource(document.entry.source),
    };
  });
}

/**
 * Tool schemas a discovery tool (tool-discovery.ts's find_tools) handed
 * back via `_meta.discoveredTools` — new tools the model may call for the
 * rest of this turn, folded into the active tool set (turn-run.ts's
 * activate) rather than offered on every turn from the start.
 */
export function discoveredToolsOfMeta(meta: Record<string, unknown>): LlmToolDef[] {
  const raw = meta.discoveredTools;
  if (!Array.isArray(raw)) return [];
  const out: LlmToolDef[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const { name, description, inputSchema } = entry;
    if (typeof name !== 'string' || typeof description !== 'string') continue;
    if (!isRecord(inputSchema)) continue;
    out.push({ name, description, inputSchema: { ...inputSchema } });
  }
  return out;
}

/**
 * Document/image blocks a tool handed back in `_meta.renkeiDocuments` —
 * the agents engine's rule, under the chat's smaller budget. A tool that
 * sets `renkeiDocumentsShown: false` keeps its files (artifactsOfMeta
 * still sees them) without the model reading them back: the file the
 * model itself just wrote is the case, and re-reading it on every later
 * turn would be tokens for nothing.
 */
export function attachmentBlocksOfMeta(
  meta: Record<string, unknown>,
  budget: { blocks: number; base64Chars: number },
  limits: TurnLimits
): LlmContentBlock[] {
  if (meta.renkeiDocumentsShown === false) return [];
  const out: LlmContentBlock[] = [];
  for (const { mediaType, dataBase64, title } of documentsOfMeta(meta)) {
    if (Buffer.byteLength(dataBase64, 'base64') > PROMPT_FILE_MAX_BYTES) continue;
    if (budget.blocks >= limits.attachmentMaxBlocks) break;
    if (budget.base64Chars + dataBase64.length > limits.attachmentMaxBase64Chars) continue;
    if (mediaType === 'application/pdf') {
      out.push({ type: 'document', mediaType, dataBase64, ...(title ? { title } : {}) });
    } else if (IMAGE_MEDIA_TYPES.has(mediaType)) {
      out.push({ type: 'image', mediaType, dataBase64 });
    } else {
      continue;
    }
    budget.blocks += 1;
    budget.base64Chars += dataBase64.length;
  }
  return out;
}

/**
 * The order a round's tool calls run in: each inner array runs at once,
 * the arrays one after another. Consecutive read-only calls share an
 * array, cut at `width`; so do consecutive calls the caller says are
 * independent of each other though they act (`isConcurrent`: several
 * sub-agents started in one reply), in an array of their own kind, never
 * mixed with the reads around them. Every other call — anything that
 * acts, or that the caller could not vouch for — gets an array of its
 * own, so its effect is complete before the next call that might read
 * it. The
 * model's order is kept within and across arrays, so results can be
 * assembled in the order the calls were made whatever order they finish.
 */
export function toolGroups<T>(
  uses: readonly T[],
  isReadOnly: (use: T) => boolean,
  width: number,
  isConcurrent: (use: T) => boolean = () => false
): T[][] {
  const groups: T[][] = [];
  let run: T[] = [];
  let runKind: 'read' | 'concurrent' | null = null;
  const flush = () => {
    if (run.length > 0) groups.push(run);
    run = [];
    runKind = null;
  };
  for (const use of uses) {
    const kind =
      width <= 1 ? null : isReadOnly(use) ? 'read' : isConcurrent(use) ? 'concurrent' : null;
    if (kind === null) {
      flush();
      groups.push([use]);
      continue;
    }
    if (kind !== runKind || run.length >= width) flush();
    run.push(use);
    runKind = kind;
  }
  flush();
  return groups;
}

export function textOfResult(result: McpToolResult): string {
  return result.content
    .flatMap((block) => (typeof block.text === 'string' ? [block.text] : []))
    .join('\n');
}

/** How one call went, for its result block. */
export interface ToolResultOf {
  toolUseId: string;
  name: string;
  outcome: McpToolResult;
  /** The widget the tool declared (tools/list's `_meta.ui.resourceUri`), if any. */
  uiResourceUri: string | undefined;
  /** How long it ran; null for a call that was refused and never ran. */
  durationMs: number | null;
}

/**
 * The tool_result block the model reads for one call. Its text is clipped
 * to `maxChars`, and an empty answer still says something.
 */
export function toolResultBlock(call: ToolResultOf, maxChars: number): LlmContentBlock {
  const { outcome, uiResourceUri } = call;
  const text = textOfResult(outcome);
  return {
    type: 'tool_result',
    toolUseId: call.toolUseId,
    content: clip(text || (outcome.isError ? 'The tool failed.' : '(no output)'), maxChars),
    ...(outcome.isError ? { isError: true } : {}),
    // A call whose tool declared a widget gets that binding stamped on its
    // result whether or not the call itself errored — the card template
    // renders its own error state from `structuredContent`/`isError`
    // (issue-preview.ts and friends), as an external MCP Apps host would.
    ...(uiResourceUri ? { uiResourceUri } : {}),
    // Kept for a card to draw from: a widget's data, or the chart a tool
    // fetched the rows for (lib/mockups/chart.ts).
    ...((uiResourceUri || isChartResultTool(call.name)) && 'structuredContent' in outcome
      ? { structuredContent: outcome.structuredContent }
      : {}),
    ...(call.durationMs === null ? {} : { durationMs: call.durationMs }),
  };
}
