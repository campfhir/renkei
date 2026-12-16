/**
 * invariant: as stored in agents.review_notes. Newer notes carry a suggested
 * fix beside the issue and older rows are bare strings; both parse here so
 * every reader shows whatever a row holds.
 */

export interface ReviewNote {
  issue: string;

  fix?: string;
}

export function parseReviewNotes(value: unknown): ReviewNote[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry): ReviewNote[] => {
    if (typeof entry === 'string' && entry.trim()) return [{ issue: entry }];
    if (typeof entry === 'object' && entry !== null) {
      const note: { issue?: unknown; fix?: unknown } = entry;
      if (typeof note.issue === 'string' && note.issue.trim()) {
        return [
          {
            issue: note.issue,
            ...(typeof note.fix === 'string' && note.fix.trim() ? { fix: note.fix } : {}),
          },
        ];
      }
    }
    return [];
  });
}
