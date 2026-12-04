/**
 * Mirth Connect on the connectors page: one row for each of the org's servers,
 * where a person connects it with their OWN Mirth account. This file owns the
 * static heading; what is under it (`MirthList`) is a client island, since
 * it manages its own live connect/disconnect/permission state.
 */

import ConnectorIcon from '@/components/connector-icon';
import ConnectorStatusBadge from '@/components/connector-status-badge';
import { Badge } from '@renkei/ui';
import { ConnectorShell, ConnectorHeading } from './connector-shell';
import MirthList, { type ConnectableMirthInstanceView } from './mirth-list';

export type { ConnectableMirthInstanceView } from './mirth-list';

export default function MirthConnector({
  instance,
  first = true,
}: {
  /** The server this row is for; none when the org has registered no server yet. */
  instance?: ConnectableMirthInstanceView;
  /** The first row of its kind carries the tour's anchors. */
  first?: boolean;
}) {
  if (!instance) {
    return (
      <ConnectorShell anchor="card-mirth">
        <ConnectorHeading>
          <ConnectorIcon capabilityKey="mirth" label="Mirth Connect" size={20} />
          Mirth Connect
        </ConnectorHeading>
        <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">
          Your organization has not registered a Mirth Connect server yet.
        </p>
      </ConnectorShell>
    );
  }

  return (
    <ConnectorShell anchor={first ? 'card-mirth' : undefined}>
      <div className="flex items-center justify-between gap-4">
        <ConnectorHeading>
          <ConnectorIcon capabilityKey="mirth" label="Mirth Connect" size={20} />
          Mirth Connect · {instance.name}
          <Badge tone="neutral" variant="outline">
            {instance.environment}
          </Badge>
        </ConnectorHeading>
        <ConnectorStatusBadge connected={instance.connection !== null} />
      </div>
      <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">
        Connect with your own Mirth account — what you can reach there is what that account can. The
        permissions are what your LLM&apos;s tools may do on this server; Mirth still has the final
        say.
      </p>

      <MirthList instances={[instance]} anchored={first} />
    </ConnectorShell>
  );
}
