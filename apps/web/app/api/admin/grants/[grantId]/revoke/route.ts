import { NextRequest, NextResponse } from 'next/server';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { getDataStore } from '@renkei/db';
import { recordAuditEvent } from '@/lib/audit-events';
import { invalidateToolCatalogCache } from '@/lib/mcp-tools/tool-catalog';
import { grantProviderLabel, GRANT_PROVIDER_LABELS } from '@/lib/provider-labels';

/**
 * why: an admin revoke is containment (cut Renkei's access now), not the
 * user's own tidy exit, so it stays deliberately blunt: it deletes only the
 * stored credential. The per-provider self-disconnect routes carry the deeper
 * cleanup (subscriptions, indexed chunks).
 *
 * vendor: the provider's revocation endpoint is not called here, so the
 * provider keeps its own record of the authorization until the user withdraws
 * it there. The delegate's `grant/revoke` calls it for Zoom, Salesforce,
 * OnBase and remote MCP servers on a person's own disconnect; GitHub,
 * Microsoft and Atlassian are revoked nowhere.
 *
 * invariant: `provider` in the body is 'atlassian' when absent, the shape the
 * old Jira-only page sent.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ grantId: string }> }
): Promise<NextResponse> {
  const { grantId } = await params;
  const access = await checkAccess([ROLE_OPERATOR]);
  if (!access) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body: unknown = await request.json().catch(() => null);
  const requested: { provider?: unknown } = typeof body === 'object' && body !== null ? body : {};
  const provider = typeof requested.provider === 'string' ? requested.provider : 'atlassian';
  if (!(provider in GRANT_PROVIDER_LABELS)) {
    return NextResponse.json({ error: 'Unknown provider' }, { status: 400 });
  }

  // why: an access or refresh token issued to the subject keeps naming them
  // as the caller for up to its lifetime, and the admin pressed this to cut
  // access now, not at the next expiry. So the subject's MCP bearer
  // credentials go with the grant, every client's: one revoke, no survivors.
  const grant = await getDataStore().orgAccess.revokeGrant(provider, grantId);
  if (!grant) {
    return NextResponse.json({ error: 'Grant not found' }, { status: 404 });
  }

  recordAuditEvent({
    actorSubject: access.subject,
    action: 'connector.disconnected',
    targetKind: 'connector',
    targetLabel: provider,
    // why: whose access died, and that it was not their own doing: the two
    // things the person will ask when their tools stop working.
    details: { byAdmin: true, subject: grant.subject, account: grant.displayName },
  });
  // why: the grant's own subject lost the connector, not the admin who
  // revoked it. A grant from before per-user ownership can carry no subject
  // at all, in which case there is no cached caller to invalidate.
  if (grant.subject) invalidateToolCatalogCache(grant.subject);

  return NextResponse.json({
    success: true,
    // why: honest about what happened: our copy of the credential is gone and
    // the person's MCP sessions with it; the provider still lists the
    // authorization (and an issued token stays valid there until it expires)
    // until the person, or an admin at the provider, withdraws it.
    message: `${grantProviderLabel(provider)} access for ${grant.displayName ?? grantId} was removed from Renkei. The provider's own authorization is not revoked: withdraw it at ${grantProviderLabel(provider)} to end it there.`,
  });
}
