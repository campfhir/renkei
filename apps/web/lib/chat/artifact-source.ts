/**
 * Where a file in a chat or the Library was copied from: a SharePoint or
 * OneDrive file a tool brought in keeps the drive and item it came from,
 * so it can be saved back over the original (artifact-save-back.ts). A
 * tool says it beside the file's bytes, in `_meta.renkeiDocuments[].source`;
 * this is that entry's shape and how it is read. Pure.
 */

import { isRecord, isString } from '@renkei/guards';

export type SourceConnector = 'sharepoint' | 'onedrive';

export interface ArtifactSource {
  connector: SourceConnector;
  driveId: string;
  itemId: string;
  /** The address a person opens the original at. */
  webUrl: string;
  /** The organization's account that read it; null for the person's own connection. */
  organizationAccountId: string | null;
  /** The original's content tag as it was copied (Graph's cTag); null when it gave none. */
  contentTag: string | null;
}

/** What the Library and the editor show of a file's source. */
export interface ArtifactSourceView {
  connector: SourceConnector;
  webUrl: string;
  /** The version here last saved over the original; null until one is. */
  savedVersion: number | null;
}

export const SOURCE_NAME: Record<SourceConnector, string> = {
  sharepoint: 'SharePoint',
  onedrive: 'OneDrive',
};

export function isSourceConnector(value: unknown): value is SourceConnector {
  return value === 'sharepoint' || value === 'onedrive';
}

/** A tool's word on where a file came from; null when it gave none, or one that is not whole. */
export function parseArtifactSource(raw: unknown): ArtifactSource | null {
  if (!isRecord(raw)) return null;
  const { connector, driveId, itemId, webUrl, organizationAccountId, contentTag } = raw;
  if (!isSourceConnector(connector)) return null;
  if (!isString(driveId) || !driveId || !isString(itemId) || !itemId) return null;
  if (!isString(webUrl) || !/^https:\/\//.test(webUrl)) return null;
  return {
    connector,
    driveId,
    itemId,
    webUrl,
    organizationAccountId:
      isString(organizationAccountId) && organizationAccountId ? organizationAccountId : null,
    contentTag: isString(contentTag) && contentTag ? contentTag : null,
  };
}

/** One version of the original, as the place that keeps it lists it. */
export interface OriginalVersionView {
  /** The place's own name for it ("3.0"), which restoring takes. */
  id: string;
  /** Who saved it, as the place names them; null when it does not say. */
  by: string | null;
  at: string;
  sizeBytes: number;
  current: boolean;
}
