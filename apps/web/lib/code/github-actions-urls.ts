/**
 * invariant: pure, so the Actions page can link to these.
 *
 * why: the secrets page is linked because this app lists a secret by name but
 * cannot set it (see github-actions.ts).
 */

function repoRoot(fullName: string): string | null {
  const [owner, repo, ...rest] = fullName.split('/');
  if (!owner || !repo || rest.length > 0) return null;
  return `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

export function actionsUrl(fullName: string): string | null {
  const root = repoRoot(fullName);
  return root ? `${root}/actions` : null;
}

export function actionsSecretsUrl(fullName: string): string | null {
  const root = repoRoot(fullName);
  return root ? `${root}/settings/secrets/actions` : null;
}
