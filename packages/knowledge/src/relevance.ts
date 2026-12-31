/**
 * Cosine distance as a word a person (or a model) can act on.
 *
 * The raw number is backwards (smaller is closer), unitless, and — the
 * part that bit us — model-dependent: text-embedding-3 puts genuinely good
 * matches at 0.5–0.7, where a bge or e5 model puts them under 0.3. Fixed
 * bands read one of those models correctly and call the other's best hits
 * "weak". So the bands are relative to the org's configured cutoff when it
 * has one (see `KnowledgeTuning.maxDistance`): the cutoff is where an
 * admin decided matches stop being worth showing, and everything closer
 * is graded against it. The fixed bands remain the default for orgs that
 * have not calibrated.
 */

export type Relevance = 'strong' | 'good' | 'possible' | 'weak';

/** The bands used when no cutoff is configured — right for cosine-normalised models around bge/e5. */
export const DEFAULT_RELEVANCE_BANDS = { strong: 0.25, good: 0.4, possible: 0.55 } as const;

/** Where each band ends, as a fraction of the configured cutoff. */
const RELATIVE_BANDS = { strong: 0.5, good: 0.75, possible: 1 } as const;

export const RELEVANCE_LABELS: Record<Relevance, string> = {
  strong: 'Strong match',
  good: 'Good match',
  possible: 'Possible match',
  weak: 'Weak match',
};

/** How many of the query's words a hit holds: all of them, at least half, or it was found by meaning alone. */
export type WordsMatched = 'all' | 'some' | 'none';

/**
 * Past this distance a hit found by meaning alone is not listed: where
 * "good" ends, as a fraction of the configured cutoff. The nearest vectors
 * are near whatever was asked, so everything up to the cutoff is far more
 * than what answers the question. Null with no cutoff configured.
 */
export function closeDistance(maxDistance?: number | null): number | null {
  return typeof maxDistance === 'number' && Number.isFinite(maxDistance) && maxDistance > 0
    ? maxDistance * RELATIVE_BANDS.good
    : null;
}

const ORDER: readonly Relevance[] = ['weak', 'possible', 'good', 'strong'];
const atLeast = (grade: Relevance, floor: Relevance): Relevance =>
  ORDER.indexOf(grade) < ORDER.indexOf(floor) ? floor : grade;

/**
 * The distance's band, raised by the words: a hit holding every word of
 * the query is a good match however far its vector sits, and one holding
 * most of them is at least a possible one.
 */
export function relevanceOf(
  distance: number,
  maxDistance?: number | null,
  words: WordsMatched = 'none'
): Relevance {
  const byDistance = distanceBand(distance, maxDistance);
  if (words === 'all') return atLeast(byDistance, 'good');
  if (words === 'some') return atLeast(byDistance, 'possible');
  return byDistance;
}

function distanceBand(distance: number, maxDistance?: number | null): Relevance {
  if (!Number.isFinite(distance)) return 'weak';
  const bands =
    typeof maxDistance === 'number' && Number.isFinite(maxDistance) && maxDistance > 0
      ? {
          strong: maxDistance * RELATIVE_BANDS.strong,
          good: maxDistance * RELATIVE_BANDS.good,
          possible: maxDistance * RELATIVE_BANDS.possible,
        }
      : DEFAULT_RELEVANCE_BANDS;
  if (distance <= bands.strong) return 'strong';
  if (distance <= bands.good) return 'good';
  if (distance <= bands.possible) return 'possible';
  return 'weak';
}
