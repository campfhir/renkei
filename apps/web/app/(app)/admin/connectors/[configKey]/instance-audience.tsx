import React from 'react';
import { getOrgSettings } from '@renkei/settings';
import { observedIdpGroups } from '@/lib/identity';
import { getTenantOidcClaims } from '@/lib/tenant-operations';
import { instanceKey, type ServerProduct } from '@/lib/connectors/instance-keys';
import AudienceControl from './audience-control';

/**
 * why: each Mirth Connect or ADManager Plus server is a connector of its own,
 * so its audience is its own too: the same control a product's setup page
 * carries, saved under the server's key.
 */
export default async function InstanceAudience({
  product,
  instanceId,
  label,
}: {
  product: ServerProduct;
  instanceId: string;
  /** why: the page already names the server; this is only what the control calls it. */
  label: string;
}): Promise<React.ReactNode> {
  const capabilityKey = instanceKey(product, instanceId);
  const [settings, observedGroups, oidcClaims] = await Promise.all([
    getOrgSettings(),
    observedIdpGroups('', 10_000),
    getTenantOidcClaims(),
  ]);
  const audiences = settings.ok ? settings.val.connectorAudiences : {};
  return (
    <AudienceControl
      capabilityKey={capabilityKey}
      label={label}
      initialValues={audiences[capabilityKey] ?? []}
      // invariant: null means no groups claim is configured, so a restricted
      // audience closes the server to everyone. The control says so.
      groupsClaim={(oidcClaims.ok ? oidcClaims.val?.groupsClaim : null) || null}
      observedGroups={observedGroups.length}
    />
  );
}
