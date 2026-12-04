/**
 * ADManager Plus on the connectors page: one row for each of the org's servers,
 * where a person connects it with their OWN authtoken. This file owns the
 * static heading; what is under it (`AdManagerList`) is a client island, since
 * it manages its own live connect/disconnect/permission state.
 */

import ConnectorIcon from '@/components/connector-icon';
import ConnectorStatusBadge from '@/components/connector-status-badge';
import { Badge } from '@renkei/ui';
import { ConnectorShell, ConnectorHeading } from './connector-shell';
import AdManagerList, { type ConnectableAdManagerInstanceView } from './admanager-list';

export type { ConnectableAdManagerInstanceView } from './admanager-list';

export default function AdManagerConnector({
  instance,
  first = true,
}: {
  /** The server this row is for; none when the org has registered no server yet. */
  instance?: ConnectableAdManagerInstanceView;
  /** The first row of its kind carries the tour's anchors. */
  first?: boolean;
}) {
  if (!instance) {
    return (
      <ConnectorShell anchor="card-admanager">
        <ConnectorHeading>
          <ConnectorIcon capabilityKey="admanager" label="ADManager Plus" size={20} />
          ADManager Plus
        </ConnectorHeading>
        <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">
          Your organization has not registered an ADManager Plus server yet.
        </p>
      </ConnectorShell>
    );
  }

  return (
    <ConnectorShell anchor={first ? 'card-admanager' : undefined}>
      <div className="flex items-center justify-between gap-4">
        <ConnectorHeading>
          <ConnectorIcon capabilityKey="admanager" label="ADManager Plus" size={20} />
          ADManager Plus · {instance.name}
          <Badge tone="neutral" variant="outline">
            {instance.environment}
          </Badge>
        </ConnectorHeading>
        <ConnectorStatusBadge connected={instance.connection !== null} />
      </div>
      <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">
        Connect with your own technician authtoken — what you can reach there is what that token
        can. The permissions are what your LLM&apos;s tools may attempt on this server; ADManager
        Plus still has the final say.
      </p>

      <AdManagerList instances={[instance]} anchored={first} />
    </ConnectorShell>
  );
}
