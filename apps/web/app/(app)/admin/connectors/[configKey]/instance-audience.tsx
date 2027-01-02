import { has } from '@/lib/permissions';
import React from 'react';
import { getOrgSettings } from '@renkei/settings';
import { getDataStore } from '@renkei/db';
import { instanceKey, type ServerProduct } from '@/lib/connectors/instance-keys';
import AudienceControl from './audience-control';

/**
 * Who may use one Mirth Connect or ADManager Plus server. Each server is a
 * connector of its own, so its audience is its own too: the same control a
 * product's setup page carries, saved under the server's key.
 */
export default async function InstanceAudience({
  product,
  instanceId,
  label,
}: {
  product: ServerProduct;
  instanceId: string;
  /** What the control calls the server; the page already names it. */
  label: string;
}): Promise<React.ReactNode> {
  const capabilityKey = instanceKey(product, instanceId);
  const [settings, roles] = await Promise.all([getOrgSettings(), getDataStore().roles.list()]);
  const audiences = settings.ok ? settings.val.connectorAudiences : {};
  return (
    <AudienceControl
      capabilityKey={capabilityKey}
      label={label}
      initialValues={audiences[capabilityKey] ?? []}
      roles={roles.map(({ id, name, permissions }) => ({
        id,
        name,
        connectors: has(permissions, 'connectors.use'),
      }))}
    />
  );
}
