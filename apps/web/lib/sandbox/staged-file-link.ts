/**
 * invariant: a staged file is found by whose it is, the scratch space it was
 * staged in (a chat's or a space's) and, for an agent's run, the instance the
 * agent is served by. The person is the session's; the other two ride in the
 * link (app/api/sandbox/files/[fileId] reads them back).
 */

const SCOPE = /^(chat|space):[A-Za-z0-9-]{1,64}$/;
const AGENT = /^[A-Za-z0-9-]{1,64}$/;

export interface StagedFilePlace {
  /**
   * invariant: `chat:<id>` or `space:<id>`; absent for the person's own
   * scratch space.
   */
  scope?: string;
  /** invariant: the agent whose runs staged it, when one did. */
  agentId?: string;
}

/** invariant: null where the deployment's public origin is not known. */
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

/** invariant: null when what the link says is not a place at all. */
export function stagedFilePlaceOf(params: URLSearchParams): StagedFilePlace | null {
  const scope = params.get('scope') ?? '';
  const agentId = params.get('agent') ?? '';
  if (scope && !SCOPE.test(scope)) return null;
  if (agentId && !AGENT.test(agentId)) return null;
  return { ...(scope ? { scope } : {}), ...(agentId ? { agentId } : {}) };
}
