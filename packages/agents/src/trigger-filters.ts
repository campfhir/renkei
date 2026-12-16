/**
 * why: these conditions are checked before a run row exists, so a filtered-out
 * event costs one string comparison rather than a run and a model call. This is
 * Decision #16 ("gates are deterministic code, never LLM-inferred") applied one
 * layer earlier: not "what may the agent reach" but "should the agent wake at
 * all".
 *
 * invariant: this module never imports `trigger-catalog.ts`. Every function
 * takes the field list it works against, so the catalog can import these types
 * and owns the event-id-shaped wrappers (`matchesTriggerEvent`,
 * `triggerFilterFields`). Everything here is pure and client-safe, which lets
 * the builder render a filter and the worker evaluate it from one definition.
 *
 * invariant: within a field, OR; between fields, AND. Three sender addresses
 * mean "from any of these three"; a sender list plus a subject filter means
 * both must hold.
 *
 * invariant: empty or absent means no constraint, never "match nothing". An
 * agent that silently stops firing is the worse failure, and an empty list is
 * what a half-finished edit looks like.
 *
 * invariant: a constraint applies only where it can be positively established.
 * An inclusion fails closed: "only from these senders" is not satisfied by an
 * event carrying no sender. An exclusion goes the other way: "except from these
 * senders" cannot be shown to apply to an event carrying no sender, so the
 * event goes through. See `negate` below.
 *
 * invariant: an unknown field id in a stored match is ignored, and its siblings
 * still apply. That is the rollback case, deploy N-1 reading a filter that
 * deploy N wrote, where silencing the agent would be worse than honouring one
 * filter fewer.
 */

export type FilterInputKind =
  | 'text'
  | 'text-list'
  | 'picker-list'
  | 'select'
  /**
   * invariant: none ticked is no constraint, so there is no empty option. A
   * stored value that is not one of the options is dropped, which can only
   * widen the filter.
   */
  | 'choice-list';

/**
 * why: the empty value renders as the "no constraint" choice. The panel already
 * deletes an empty value from the stored match, so picking it is removing the
 * filter.
 */
export interface FilterSelectOption {
  value: string;
  label: string;
  /**
   * why: the summary fragment is whole rather than templated: "in a direct
   * message" and "in a group space" do not share a sentence shape the way two
   * addresses do.
   */
  describe: string;
}

/**
 * why: a new connector adds catalog entries; only a genuinely new comparison
 * semantic needs a new member here, which keeps "extensible per connector" from
 * meaning "a switch that grows".
 */
export type FilterMatchKind =
  /** invariant: case-insensitive substring of the payload string. */
  | 'contains'
  /** invariant: case-insensitive exact match against any entry. */
  | 'equals-any'
  /**
   * invariant: the payload address ends with '@' + the value,
   * case-insensitively.
   */
  | 'address-domain'
  /**
   * invariant: exact, case-sensitive match against any entry.
   *
   * vendor: for opaque provider identifiers. A WebEx room id is base64 of a
   * URN, and lowercasing one yields a filter that silently never matches.
   */
  | 'id-equals-any';

/**
 * why: only `contains` honours this today. It is the one matcher where both
 * readings are useful ("mentions invoice OR receipt" against "mentions invoice
 * AND overdue"). The others are identity comparisons where "all" would mean a
 * payload equal to several different values at once.
 */
export type FilterMatchMode = 'any' | 'all';

/**
 * why: absent means ANY. An unreadable or missing mode must widen the filter,
 * never narrow it: reading a bad value as ALL would quietly stop an agent
 * firing.
 */
export const DEFAULT_FILTER_MODE: FilterMatchMode = 'any';

export type FilterOptionSource = 'webex-rooms' | 'microsoft-people';

export interface TriggerFilterField {
  /**
   * invariant: the stable key inside the stored `match`. Renaming one silently
   * drops that filter from every saved trigger, so treat these as permanent.
   */
  id: string;
  /**
   * invariant: a catalog `provides` name with the `trigger.` prefix removed,
   * because the fan-out payload is exactly what those descriptors promise.
   */
  payloadKey: string;
  match: FilterMatchKind;
  input: FilterInputKind;
  label: string;
  hint: string;
  placeholder?: string;
  /**
   * invariant: list inputs only; entries past this are dropped at normalize
   * time.
   */
  maxEntries?: number;
  /** invariant: scalar inputs only. */
  maxLength?: number;
  /** security: repo-authored only, never a user-supplied regex. */
  pattern?: RegExp;

