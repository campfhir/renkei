/**
 * The embedding queue's handlers (Decision #20) — every network call to the
 * org-configured embeddings endpoint the platform makes at ingest time
 * happens here, in the embedding worker process, and nowhere else.
 *
 * Payload shapes are documented in enqueue.ts, the producer side.
 *
 * Failure policy inverts the old inline convention on purpose. Inline,
 * webex-capture logged-and-continued on embed failure because a throw would
 * re-run the whole interactive event and duplicate its side effects (posted
 * replies, created cards). Here the interactive side effects already
 * happened in the interactive queue; these jobs own only idempotent index writes
 * (chunk upserts, deletes, a keyed jsonb update), so throwing into the
 * retry/backoff/dead-letter path is finally safe — and an embeddings
 * endpoint outage heals by retry instead of silently dropping documents.
 */

import { getDataStore } from '@renkei/db';
import { contentEncryptionKey, decryptContent, isEncryptedContent } from '@renkei/crypto';
import {
  resolveEmbeddingProvider,
  ingestObjectChunks,
  deleteObjectChunks,
  deleteStaleScopeChunks,
  searchKnowledge,
} from '@renkei/knowledge';
import { graphDownload } from '@renkei/connector-microsoft';
import { extractText } from '@renkei/document-text';
import { resolveMicrosoftAccess } from './microsoft-access';
import { sanitizeEmailForTenant } from '@renkei/email-sanitizer';
import type { MessageOverride, RawEmail } from '@renkei/email-sanitizer';
import { createWebexUserAccessVerifier, WebexClient } from '@renkei/connector-webex';
import type { EventHandler } from '../handlers';
import { resolveLinkedWebexUserAccess } from './webex-linked-user';
import { logger } from '../logger';
import { whoHas } from '../log-actor';
import { isRecord } from '@renkei/guards';

const COMPONENT = 'knowledge/ingest';

