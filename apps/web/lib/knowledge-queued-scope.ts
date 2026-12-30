import type { WatchProvider } from '@/lib/mcp-tools/content-watches';

/**
 * Where a queued job names the source it belongs to, per provider. Jira
 * and Confluence enqueue `ingest.object` messages carrying the extracted
 * content, with the scope under `metadata`. A drive (a SharePoint library
 * or a OneDrive) enqueues `ingest.document`, an identifier (the bytes are
 * downloaded later), with its scope key at the top level of the payload.
 * Reading a drive's under `metadata` finds nothing: its "still being
 * indexed" read 0 however much was queued, and a purge left the backlog
 * to write back everything just cleared.
 */
export const QUEUED_SCOPE_PATH: Record<WatchProvider, readonly string[]> = {
  jira: ['metadata', 'projectKey'],
  confluence: ['metadata', 'spaceId'],
  sharepoint: ['scopeKey'],
};
