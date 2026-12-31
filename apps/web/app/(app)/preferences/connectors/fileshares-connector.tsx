/**
 * The file-shares card on the connectors page — where a person connects an
 * org share with their OWN credentials, the same gesture as every OAuth
 * card. This file owns only the static header; the list below it
 * (`FileshareList`) is a client island, since every row manages its own
 * live connect/disconnect/exposure state.
 */

import ConnectorIcon from '@/components/connector-icon';
import { ConnectorShell, ConnectorHeading } from './connector-shell';
import FileshareList, { type ConnectableShareView } from './fileshare-list';

export type { ConnectableShareView } from './fileshare-list';
import { sharesConnectedSummary } from './connector-row.model';

export default function FilesharesConnector({ shares }: { shares: ConnectableShareView[] }) {
  return (
    <ConnectorShell
      anchor="card-fileshares"
      summary={
        shares.length > 0 ? (
          <span className="text-gray-600 dark:text-gray-400">
            {sharesConnectedSummary(
              shares.filter((share) => share.connection !== null).length,
              shares.length
            )}
          </span>
        ) : undefined
      }
    >
      <ConnectorHeading>
        <ConnectorIcon capabilityKey="fileshares" label="File shares" size={20} />
        File shares
      </ConnectorHeading>
      <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">
        Org network shares (SMB/SFTP). Connect each with your own file-server account — what you can
        reach there is what that account can. The checkboxes are what your LLM&apos;s tools may do;
        the servers still have the final say.
      </p>

      <FileshareList shares={shares} />
    </ConnectorShell>
  );
}