/** Graph's drive types for a person's own drive; a library's is `documentLibrary`. */
function isOneDrive(driveType: string): boolean {
  return driveType === 'personal' || driveType === 'business';
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function payloadOf(event: { payload: unknown }): Record<string, unknown> {
  return isRecord(event.payload) ? event.payload : {};
}

function required(payload: Record<string, unknown>, key: string): string {
  const value = str(payload[key]);
  // A malformed payload can only come from our own producer — retrying
  // cannot fix it, but the dead-letter row's last_error will say what broke.
  if (!value) throw new Error(`knowledge event payload is missing '${key}'`);
  return value;
}

/**
 * A payload field the producer encrypted at rest (enqueue.ts's
 * CONTENT_FIELDS), decrypted right before use. Strict: a non-empty value
 * that is not an envelope throws, like a missing/bad key does — retry
 * cannot fix any of them, and the dead-letter row's last_error says
 * exactly what broke.
 */
function decryptedField(value: unknown, label: string): string {
  const text = str(value);
  if (!text) return text;
  if (!isEncryptedContent(text)) {
    throw new Error(`payload '${label}' is not encrypted — plaintext payloads are not accepted`);
  }
  const keyResult = contentEncryptionKey();
  if (!keyResult.ok) {
    throw new Error(`cannot decrypt payload '${label}': ${keyResult.err.message}`);
  }
  const opened = decryptContent(text, keyResult.val);
  if (!opened.ok) {
    throw new Error(`cannot decrypt payload '${label}': wrong key or corrupt envelope`);
  }
  return opened.val;
}

/** The failure kind and, when the layer below said more, its words — a dead-letter row is read cold. */
function ingestFailure(error: { type: string; message?: string }): string {
  return error.message ? `${error.type} (${error.message})` : error.type;
}

function chunkingOf(payload: Record<string, unknown>): { maxChars?: number; overlap?: number } {
  const chunking = isRecord(payload.chunking) ? payload.chunking : {};
  return {
    maxChars: typeof chunking.maxChars === 'number' ? chunking.maxChars : undefined,
    overlap: typeof chunking.overlap === 'number' ? chunking.overlap : undefined,
  };
}

/**
 * Rebuild the RawEmail from the jsonb payload field by field. The payload
 * was written by our own producer from an already-validated Graph item, but
 * jsonb round-trips as `unknown` and the repo (rightly) bans asserting it
 * back — reconstruction keeps the shape honest.
 */
function rawEmailOfPayload(raw: Record<string, unknown>): RawEmail {
  const body = isRecord(raw.body) ? raw.body : {};
  return {
    subject: str(raw.subject),
    fromName: str(raw.fromName),
    fromAddress: str(raw.fromAddress),
    senderAddress: str(raw.senderAddress) || undefined,
    replyToAddress: str(raw.replyToAddress) || undefined,
    messageId: str(raw.messageId) || undefined,
    receivedAt: str(raw.receivedAt),
    body: {
      content: str(body.content),
      contentType: str(body.contentType) === 'html' ? 'html' : 'text',
    },
  };
}

/**
 * `payload.raw`: an encrypted JSON string, and nothing else — see
 * decryptedField.
 *
 * The three failure modes get distinct messages on purpose. A truly absent
 * key and a present-but-wrong-shape one used to both surface as "missing
 * 'raw'", which reads as an enqueue bug — but the wrong-shape case is
 * usually a stale producer (a worker instance still on the pre-encryption
 * build during a rolling deploy) enqueueing the RawEmail as a plain object
 * instead of the encrypted envelope this reader requires. Naming that case
 * explicitly points an operator at the right half of the fleet instead of
 * the queue row.
 */
function rawRecordOfPayload(value: unknown): Record<string, unknown> {
  if (value === undefined || value === '') {
    throw new Error("knowledge event payload is missing 'raw'");
  }
  if (typeof value !== 'string') {
    throw new Error(
      `knowledge event payload 'raw' must be an encrypted string, got ${typeof value} — ` +
        'likely enqueued by a producer build that predates raw-content encryption'
    );
  }
  const parsed: unknown = JSON.parse(decryptedField(value, 'raw'));
  if (!isRecord(parsed)) {
    throw new Error("knowledge event payload 'raw' did not decode to an object");
  }
  return parsed;
}

function overrideOfPayload(value: unknown): MessageOverride | undefined {
  if (!isRecord(value)) return undefined;
  const action = str(value.action);
  if (action !== 'exclude' && action !== 'reclassify') return undefined;
  const category = str(value.category);
  return {
    action,
    category:
      category === 'human' || category === 'system_notification' || category === 'marketing'
        ? category
        : undefined,
    senderKey: str(value.senderKey) || undefined,
  };
}

/** `knowledge/ingest.object` — chunk, embed and upsert one source object. */
export function createKnowledgeIngestObjectHandler(): EventHandler {
  return async (event) => {
    const payload = payloadOf(event);
    const provider = required(payload, 'provider');
    const refId = required(payload, 'refId');

    const embedder = await resolveEmbeddingProvider();
    if (!embedder) {
      // The provider was configured when this event was enqueued and is gone
      // now — the org turned knowledge off. Never an error (embeddings.ts
      // contract); the index just stops growing.
      logger.info(
        'the knowledge layer is off for this org; the queued ingest of {provider} object {refId} was dropped',
        {
          component: COMPONENT,
          provider,
          refId,
        }
      );
      return;
    }

    const ingested = await ingestObjectChunks(
      embedder,
      {
        provider,
        refId,
        content: decryptedField(payload.content, 'content'),
        metadata: isRecord(payload.metadata) ? payload.metadata : {},
        sourceAt: str(payload.sourceAt) || null,
      },
      chunkingOf(payload)
    );
    if (!ingested.ok) {
      throw new Error(`could not ingest ${provider}/${refId}: ${ingestFailure(ingested.err)}`);
    }
    logger.debug('indexed {provider} object {refId} in {chunks} chunk(s)', {
      component: COMPONENT,
      provider,
      refId,
      chunks: ingested.val.chunks,
    });
  };
}

/**
 * `knowledge/ingest.email` — sanitize (classify, clean, dedup) then ingest
 * one mail message. The sanitizer runs here rather than in the sync handler
 * because its near-duplicate check is itself an embedding call.
 */
export function createKnowledgeIngestEmailHandler(): EventHandler {
  return async (event) => {
    const payload = payloadOf(event);
    const refId = required(payload, 'refId');
    const ownerUpn = required(payload, 'ownerUpn');
    const rawRecord = rawRecordOfPayload(payload.raw);

    const embedder = await resolveEmbeddingProvider();
    if (!embedder) {
      logger.info(
        'the knowledge layer is off for this org; the queued ingest of the mail message {refId} was dropped',
        {
          component: COMPONENT,
          refId,
          ownerUpn,
        }
      );
      return;
    }

    const provider = required(payload, 'provider');
    const override = overrideOfPayload(payload.override);
    const sanitized = await sanitizeEmailForTenant({
      provider,
      refId,
      ownerUpn,
      accountId: str(payload.accountId) || null,
      raw: rawEmailOfPayload(rawRecord),
      override,
      // No embedder alongside an override, on purpose: near-duplicate dedup
      // is for the automatic ingest path only. An override is a deliberate
      // owner correction — silently swallowing it as a "duplicate" of some
      // other message would undermine the very thing they just asked for.
      embedder: override ? undefined : embedder,
    });

    if (sanitized.action === 'excluded') {
      // Marketing, a duplicate, or the owner's own removal — if something
      // was indexed under an earlier classification, drop it.
      const deleted = await deleteObjectChunks(provider, refId);
      if (!deleted.ok) throw new Error(`could not delete excluded ${provider}/${refId}`);
      return;
    }

    const ingested = await ingestObjectChunks(
      embedder,
      {
        provider,
        refId,
        content: sanitized.content,
        metadata: {
          ...(isRecord(payload.metadata) ? payload.metadata : {}),
          senderKey: sanitized.senderKey ?? undefined,
          templateVersion: sanitized.templateVersion ?? undefined,
        },
        sourceAt: str(payload.sourceAt) || null,
      },
      // The near-duplicate check embedded exactly the content being stored;
      // reuse that vector instead of a second identical call.
      sanitized.embedding
        ? { precomputed: { content: sanitized.content, vector: sanitized.embedding } }
        : {}
    );
    if (!ingested.ok) {
      throw new Error(`could not ingest ${provider}/${refId}: ${ingestFailure(ingested.err)}`);
    }
  };
}

/** `knowledge/delete.object` — drop one object's chunks (bare refId + suffixes). */
export function createKnowledgeDeleteObjectHandler(): EventHandler {
  return async (event) => {
    const payload = payloadOf(event);
    const provider = required(payload, 'provider');
    const refId = required(payload, 'refId');
    const deleted = await deleteObjectChunks(provider, refId);
    if (!deleted.ok) throw new Error(`could not delete ${provider}/${refId}`);
  };
}

/** `knowledge/purge.prefix` — drop everything under a refId prefix (rebuilds, disconnects). */
export function createKnowledgePurgePrefixHandler(): EventHandler {
  return async (event) => {
    const payload = payloadOf(event);
    const provider = required(payload, 'provider');
    const refIdPrefix = required(payload, 'refIdPrefix');
    const purged = await deleteObjectChunks(provider, refIdPrefix, {
      prefixOnly: true,
    });
    if (!purged.ok) throw new Error(`could not purge ${provider}/${refIdPrefix}*`);
  };
}

/**
 * `knowledge/ingest.document` — download a drive document, extract its text,
 * index it.
 *
 * The bytes are fetched HERE rather than carried on the payload: a 20MB file
 * base64'd into jsonb would be TOASTed, replicated and retained in the
 * dead-letter table forever, and downloading inside the sync round would
 * outlive the queue's claim lease on any sizeable library.
 *
 * Failure handling departs from this module's throw-by-default policy, and
 * deliberately. The dead-letter store is for jobs a human can requeue that
 * will then succeed; a password-protected PDF fails identically on attempt
 * 1000. Unindexable files are a permanent, high-volume fact of every
 * SharePoint tenant, and dead-lettering them would bury the genuine
 * embeddings outage the dead-letter table exists to make visible. So
 * permanent outcomes return, transient ones throw.
 */
export function createKnowledgeIngestDocumentHandler(): EventHandler {
  return async (event) => {
    const payload = payloadOf(event);
    const provider = required(payload, 'provider');
    const refId = required(payload, 'refId');
    const driveId = required(payload, 'driveId');
    const itemId = required(payload, 'itemId');
    const accountId = required(payload, 'accountId');
    const embedder = await resolveEmbeddingProvider();
    if (!embedder) return; // knowledge layer off for this org

    const name = str(payload.name);
    const access = await resolveMicrosoftAccess(accountId);
    const downloaded = await graphDownload(access.auth, driveId, itemId);
    if (!downloaded.ok) {
      const status = downloaded.err.cause;
      if (status === 404) {
        // Deleted between the sync round and now. Tidy up rather than retry.
        await deleteObjectChunks(provider, refId);
        return;
      }
      if (status === 403 || downloaded.err.type === 'CONTENT_TOO_LARGE') {
        logger.warn(
          '"{fileName}", read with {actor}\'s Microsoft 365 grant, was not indexed ({reason}); it is skipped until it changes',
          {
            component: COMPONENT,
            ...(await whoHas(accountId)),
            refId,
            accountId,
            fileName: name,
            reason: status === 403 ? 'no longer readable by the indexing account' : 'too large',
          }
        );
        return;
      }
      // Network, 5xx, throttling — retryable.
      throw new Error(`could not download ${refId}: ${downloaded.err.message ?? 'unknown'}`);
    }

    const extracted = await extractText(downloaded.val.bytes, {
      fileName: name,
      contentType: downloaded.val.contentType ?? str(payload.mimeType),
    });
    if (!extracted.ok) {
      // The one extraction failure that is about the DEPLOYMENT rather than
      // the document, and so the one worth retrying. Swallowing it the way
      // the deterministic failures are swallowed would let a broken PDF
      // backend eat every PDF in every watched library — permanently, since
      // nothing re-enqueues a document whose cTag has not moved — and leave
      // behind only a debug line saying there was no text in it.
      if (extracted.err.type === 'PDF_BACKEND_UNAVAILABLE') {
        throw new Error(`cannot extract ${refId}: ${extracted.err.message ?? 'no PDF backend'}`);
      }
      // Every one of the rest is deterministic: retrying cannot change a
      // file's format, its password, or its corruption.
      logger.warn(
        'no text could be extracted from "{fileName}", read with {actor}\'s Microsoft 365 grant ({reason}); it is skipped until it changes',
        {
          component: COMPONENT,
          ...(await whoHas(accountId)),
          refId,
          accountId,
          fileName: name,
          reason: extracted.err.type,
        }
      );
      return;
    }
    if (!extracted.val.text) return; // a scan; nothing to embed

    // The cTag we ACTUALLY downloaded, never the payload's: the file may have
    // changed in between, and recording the older tag would make the next
    // round skip a version that was never indexed.
    const cTag = str(downloaded.val.item.cTag) || str(payload.cTag);

    const ingested = await ingestObjectChunks(embedder, {
      provider,
      refId,
      // The document opens with its own name, the way a Confluence page
      // opens with its title: the file name is often the only place a
      // document says what it is ("Q3 roadmap.docx" over a body that
      // never uses the word), and a single-chunk file embeds bare, so
      // this is the only way its name reaches the vector at all.
      content: name ? `# ${name}\n\n${extracted.val.text}` : extracted.val.text,
      metadata: {
        // A person's own drive is a source of its own in search ('onedrive');
        // a library's file is a 'doc'.
        kind: isOneDrive(str(payload.driveType)) ? 'onedrive' : 'doc',
        driveId,
        itemId,
        name,
        // The same value under the names a reader looks for: the file, the
        // library it lives in, and somewhere to click. webUrl stays for
        // anything already reading it.
        fileName: name,
        site: str(payload.scopeLabel) || undefined,
        library: str(payload.scopeLabel) || undefined,
        url: str(payload.webUrl) || undefined,
        lastModifiedBy: str(payload.lastModifiedBy) || undefined,
        path: str(payload.path),
        webUrl: str(payload.webUrl),
        mimeType: str(payload.mimeType),
        format: extracted.val.format,
        size: typeof payload.size === 'number' ? payload.size : undefined,
        cTag,
        scopeKey: str(payload.scopeKey),
        scopeLabel: str(payload.scopeLabel),
        // What search calls the file's source: a OneDrive, or a library.
        driveType: str(payload.driveType) || undefined,
        syncEpoch: str(payload.syncEpoch),
        truncated: extracted.val.truncated || undefined,
      },
      sourceAt: str(payload.sourceAt) || null,
    });
    if (!ingested.ok) throw new Error(`could not index ${refId}: ${ingestFailure(ingested.err)}`);
  };
}

/**
 * `knowledge/reconcile.drive` — mark-and-sweep after a full enumeration.
 *
 * Runs last on the drive's ordering key, so every ingest of the round has
 * already re-stamped its chunks with this epoch. Whatever still carries an
 * older one is gone from the source — including descendants of a deleted
 * folder, which drive delta cannot enumerate.
 */
export function createKnowledgeReconcileDriveHandler(): EventHandler {
  return async (event) => {
    const payload = payloadOf(event);
    const provider = required(payload, 'provider');
    const driveId = required(payload, 'driveId');
    const syncEpoch = required(payload, 'syncEpoch');

    const removed = await deleteStaleScopeChunks(
      provider,
      { key: 'scopeKey', value: driveId },
      { key: 'syncEpoch', value: syncEpoch }
    );
    if (!removed.ok) throw new Error(`could not reconcile drive ${driveId}`);
    if (removed.val > 0) {
      logger.info(
        'reconciled drive {driveId} after a full enumeration: removed {removed} stale chunk(s) of documents no longer in it',
        {
          component: COMPONENT,
          provider,
          driveId,
          removed: removed.val,
        }
      );
    }
  };
}

/**
 * `knowledge/enrich.item` — the asynchronous related-items back-fill.
 *
 * The interactive worker inserts an actionable item with empty
 * `evidence.related` and posts its reply without waiting; this event then
 * searches the index — which, because it shares the ingest's ordering key
 * followed the message's own ingest.object, already contains the message —
 * and writes what it finds into the item.
 *
 * The write is deliberately narrow: jsonb_set on exactly the two enrichment
 * keys, guarded on status = 'suggested'. An item the user already actioned
 * or dismissed is left alone, and concurrent status/decision changes can
 * never be clobbered because nothing else in evidence is rewritten.
 */
export function createKnowledgeEnrichItemHandler(): EventHandler {
  return async (event) => {
    const payload = payloadOf(event);
    const itemId = required(payload, 'itemId');
    const provider = required(payload, 'provider');
    const refId = required(payload, 'refId');
    const query = decryptedField(payload.query, 'query');
    const accessSubject = str(payload.accessSubject);
    if (!query.trim() || !accessSubject) return; // nothing to search, or nobody to gate for

    const embedder = await resolveEmbeddingProvider();
    if (!embedder) return;

    // The ACL gate verifies with the ACTING USER's own WebEx grant — there
    // is no bot. No grant → webex refs stay default-denied, which is the
    // gate's contract, not a failure.
    const searched = await searchKnowledge({
      log: logger,
      userEmail: accessSubject,
      query,
      k: 3,
      embedder,
      // Three related ITEMS, not three chunks of one long transcript.
      perDocument: true,
      verifiers: new Map([
        [
          'webex',
          createWebexUserAccessVerifier(async (userEmail) => {
            const access = await resolveLinkedWebexUserAccess(userEmail);
            return access ? new WebexClient(access.auth) : null;
          }),
        ],
      ]),
      excludeRef: { provider, refId },
    });
    if (!searched.ok) {
      throw new Error(`related-items search failed for item ${itemId}: ${searched.err.type}`);
    }

    const related = searched.val.hits.map((hit) => ({
      provider: hit.provider,
      refId: hit.refId,
      excerpt: hit.content.slice(0, 200),
      distance: hit.distance,
    }));

    const updated = await getDataStore().actionableItems.setRelatedEvidence(
      itemId,
      related,
      searched.val.elided
    );

    logger.debug('recorded {count} related item(s) on the actionable item of {userEmail}', {
      component: COMPONENT,
      itemId,
      userEmail: accessSubject,
      count: updated === 0 ? 0 : related.length,
    });
  };
}