  invalidMessage: string;
  /** invariant: required for 'picker-list': the option list is the input. */
  picker?: FilterOptionSource;
  /**
   * invariant: required for 'select': the fixed choices, one of them empty for
   * "any". Required for 'choice-list' too: the choices to tick, none of them
   * empty; each one's `describe` is the word it takes in the sentence.
   */
  options?: FilterSelectOption[];
  /**
   * invariant: a non-exclusive typeahead for a 'text-list'. A typed value is
   * always accepted, because a directory never has every address a person might
   * want to filter on.
   */
  suggest?: FilterOptionSource;
  /**
   * example: 'from {value}', where `{value}` is substituted.
   *
   * why: a field over opaque ids omits the placeholder, so a room id is never
   * shown to somebody who chose a space by name.
   */
  describeOne: string;
  /** example: 'from any of {count} senders', for more than one value. */
  describeMany?: string;
  /**
   * why: the all-or-any choice is stored under this sibling key in the same
   * match record rather than as a second field, because a mode is not a
   * constraint. A field would have to be skipped by the matcher, counted as
   * nothing by `isEmptyMatch`, and hidden from `describeFilters`: three special
   * cases to keep in step. As a key it is inert everywhere except the one field
   * that names it.
   *
   * invariant: only meaningful with `contains`.
   */
  modeKey?: string;
  /** example: 'mentions all of {count} keywords', for when the mode is ALL. */
  describeAll?: string;
  /**
   * invariant: the event passes when it does not match, and a constraint
   * applies only where it can be positively established. "Only these spaces"
   * against an event with no space: the constraint cannot be shown to hold, so
   * the event is turned away. "Except these spaces" against an event with no
   * space: the exclusion cannot be shown to apply, so the event goes through.
   *
   * why: if an exclusion fired on unreadable data, a single malformed payload
   * would silence an agent for a reason nobody could see.
   */
  negate?: boolean;
}

/**
 * invariant: scalars for `text`, arrays for the list inputs.
 */
export type TriggerMatchValue = string | string[];
export type TriggerMatch = Record<string, TriggerMatchValue>;

/**
 * why: an unbounded list is a config that can slow the fan-out path for every
 * inbound event of that type, and nobody legitimately filters on more spaces
 * than this.
 */
export const MAX_FILTER_ENTRIES = 25;

/**
 * why: these matchers compare human-entered text, so case must not matter.
 */
const CASE_FOLDING: ReadonlySet<FilterMatchKind> = new Set<FilterMatchKind>([
  'contains',
  'equals-any',
  'address-domain',
]);

const LIST_INPUTS: ReadonlySet<FilterInputKind> = new Set<FilterInputKind>([
  'text-list',
  'picker-list',
  'choice-list',
]);

function isListField(field: TriggerFilterField): boolean {
  return LIST_INPUTS.has(field.input);
}

function isChoice(field: TriggerFilterField, entry: string): boolean {
  return (field.options ?? []).some((option) => option.value === entry);
}

/**
 * example: "a", "a or b", "a, b or c".
 */
function anyOf(words: string[]): string {
  if (words.length <= 1) return words[0] ?? '';
  return `${words.slice(0, -1).join(', ')} or ${words[words.length - 1]}`;
}

function foldEntry(field: TriggerFilterField, raw: string): string {
  const trimmed = raw.trim();
  return CASE_FOLDING.has(field.match) ? trimmed.toLowerCase() : trimmed;
}

/**
 * why: structural rather than field-aware. This runs on a payload before we
 * know which event it belongs to, and only refuses something that is not a
 * filter at all. Field-level rules live in `validateMatch`, where the messages
 * can be useful.
 */
export function isTriggerMatch(value: unknown): value is TriggerMatch {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  return Object.values(value).every(
    (entry) =>
      typeof entry === 'string' ||
      (Array.isArray(entry) && entry.every((item) => typeof item === 'string'))
  );
}

