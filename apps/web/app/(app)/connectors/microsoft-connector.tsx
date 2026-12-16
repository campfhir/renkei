import ConnectorIcon from '@/components/connector-icon';
import ConnectorStatusBadge from '@/components/connector-status-badge';
import { ConnectorShell, ConnectorHeading } from './connector-shell';
import MicrosoftConnectBody from './microsoft-connect-body';

/**
 * vendor: Microsoft issues a single consent covering every product, and a
 * re-consent replaces it instead of adding to it. So there is exactly one
 * authorize URL, built from the union of every panel's selections.
 *
 * why: one card holding a panel per product. An earlier pass gave each
 * product its own card and Approve button: a per-card URL would carry only
 * that product's scopes, and approving a SharePoint tweak would silently
 * revoke mail, calendar and files, with no error, just tools missing from
 * the list afterwards.
 *
 * why: this component owns only the header and description, which depend on
 * nothing a click changes, so it stays a server component. The live state
 * is in `MicrosoftConnectBody`, a client island.
 */
export default function MicrosoftConnector({
  connected,
  displayName,
  ceiling,
  priorScopes,
  shownKeys,
}: {
  connected: boolean;
  displayName: string | null;
  /** invariant: the org's allowed scopes, the most a person can grant. */
  ceiling: string[];
  priorScopes: string[] | null;
  /**
   * invariant: capability keys of the products this person added or connected.
   * The consent is still one consent: a hidden panel's scopes are not offered,
   * the same as unticking them.
   */
  shownKeys: string[];
}) {
  return (
    <ConnectorShell anchor="card-microsoft">
      <div className="flex items-center justify-between gap-4">
        <ConnectorHeading>
          <ConnectorIcon capabilityKey="microsoft" label="Microsoft 365" size={20} />
          Microsoft 365
        </ConnectorHeading>
        <ConnectorStatusBadge connected={connected} />
      </div>

      <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
        {connected && displayName ? (
          <>
            Connected as <strong>{displayName}</strong>. One connection covers every product below.
          </>
        ) : (
          'Grant Renkei access to your own Microsoft 365. Choose what each product may do, then connect once — Microsoft asks for all of it in a single approval.'
        )}
      </p>

      <MicrosoftConnectBody
        connected={connected}
        ceiling={ceiling}
        priorScopes={priorScopes}
        shownKeys={shownKeys}
      />
    </ConnectorShell>
  );
}
