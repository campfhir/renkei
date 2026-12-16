/**
 * why: the query API speaks numeric type ids while a caller holds words
 * ("Vendor", "Invoice Amount"). The tools resolve names so the model never has
 * to run a lookup first.
 *
 * vendor: `PUT /documents/{id}/keywords` replaces every keyword value on the
 * document. A caller that sent only the field it wanted to change would
 * silently erase the rest, and the API reports success either way. So updates
 * are per-type value lists, merged into the current collection read moments
 * before.
 */

import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import type {
  KeywordUpdate,
  OnBaseKeywordCollection,
  OnBaseKeywordGroup,
  OnBaseKeywordType,
} from './types';

export type KeywordResolveError = 'UNKNOWN_KEYWORD_TYPE' | 'AMBIGUOUS_KEYWORD_TYPE';
export type KeywordMergeError = 'AMBIGUOUS_KEYWORD_GROUP';

const CANDIDATE_LIMIT = 15;

/**
 * invariant: an exact id match wins outright. Ids are what the API hands back,
 * so a caller echoing one is never second-guessed.
 *
 * why: zero or several name matches are errors that name the alternatives, so
 * the caller's retry can be exact instead of a guess.
 */
export function resolveKeywordTypeRef(
  catalog: readonly OnBaseKeywordType[],
  ref: string,
  // why: the same resolution serves document types, groups, custom queries and
  // note types: everything OnBase names with {id, name, systemName}.
  noun = 'keyword type'
): Result<string, KeywordResolveError> {
  const trimmed = ref.trim();
  const byId = catalog.find((t) => t.id === trimmed);
  if (byId) return ok(byId.id);

  const wanted = trimmed.toLowerCase();
  const matches = catalog.filter(
    (t) => t.name?.toLowerCase() === wanted || t.systemName?.toLowerCase() === wanted
  );
  if (matches.length === 1) return ok(matches[0].id);
  if (matches.length > 1) {
    return err('AMBIGUOUS_KEYWORD_TYPE' as const, {
      message: `"${ref}" matches ${matches.length} ${noun}s: ${describe(matches)}. Use the id.`,
    });
  }
  return err('UNKNOWN_KEYWORD_TYPE' as const, {
    message: `No ${noun} is named "${ref}". Known: ${describe(catalog)}${
      catalog.length > CANDIDATE_LIMIT ? ` and ${catalog.length - CANDIDATE_LIMIT} more` : ''
    }.`,
  });
}

function describe(types: readonly OnBaseKeywordType[]): string {
  return types
    .slice(0, CANDIDATE_LIMIT)
    .map((t) => `${t.name ?? t.systemName ?? '(unnamed)'} (id ${t.id})`)
    .join(', ');
}

/**
 * invariant: per update, in order. A type in exactly one group has its values
 * replaced there (an empty list blanks the keyword, the API's own convention).
 * A type that appears nowhere is appended as a new standalone entry. Everything
 * no update names is carried through untouched, including the keywordGuid the
 * server uses to check restricted-keyword integrity.
 *
 * why: a type in several groups (MultiInstance keyword groups) is refused.
 * Which instance to change cannot be inferred, and guessing would corrupt
 * business data.
 */
export function mergeKeywordCollections(
  current: OnBaseKeywordCollection,
  updates: readonly KeywordUpdate[]
): Result<OnBaseKeywordCollection, KeywordMergeError> {
  const items: OnBaseKeywordGroup[] = current.items.map((group) => ({
    ...group,
    keywords: group.keywords.map((keyword) => ({
      ...keyword,
      values: keyword.values?.map((value) => ({ ...value })),
    })),
  }));

  const appended: OnBaseKeywordGroup = { keywords: [] };

  for (const update of updates) {
    const hits = items.flatMap((group) =>
      group.keywords.filter((keyword) => keyword.typeId === update.typeId)
    );
    if (hits.length > 1) {
      return err('AMBIGUOUS_KEYWORD_GROUP' as const, {
        message: `Keyword type ${update.typeId} appears in ${hits.length} keyword group instances on this document; updating it needs a group-aware edit this tool does not support.`,
      });
    }
    const values = update.values.map((value) => ({ value }));
    if (hits.length === 1) {
      hits[0].values = values;
    } else {
      appended.keywords.push({ typeId: update.typeId, values });
    }
  }

  return ok({
    keywordGuid: current.keywordGuid,
    items: appended.keywords.length > 0 ? [...items, appended] : items,
  });
}

/**
 * why: reading is forgiving where writing is strict: formattedValue is
 * preferred when the server provides one.
 */
export function flattenKeywordValues(
  collection: Pick<OnBaseKeywordCollection, 'items'>
): { typeId: string; values: string[] }[] {
  const byType = new Map<string, string[]>();
  for (const group of collection.items) {
    for (const keyword of group.keywords) {
      if (!keyword.typeId) continue;
      const bucket = byType.get(keyword.typeId) ?? [];
      for (const value of keyword.values ?? []) {
        const shown = value.formattedValue ?? value.value;
        if (shown !== undefined) bucket.push(shown);
      }
      byType.set(keyword.typeId, bucket);
    }
  }
  return [...byType.entries()].map(([typeId, values]) => ({ typeId, values }));
}
