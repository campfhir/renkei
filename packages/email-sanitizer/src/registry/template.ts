/**
 * invariant: this is the whole registry. Onboarding a new templated sender
 * means producing a `TemplateSegment[]`, never writing a parser.
 *
 * why: matching walks the literals in order using whitespace-insensitive
 * regexes built from each literal's exact text. That tolerates the whitespace
 * reflow HTML-to-text linearization introduces, and gives exact character
 * offsets in the original text with no separate normalized-text offset
 * mapping to get wrong.
 */

import type { TemplateSegment, TemplateMatch } from '../types';

export interface MarkedField {
  name: string;
  start: number;
  end: number;
  pattern?: string;
}

export function deriveTemplate(
  sample: string,
  markedFields: readonly MarkedField[]
): TemplateSegment[] {
  const sorted = [...markedFields]
    .filter((field) => field.end > field.start)
    .sort((a, b) => a.start - b.start);

  const segments: TemplateSegment[] = [];
  let cursor = 0;
  for (const field of sorted) {
    if (field.start < cursor) continue; // invariant: of overlapping marks, the first one wins
    const literal = sample.slice(cursor, field.start);
    if (literal.trim()) segments.push({ type: 'literal', text: literal });
    segments.push({ type: 'field', name: field.name, pattern: field.pattern });
    cursor = field.end;
  }
  const tail = sample.slice(cursor);
  if (tail.trim()) segments.push({ type: 'literal', text: tail });
  return segments;
}

function literalToRegex(literal: string): RegExp {
  const words = literal
    .trim()
    .split(/\s+/)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(words.join('\\s+'), 'i');
}

/**
 * invariant: literals must occur in order. `score` is the fraction of literal
 * segments found; below the template's threshold means the sender's format
 * has drifted.
 */
export function matchTemplate(segments: readonly TemplateSegment[], text: string): TemplateMatch {
  const literalCount = segments.filter(
    (segment) => segment.type === 'literal' && segment.text.trim()
  ).length;
  if (literalCount === 0) return { fields: {}, score: 0 };

  let cursor = 0;
  let matchedLiterals = 0;
  const fields: Record<string, string> = {};
  let pendingField: { name: string; start: number; pattern?: string } | null = null;

  function resolveField(raw: string, pattern: string | undefined): string {
    if (!pattern) return raw;
    const constrained = new RegExp(pattern).exec(raw);
    return constrained ? constrained[0] : raw;
  }

  for (const segment of segments) {
    if (segment.type === 'field') {
      pendingField = { name: segment.name, start: cursor, pattern: segment.pattern };
      continue;
    }
    if (!segment.text.trim()) continue;

    const rest = text.slice(cursor);
    const found = literalToRegex(segment.text).exec(rest);
    if (!found) {
      // why: this literal is missing. Any field waiting to be closed by it can't
      // be resolved, but later literals still get a chance from the same cursor.
      pendingField = null;
      continue;
    }

    const matchStart = cursor + found.index;
    const matchEnd = matchStart + found[0].length;
    if (pendingField) {
      const raw = text.slice(pendingField.start, matchStart).trim();
      fields[pendingField.name] = resolveField(raw, pendingField.pattern);
      pendingField = null;
    }
    matchedLiterals += 1;
    cursor = matchEnd;
  }
  if (pendingField) {
    const raw = text.slice(pendingField.start).trim();
    fields[pendingField.name] = resolveField(raw, pendingField.pattern);
  }

  return { fields, score: matchedLiterals / literalCount };
}
