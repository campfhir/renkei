/**
 * What a person has told Renkei about themselves (person_contexts,
 * migration 270): one markdown document each and a shorter version written
 * from it, both sealed under the person's key — the store keeps the sealed
 * text; the delegate opens it (packages/agents/src/person-context.ts).
 */

/**
 * Where the person stands with being asked about themselves: not yet
 * asked, asked and not answered, answered (a document was saved), or
 * turned down for now — asked again at a later count of prompts while one
 * is left (`claimSurvey`).
 */
export type SurveyState = 'pending' | 'offered' | 'answered' | 'dismissed';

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
   * Count one prompt the person sent, until they have answered. A prompt
   * that brings the count to one of `offerAt` offers the questions to
   * someone not yet asked or who turned them down. True while the offer
   * stands after this prompt.
   */
  claimSurvey(subject: string, offerAt: readonly number[]): Promise<boolean>;
  /**
   * The person turned the questions down for now: they are offered again
   * only by a later count (`claimSurvey`). Leaves someone who has answered
   * as they are.
   */
  dismissSurvey(subject: string): Promise<void>;
}
