/**
 * invariant: a plain file name under `.github/workflows/`, yaml or yml, as
 * the Actions page and its route both accept it.
 *
 * why: pure, so the page's model can say whether Commit is allowed with the
 * same rule the server enforces.
 */

export const WORKFLOWS_DIRECTORY = '.github/workflows';

/** example: `ci.yml`; null for anything not shaped like it. */
export function workflowFileName(raw: string): string | null {
  const name = raw.trim();
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.ya?ml$/i.test(name) && !name.includes('..')
    ? name
    : null;
}
