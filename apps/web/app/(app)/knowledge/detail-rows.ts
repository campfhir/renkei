/**
 * why: this replaced a `JSON.stringify(metadata, null, 2)`. That was a debug
 * dump on an end-user page: braces and quotes, keys like `spaceId` and
 * `sourceAt` that mean nothing outside this codebase, and, worst, a repeat of
 * the title already printed at the top of the same card.
 *
 * invariant: a row must tell the reader something the card does not already
 * show.
 */

export interface DetailRow {
  label: string;
  value: string;
}

/** invariant: every key here is already visible on the card, or internal plumbing. */
const HIDDEN = new Set([
  'title',
  'subject',
  'topic',
  'webLink',
  'note_link',
  'join_url',
  'sourceAt',
  'source_at',
  'kind',
  // why: rendered as a link of its own rather than as a row of raw href text.
  'url',
  // why: the machine-readable twins of fields shown by name. They are kept
  // in the record, being what an id search matches on, but a person reading
  // a card wants "Evan Jeing", not an accountId underneath it.
  'reporterId',
  'assigneeId',
  'authorId',
  'fromAddress',
  'toAddresses',
  'ccAddresses',
  'attendeeAddresses',
  'syncEpoch',
  'cTag',
  'templateVersion',
  'senderKey',
]);

const LABELS: Record<string, string> = {
  project: 'Project',
  projectKey: 'Project key',
  ticket: 'Ticket',
  summary: 'Summary',
  issueType: 'Issue type',
  requestType: 'Request type',
  priority: 'Priority',
  reporter: 'Reporter',
  assignee: 'Assignee',
  reporterEmail: 'Reporter email',
  page: 'Page',
  version: 'Version',
  fileName: 'File',
  site: 'Site',
  library: 'Library',
  lastModifiedBy: 'Last edited by',
  cc: 'Cc',
  organizer: 'Organizer',
  attendees: 'Attendees',
  attendeeCount: 'Attendee count',
  location: 'Location',
  isOnline: 'Online meeting',
  hasAttachments: 'Attachments',
  upn: 'Mailbox',
  mimeType: 'Type',
  format: 'Extracted as',
  size: 'Size',
  when: 'When',
  status: 'Status',
  spaceId: 'Space',
  space: 'Space',
  from: 'From',
  to: 'To',
  folder: 'Folder',
  room: 'Room',
  roomId: 'Room',
  meeting: 'Meeting',
  host: 'Host',
  driveId: 'Drive',
  itemId: 'Item',
  path: 'Path',
  name: 'Name',
  author: 'Author',
  provider: 'Source',
};

function humanize(key: string): string {
  const spaced = key
    .replace(/[_-]/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .trim();
  return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : key;
}

function scalar(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (Array.isArray(value)) {
    const parts = value.map(scalar).filter((part): part is string => part !== null);
    return parts.length > 0 ? parts.join(', ') : null;
  }
  // why: objects are plumbing at this level; `[object Object]` helps nobody.
  return null;
}

export function detailRows(hit: {
  provider: string;
  refId: string;
  distance: number;
  metadata: Record<string, unknown>;
  /** invariant: the LLM-extracted search terms, present only when enrichment ran for this item. */
  keywords?: readonly string[];
}): DetailRow[] {
  const rows: DetailRow[] = [
    { label: 'Source', value: hit.provider },
    { label: 'Reference', value: hit.refId },
  ];

  for (const [key, value] of Object.entries(hit.metadata)) {
    if (HIDDEN.has(key)) continue;
    const rendered = scalar(value);
    if (!rendered) continue;
    rows.push({ label: LABELS[key] ?? humanize(key), value: rendered });
  }

  // why: these are the terms a keyword match may have landed on that the
  // excerpt does not show.
  if (hit.keywords && hit.keywords.length > 0) {
    rows.push({ label: 'Keywords', value: hit.keywords.join(', ') });
  }

  // why: last, and named for what it means rather than as a bare number: a
  // distance is only meaningful next to the others in the list.
  rows.push({ label: 'Match distance', value: hit.distance.toFixed(3) });
  return rows;
}
