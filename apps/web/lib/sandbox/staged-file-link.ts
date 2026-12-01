/**
 * The link a person follows to open a file staged in their scratch space
 * (app/api/sandbox/files/[fileId]): what a card offers in place of
 * drawing the document, and what the route reads back out of it.
 *
 * A staged file is found by whose it is, the scratch space it was staged
 * in (a chat's or a project's) and, for an agent's run, the instance the
 * agent is served by. The person is the session's; the other two ride in
 * the link.
 */

const SCOPE = /^(chat|project):[A-Za-z0-9-]{1,64}$/;
const AGENT = /^[A-Za-z0-9-]{1,64}$/;

export interface StagedFilePlace {
  /** The scratch space within the person's: `chat:<id>` or `project:<id>`; absent for their own. */
  scope?: string;
  /** The agent whose runs staged it, when one did. */
  agentId?: string;
}

/** The absolute link to a staged file, or null where the deployment's public origin is not known. */
export function stagedFileLink(
  origin: string | undefined,
  fileId: string,
  place: StagedFilePlace
): string | null {
  if (!origin || !fileId) return null;
  const query = new URLSearchParams({
    ...(place.scope ? { scope: place.scope } : {}),
    ...(place.agentId ? { agent: place.agentId } : {}),
  }).toString();
  const base = `${origin.replace(/\/+$/, '')}/api/sandbox/files/${encodeURIComponent(fileId)}`;
  return query ? `${base}?${query}` : base;
}

/** Where the link says the file is; null when what it says is not a place at all. */
export function stagedFilePlaceOf(params: URLSearchParams): StagedFilePlace | null {
  const scope = params.get('scope') ?? '';
  const agentId = params.get('agent') ?? '';
  if (scope && !SCOPE.test(scope)) return null;
  if (agentId && !AGENT.test(agentId)) return null;
  return { ...(scope ? { scope } : {}), ...(agentId ? { agentId } : {}) };
}
