import { isRecord } from '@renkei/guards';

export type MailOrder = 'newest' | 'oldest';

export interface MailSearchFilters {
  /** invariant: a folder id or well-known name; unset searches the whole mailbox. */
  folder?: string;
  isRead?: boolean;
  flagStatus?: string;
  /** invariant: a message must carry all of these, not any. */
  categories?: string[];
  hasAttachments?: boolean;
  /** invariant: the whole sender address, matched exactly. */
  from?: string;
  /**
   * example: `example.com` also takes `mail.example.com`.
   *
   * vendor: matched client-side, like the subject. Exchange's mail $filter
   * compares a sender's address only whole, and $search, which can ask for
   * a domain, cannot be combined with $filter on mail.
   */
  fromDomain?: string;
  /** invariant: unset means newest first. */
  order?: MailOrder;
  /** invariant: ISO-8601, inclusive. */
  receivedAfter?: string;
  /** invariant: ISO-8601, exclusive. */
  receivedBefore?: string;
  /**
   * vendor: never compiled into $filter. Graph's mail $filter has no
   * working contains() for subject (it 400s), and $search, which does
   * support subject:, cannot be combined with $filter on mail at all.
   *
   * why: callers apply this client-side over the pages, which also gets
   * true substring matching where $search tokenizes by word and prefix.
   */
  subjectContains?: string;
  /**
   * vendor: matched client-side. Exchange does not support $filter on the
   * recipient collections at all, neither `toRecipients/any(...)` nor
   * equality. $search can ask it (`to:someone@example.com`), but $search
   * and $filter are mutually exclusive on mail, so reaching for it would
   * cost every other filter in this type.
   */
  to?: string;
  /** vendor: matched client-side, for the same reason as `to`. */
  cc?: string;
}

/**
 * why: callers use this to widen their page size and scan budget, since a
 * client-side filter can discard most of a page.
 */
export function hasClientSideFilter(filters: MailSearchFilters): boolean {
  return Boolean(filters.subjectContains || filters.to || filters.cc || filters.fromDomain);
}

/**
 * example: `@Example.com`, `*.example.com` and `example.com.` all give
 * `example.com`; '' when nothing is left.
 */
export function normalizeDomain(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^\*?\.?@?/, '')
    .replace(/\.$/, '');
}

/** invariant: a subdomain of the domain counts as at it. */
export function addressAtDomain(address: string, domain: string): boolean {
  const wanted = normalizeDomain(domain);
  if (!wanted) return false;
  const at = address.lastIndexOf('@');
  if (at < 0) return false;
  const host = address.slice(at + 1).toLowerCase();
  return host === wanted || host.endsWith(`.${wanted}`);
}

/** invariant: lowercased; '' when the message carries no address. */
export function senderDomainOf(message: Record<string, unknown>): string {
  const from = isRecord(message.from) ? message.from : {};
  const emailAddress = isRecord(from.emailAddress) ? from.emailAddress : {};
  const address = typeof emailAddress.address === 'string' ? emailAddress.address : '';
  const at = address.lastIndexOf('@');
  return at < 0 ? '' : address.slice(at + 1).toLowerCase();
}

/**
 * invariant: the one reading of a tool's arguments or a stored job's
 * selection, so the search and the job that acts on what it found cannot
 * drift apart. Anything not of its type is left unset.
 */
export function mailSearchFiltersOf(raw: Record<string, unknown>): MailSearchFilters {
  const text = (value: unknown) =>
    typeof value === 'string' && value.trim() ? value.trim() : undefined;
  const categories = Array.isArray(raw.categories)
    ? raw.categories.filter((c): c is string => typeof c === 'string' && !!c)
    : [];
  const fromDomain = typeof raw.fromDomain === 'string' ? normalizeDomain(raw.fromDomain) : '';
  return {
    folder: text(raw.folder),
    ...(typeof raw.isRead === 'boolean' ? { isRead: raw.isRead } : {}),
    flagStatus: text(raw.flagStatus),
    ...(categories.length > 0 ? { categories } : {}),
    ...(typeof raw.hasAttachments === 'boolean' ? { hasAttachments: raw.hasAttachments } : {}),
    from: text(raw.from),
    ...(fromDomain ? { fromDomain } : {}),
    to: text(raw.to),
    cc: text(raw.cc),
    subjectContains: text(raw.subjectContains),
    receivedAfter: text(raw.receivedAfter),
    receivedBefore: text(raw.receivedBefore),
    ...(raw.order === 'oldest' ? { order: 'oldest' as const } : {}),
  };
}

/**
 * why: recipient collections are only pulled when a recipient filter is
 * set. They are the heaviest thing on a message summary, and a survey of
 * 1000 messages should not carry them for nothing.
 */
export function clientSideSelect(filters: MailSearchFilters, base: string): string {
  const fields = base.split(',').filter(Boolean);
  const need = (field: string) => {
    if (!fields.includes(field)) fields.push(field);
  };
  if (filters.subjectContains) need('subject');
  if (filters.fromDomain) need('from');
  if (filters.to) need('toRecipients');
  if (filters.cc) need('ccRecipients');
  return fields.join(',');
}

/**
 * security: narrowed at each hop, not asserted. This reads Graph's JSON,
 * and a $select that forgot the field or a shape that changed must yield no
 * addresses, which fails the match closed, and must not throw.
 */