/**
 * why: run on both the write and the read path. jsonb strips types on the way
 * out, and a row hand-edited or written by an older deploy must not be able to
 * throw the fan-out.
 *
 * why: unknown keys are dropped rather than kept. Keeping them would let a
 * typo'd filter sit in the row looking effective while matching nothing.
 */
export function normalizeMatch(fields: TriggerFilterField[], raw: unknown): TriggerMatch {
  if (!isTriggerMatch(raw)) return {};
  const out: TriggerMatch = {};
  for (const field of fields) {
    const value = raw[field.id];
    if (value === undefined) continue;
    if (isListField(field)) {
      const entries = Array.isArray(value) ? value : [value];
      const given = [...new Set(entries.map((entry) => foldEntry(field, entry)).filter(Boolean))];
      // why: choices are kept in the field's own order, however they were
      // ticked or written, so one filter always reads and stores the same way.
      const cleaned =
        field.input === 'choice-list'
          ? (field.options ?? [])
              .map((option) => option.value)
              .filter((value) => given.includes(value))
          : given;
      if (cleaned.length > 0) {
        out[field.id] = cleaned.slice(0, field.maxEntries ?? MAX_FILTER_ENTRIES);
      }
      continue;
    }
    // why: a scalar field handed a list takes the first usable entry rather
    // than failing; the alternative is dropping a filter the user can see.
    const scalar = Array.isArray(value) ? (value[0] ?? '') : value;
    const cleaned = foldEntry(field, scalar);
    if (cleaned) out[field.id] = cleaned;
  }
  // why: mode keys are not field ids, so the loop above would have dropped them
  // as unknown. Only ALL is stored, and only alongside entries it applies to:
  // ANY is the default, so writing it would put a key in every row that means
  // exactly what its absence already means.
  for (const field of fields) {
    if (!field.modeKey) continue;
    if (out[field.id] === undefined) continue;
    if (readMode(raw, field) === 'all') out[field.modeKey] = 'all';
  }
  return out;
}

function readMode(match: TriggerMatch, field: TriggerFilterField): FilterMatchMode {
  if (!field.modeKey) return DEFAULT_FILTER_MODE;
  return match[field.modeKey] === 'all' ? 'all' : DEFAULT_FILTER_MODE;
}

export function filterModeOf(field: TriggerFilterField, match: unknown): FilterMatchMode {
  if (!isTriggerMatch(match)) return DEFAULT_FILTER_MODE;
  return readMode(match, field);
}

/**
 * invariant: an empty array means usable, including for an empty match, which
 * is the ordinary "no filters" case.
 */
export function validateMatch(fields: TriggerFilterField[], raw: unknown): string[] {
  if (raw === undefined || raw === null) return [];
  if (!isTriggerMatch(raw)) return ['The trigger filters are not in a usable shape.'];
  const problems: string[] = [];
  const known = new Map(fields.map((field) => [field.id, field]));
  for (const [id, value] of Object.entries(raw)) {
    const field = known.get(id);
    // why: silently tolerated rather than reported. An unknown id is the
    // rollback case, and the matcher already ignores it.
    if (!field) continue;
    if (isListField(field)) {
      const entries = Array.isArray(value) ? value : [value];
      const cap = field.maxEntries ?? MAX_FILTER_ENTRIES;
      if (entries.length > cap) {
        problems.push(`${field.label} takes at most ${cap} entries.`);
      }
      for (const entry of entries) {
        const cleaned = foldEntry(field, entry);
        if (cleaned && field.pattern && !field.pattern.test(cleaned)) {
          problems.push(`${field.invalidMessage} ("${entry}")`);
        }
        if (cleaned && field.input === 'choice-list' && !isChoice(field, cleaned)) {
          problems.push(`${field.invalidMessage} ("${entry}")`);
        }
      }
      continue;
    }
    const cleaned = foldEntry(field, Array.isArray(value) ? (value[0] ?? '') : value);
    if (!cleaned) continue;
    if (field.maxLength && cleaned.length > field.maxLength) {
      problems.push(`${field.label} must be ${field.maxLength} characters or fewer.`);
    }
    if (field.pattern && !field.pattern.test(cleaned)) {
      problems.push(field.invalidMessage);
    }
    if (field.options && !field.options.some((option) => option.value === cleaned)) {
      problems.push(field.invalidMessage);
    }
  }
  return problems;
}

