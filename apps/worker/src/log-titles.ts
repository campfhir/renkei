/**
 * why: "indexed 1 doc(s) from EpicForNEMS / Documents" tells you a number and a
 * container, not which document, the one thing you want when asking whether
 * what you just edited made it in. The handlers already hold every title.
 *
 * security: titles only. A document's name makes the line actionable; its
 * contents are what the admin-facing surfaces are carefully kept free of, and a
 * log line is not the place to relax that.
 *
 * why: bounded. A round can enqueue hundreds of documents, and a log line that
 * grows with the library is one nobody reads and a row nobody wants to store,
 * so it lists a few and counts the rest.
 */

/** invariant: how many titles a line names before it starts counting instead. */
export const MAX_LOGGED_TITLES = 5;

/** why: capped so one pathological filename cannot dominate the line. */
const MAX_TITLE_LENGTH = 120;

function tidy(title: string): string {
  const trimmed = title.trim().replace(/\s+/g, ' ');
  if (trimmed.length <= MAX_TITLE_LENGTH) return trimmed;
  return `${trimmed.slice(0, MAX_TITLE_LENGTH - 1)}…`;
}

/**
 * invariant: never empty. A template that names this must not be able to
 * degrade into a stray `{placeholder}` (the log-template-fields lint rule says
 * why that is not hypothetical).
 */
export function summariseTitles(kept: readonly string[], total: number): string {
  if (kept.length === 0) return 'no titles recorded';
  const remaining = Math.max(0, total - kept.length);
  return remaining > 0 ? `${kept.join(', ')} and ${remaining} more` : kept.join(', ');
}

/**
 * why: the total is counted separately from the kept list so "and 40 more"
 * stays truthful when the list is full.
 */
export class TitleList {
  private readonly kept: string[] = [];
  private total = 0;

  add(title: string | null | undefined): void {
    const value = typeof title === 'string' ? tidy(title) : '';
    if (!value) return;
    this.total += 1;
    if (this.kept.length < MAX_LOGGED_TITLES) this.kept.push(value);
  }

  titles(): string[] {
    return [...this.kept];
  }

  summary(): string {
    return summariseTitles(this.kept, this.total);
  }
}
