/**
 * why: two places build the per-caller capability projection, the MCP
 * endpoint and the tool catalog that feeds the tools page, the chat and the
 * agent builder. They used to build it separately, which is how the catalog
 * came to omit roles while the endpoint honoured them. One constructor, so
 * the list a person is shown and the list their client is served cannot
 * drift again.
 */

import { createProjection, type CapabilityProjection } from '@renkei/capability-registry';
import type { OrgSettings } from '@renkei/settings';
import type { AudienceResolution } from '@/lib/connectors/audience';
import { withinInstances } from '@/lib/connectors/instance-keys';
import { provisionedConnectorsFor, type ConnectorAvailability } from './registry';

export function buildProjection(input: {
  settings: Pick<OrgSettings, 'readOnly' | 'disabledConnectors' | 'disabledTools'>;
  availability: ConnectorAvailability;
  /** invariant: empty when the roles are unknown, which hides role-gated tools. */
  roles: readonly string[];
  audience: AudienceResolution;
  /** invariant: the only servers and orgs the caller's token may reach; absent means every one. */
  connectorInstances?: readonly string[];
}): CapabilityProjection {
  return createProjection(
    {
      readOnly: input.settings.readOnly,
      // why: the org admin's org-wide off switch (Connector setup). Unlike
      // narrowing the scope ceiling, this touches no grant, so flipping it
      // back restores the tools without anyone reconnecting.
      disabledConnectors: input.settings.disabledConnectors,
      // invariant: a tool's capability id is its name, so the tools an admin
      // unticked on a connector's setup page go in as they are.
      disabledCapabilities: input.settings.disabledTools,
      // security: the caller's share of a connector scoped to an audience is
      // resolved from their recorded identity, never their token.
      restrictedConnectors: input.audience.restrictedConnectors,
    },
    {
      // security: a server the token was not given is as good as not
      // connected: a call naming it is refused (registry.ts instanceAllowed).
      provisionedConnectors: provisionedConnectorsFor(input.availability).filter((key) =>
        withinInstances(key, input.connectorInstances)
      ),
      // todo: per-capability user expose/hide choices arrive with the preferences UI.
      hiddenCapabilities: [],
      roles: input.roles,
      allowedConnectors: input.audience.allowedConnectors,
      // invariant: an organization account's ceiling: reading only, where it says so.
      readOnlyConnectors: input.availability.readOnlyConnectors ?? [],
    }
  );
}