/**
 * invariant: [] means the field constrains nothing.
 */
function constraintOf(field: TriggerFilterField, match: TriggerMatch): string[] {
  const value = match[field.id];
  if (value === undefined) return [];
  const entries = Array.isArray(value) ? value : [value];
  return entries.map((entry) => foldEntry(field, entry)).filter(Boolean);
}

function satisfies(
  field: TriggerFilterField,
  entries: string[],
  subject: string,
  mode: FilterMatchMode
): boolean {
  switch (field.match) {
    case 'contains': {
      const haystack = subject.toLowerCase();
      return mode === 'all'
        ? entries.every((entry) => haystack.includes(entry))
        : entries.some((entry) => haystack.includes(entry));
    }
    case 'equals-any': {
      const actual = subject.trim().toLowerCase();
      return entries.includes(actual);
    }
    case 'address-domain': {
      const actual = subject.toLowerCase();
      return entries.some((entry) => actual.endsWith(`@${entry}`));
    }
    case 'id-equals-any': {
      // why: no folding, these are opaque provider identifiers.
      return entries.includes(subject.trim());
    }
  }
}

/**
 * invariant: fields the match does not constrain are skipped. A constrained
 * field whose payload key is missing or non-string follows the
 * positive-establishment rule at the top of this file.
 */
export function matchesFilters(
  fields: TriggerFilterField[],
  match: unknown,
  payload: Record<string, unknown>
): boolean {
  if (!isTriggerMatch(match)) return true;
  for (const field of fields) {
    const entries = constraintOf(field, match);
    if (entries.length === 0) continue;
    const subject = payload[field.payloadKey];
    if (typeof subject !== 'string' || subject === '') {
      // why: an unreadable payload cannot establish an inclusion, so that
      // fails, and cannot establish an exclusion, so that does not apply. See
      // `negate`.
      if (field.negate) continue;
      return false;
    }
    const hit = satisfies(field, entries, subject, readMode(match, field));
    if (field.negate ? hit : !hit) return false;
  }
  return true;
}

/**
 * example: "from any of 3 senders, and the subject contains "invoice"".
 *
 * why: one implementation, used by the builder panel, the canvas node summary
 * and the drafting prompt, so those three can never describe the same filter
 * differently. Null when nothing is constrained lets each caller word "no
 * filters" to suit its surface.
 */
export function describeFilters(fields: TriggerFilterField[], match: unknown): string | null {
  if (!isTriggerMatch(match)) return null;
  const parts: string[] = [];
  for (const field of fields) {
    const entries = constraintOf(field, match);
    if (entries.length === 0) continue;
    if (field.input === 'choice-list') {
      // why: every ticked choice is named. There are few, and "any of 3 states"
      // would hide exactly what the reader wants to check.
      const words = entries.map(
        (entry) => field.options?.find((option) => option.value === entry)?.describe || entry
      );
      parts.push(field.describeOne.replace('{value}', anyOf(words)));
      continue;
    }
    const many =
      readMode(match, field) === 'all' && field.describeAll
        ? field.describeAll
        : field.describeMany;
    const template = entries.length === 1 || !many ? field.describeOne : many;
    // why: a select choice carries its own whole fragment; two fixed options
    // rarely share a sentence shape the way two addresses do.
    const chosen = field.options?.find((option) => option.value === entries[0])?.describe;
    parts.push(
      chosen ??
        template.replace('{value}', entries[0] ?? '').replace('{count}', String(entries.length))
    );
  }
  if (parts.length === 0) return null;
  if (parts.length === 1) return parts[0] ?? null;
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

export function isEmptyMatch(fields: TriggerFilterField[], match: unknown): boolean {
  if (!isTriggerMatch(match)) return true;
  return fields.every((field) => constraintOf(field, match).length === 0);
}

/**
 * why: loose on purpose. This gate exists to catch a typo'd address, not to
 * adjudicate RFC 5322: a rejected address a provider would have accepted is a
 * filter the user cannot express.
 */
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * why: the domain check that shipped with the original `fromDomain`, unchanged.
 */
export const DOMAIN_PATTERN = /^[A-Za-z0-9.-]{1,255}$/;