function addressesOf(entries: unknown): string[] {
  if (!Array.isArray(entries)) return [];
  const addresses: string[] = [];
  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    const emailAddress = entry.emailAddress;
    if (!isRecord(emailAddress)) continue;
    const address = emailAddress.address;
    if (typeof address === 'string' && address) addresses.push(address.toLowerCase());
  }
  return addresses;
}

/**
 * why: one implementation on purpose. This used to be written out
 * separately in the web tool and in the worker's job expansion. That is
 * survivable for a search, where the worst case is a thin page, and not
 * for a bulk job: a filter the expansion ignores selects the wrong
 * messages, and the job then deletes or moves them. A caller that forgets
 * to run this at all still gets that, so the field docs above say
 * client-side out loud.
 *
 * invariant: recipient matches are exact on the address and
 * case-insensitive, as `from` is server-side. A display name is not an
 * address and does not match.
 */
export function matchesClientSide(
  message: Record<string, unknown>,
  filters: MailSearchFilters
): boolean {
  if (filters.subjectContains) {
    const subject = typeof message.subject === 'string' ? message.subject : '';
    if (!subject.toLowerCase().includes(filters.subjectContains.toLowerCase())) return false;
  }
  if (filters.to) {
    if (!addressesOf(message.toRecipients).includes(filters.to.trim().toLowerCase())) return false;
  }
  if (filters.cc) {
    if (!addressesOf(message.ccRecipients).includes(filters.cc.trim().toLowerCase())) return false;
  }
  if (filters.fromDomain) {
    const from = isRecord(message.from) ? message.from : {};
    const sender = addressesOf([from]);
    if (!sender.some((address) => addressAtDomain(address, filters.fromDomain ?? ''))) return false;
  }
  return true;
}

export interface MailQueryOptions {
  top: number;
  withCount?: boolean;
  /** invariant: unset means the bulk-search projection. */
  select?: string;
}

/**
 * why: a lower bound old enough to exclude nothing. Its only job is to put
 * `receivedDateTime` into the filter (the rule at buildMailQueryPath) for a
 * search that did not ask for a date range. Exchange's own minimum is far
 * earlier, so no real message is cut off by it.
 */
const OPEN_LOWER_BOUND = '1970-01-01T00:00:00Z';

/**
 * vendor: Graph documents that when $filter and $orderby are combined on
 * messages, every $orderby property must also appear in $filter and must
 * come before any property that isn't in the $orderby. Otherwise Exchange
 * answers 400 InefficientFilter ("The restriction or sort order is too
 * complex for this operation"). The order is always by receivedDateTime, so
 * its clauses lead.
 *
 * why: only the order half used to be implemented. With no date range
 * there was no receivedDateTime clause to lead with, so the $orderby
 * property was absent from $filter and Exchange refused the query. Live
 * reproduction, 2026-08-26: `{from}` alone, `{from, hasAttachments}` and
 * `{flagStatus}` each answered a bare 400, while `{isRead}` alone
 * succeeded. A plain scalar restriction survives the combination where a
 * restriction on a complex path (from/…, flag/…, a categories/any lambda)
 * does not.
 *
 * why: the rule is satisfied for every filtered query, not only the ones
 * that name a date. The alternative is classifying each clause as scalar or
 * complex, which silently reintroduces this bug the first time somebody
 * adds a filter and classifies it wrong.
 */
export function buildMailQueryPath(filters: MailSearchFilters, options: MailQueryOptions): string {
  const quote = (value: string) => value.replace(/'/g, "''");
  const basePath = filters.folder
    ? `/me/mailFolders/${encodeURIComponent(filters.folder)}/messages`
    : '/me/messages';

  const dateFilters: string[] = [];
  if (filters.receivedAfter) dateFilters.push(`receivedDateTime ge ${filters.receivedAfter}`);
  if (filters.receivedBefore) dateFilters.push(`receivedDateTime lt ${filters.receivedBefore}`);

  const otherFilters: string[] = [];
  if (typeof filters.isRead === 'boolean') otherFilters.push(`isRead eq ${filters.isRead}`);
  if (filters.flagStatus) otherFilters.push(`flag/flagStatus eq '${quote(filters.flagStatus)}'`);
  for (const category of filters.categories ?? []) {
    if (typeof category === 'string' && category) {
      otherFilters.push(`categories/any(c:c eq '${quote(category)}')`);
    }
  }
  if (typeof filters.hasAttachments === 'boolean') {
    otherFilters.push(`hasAttachments eq ${filters.hasAttachments}`);
  }
  if (filters.from) otherFilters.push(`from/emailAddress/address eq '${quote(filters.from)}'`);
  // why: subjectContains is absent on purpose; the field's doc comment says why.

  // vendor: the $orderby property has to be in the filter whenever the
  // filter exists at all. An unfiltered query is left alone: with no
  // $filter there is no combination for Exchange to object to, and a bare
  // $orderby is fine on its own.
  if (dateFilters.length === 0 && otherFilters.length > 0) {
    dateFilters.push(`receivedDateTime ge ${OPEN_LOWER_BOUND}`);
  }
  const clauses = [...dateFilters, ...otherFilters];

  const parts = [
    `$top=${options.top}`,
    `$orderby=receivedDateTime ${filters.order === 'oldest' ? 'asc' : 'desc'}`,
    `$select=${options.select ?? 'id,subject,from,receivedDateTime,isRead,flag,categories'}`,
  ];
  if (clauses.length > 0) parts.push(`$filter=${encodeURIComponent(clauses.join(' and '))}`);
  if (options.withCount) parts.push('$count=true');
  return `${basePath}?${parts.join('&')}`;
}
