/**
 * What a person has told Renkei about themselves (person_contexts,
 * migration 270): one markdown document each and a shorter version written
 * from it, both sealed under the person's key — the store keeps the sealed
 * text; the delegate opens it (packages/agents/src/person-context.ts).
 */

export type SurveyState = 'pending' | 'offered' | 'answered';

export interface PersonContextRecord {
  subject: string;
  /** The document, sealed; null when the person has written none. */
  content: string | null;
  /** Raised by every change to the document. */
  version: number;
  /** The shorter version, sealed, and the `version` it was written from. */
  condensed: string | null;
  condensedVersion: number | null;
  surveyState: SurveyState;
  updatedAt: Date;
}

export interface PersonContextStore {
  /** The person's row, or null when they have none. */
  get(subject: string): Promise<PersonContextRecord | null>;
  /**
   * Replace the person's document (sealed; null clears it), raising its
   * version; the new version. The survey is answered by it.
   */
  saveContent(subject: string, sealed: string | null): Promise<number>;
  /**
   * Keep the shorter version written from `version`; false when the
   * document has changed since, and nothing is kept.
   */
  saveCondensed(subject: string, version: number, sealed: string): Promise<boolean>;
  /**
   * Count one prompt the person sent while they have not been asked about
   * themselves. True exactly once: on the prompt that brings the count to
   * `after`, when the survey becomes theirs to be offered.
   */
  claimSurvey(subject: string, after: number): Promise<boolean>;
}
