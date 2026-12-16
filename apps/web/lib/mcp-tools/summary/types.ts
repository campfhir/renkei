/**
 * why: Renkei does not write the summary. It has no language model; the one
 * thing here that sounds like it does, `analyze_transcript`, says in its own
 * header that it is pattern matching rather than comprehension. So every
 * collector returns COMPACT STRUCTURED MATERIAL and the calling model turns
 * it into prose.
 *
 * why: that is the better shape, not a limitation being worked around. One
 * model holding every connector's material at once can say "the Acme thread
 * is about ENG-717, which is still in review", a cross-reference that N
 * independent server-side summaries stitched together structurally cannot
 * make.
 *
 * security: it also keeps org content off any new egress path, which would
 * otherwise land on the disclosure gate.
 *
 * invariant: a collector's job is therefore: fetch what happened in the
 * period, throw away the noise, cap what is left, and be honest about what
 * it dropped.
 */

import type { MCPToolContext } from '../common';

export interface SummaryPeriod {
  /** invariant: inclusive ISO-8601 lower bound. */
  start: string;
  /** invariant: exclusive ISO-8601 upper bound. */
  end: string;
  /** example: "today", "yesterday", "the last 7 days", as a person would say it. */
  label: string;
  /** invariant: IANA zone the bounds were computed in; "today" is meaningless without it. */
  timeZone: string;
}

export interface SummarySection {
  /** invariant: capability key, so the orchestrator can report what it skipped and why. */
  connector: string;
  /** example: "Calendar", "Unread mail", "Sprint", what a reader would call it. */
  label: string;
  /** example: "12 unread", "3 meetings", a one-line count or state when there is one. */
  headline?: string;
  /** invariant: short factual lines. The model turns these into prose; keep them terse. */
  lines: string[];
  /**
   * invariant: longer material (email bodies, meeting transcripts), already
   * capped by the collector.
   *
   * why: separate from `lines` so the orchestrator can drop it first when a
   * summary is too large, without losing the skeleton.
   */
  detail?: string;
  /**
   * invariant: what was left out, in words. Anything a collector truncates it
   * must say here: a model told "12 unread" and shown 5 will otherwise
   * describe those 5 as the lot.
   */
  omitted?: string;
}

/**
 * invariant: returns null when there is nothing to say, since an empty
 * section is noise in the composed summary.
 *
 * invariant: must not throw. One connector being down should cost its
 * section, not the whole summary. Errors come back as a section whose
 * `omitted` explains.
 */
export type SummaryCollector = (
  context: MCPToolContext,
  period: SummaryPeriod
) => Promise<SummarySection | null>;

export interface SummaryProvider {
  /** invariant: capability key; matches what the capability gate and disabledConnectors use. */
  connector: string;
  label: string;
  /** example: `outlook_summary`, the standalone tool this provider also backs. */
  toolName: string;
  collect: SummaryCollector;
}

/** why: a per-item ceiling, so one long email or transcript cannot crowd out the rest. */
export const DETAIL_ITEM_MAX_CHARS = 1_500;
/** invariant: the ceiling is across all of a section's detail. */
export const DETAIL_SECTION_MAX_CHARS = 8_000;
/** invariant: past this many items a collector starts saying "and N more". */
export const MAX_ITEMS_PER_SECTION = 15;

export function clip(text: string, maxChars: number): { text: string; clipped: boolean } {
  const trimmed = text.trim().replace(/\s+\n/g, '\n');
  if (trimmed.length <= maxChars) return { text: trimmed, clipped: false };
  return { text: `${trimmed.slice(0, maxChars)}…`, clipped: true };
}

export function renderSection(section: SummarySection): string {
  const head = section.headline ? `${section.label} — ${section.headline}` : section.label;
  const body = section.lines.length > 0 ? section.lines.map((line) => `  ${line}`).join('\n') : '';
  const detail = section.detail ? `\n${section.detail}` : '';
  const omitted = section.omitted ? `\n  (${section.omitted})` : '';
  return `## ${head}\n${body}${detail}${omitted}`.trimEnd();
}
