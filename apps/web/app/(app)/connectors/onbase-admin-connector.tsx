import ConnectorIcon from '@/components/connector-icon';
import ConnectorStatusBadge from '@/components/connector-status-badge';
import { ConnectorShell, ConnectorHeading } from './connector-shell';
import CoachTarget from '@/components/coach-marks/anchor';
import DisconnectControl from './disconnect-control';
import { buttonClass } from '@renkei/ui';

/**
 * why: a separate Hyland OAuth client and grant from OnBase
 * (onbase-connector.tsx), and a person may connect one without the other,
 * so this is a near-duplicate component instead of a shared one.
 *
 * vendor: the Hyland IdP exposes one opaque Administration API scope, so
 * consent is all-or-nothing prose with no scope picker.
 */
export default function OnBaseAdminConnector({
  connected,
  displayName,
}: {
  connected: boolean;
  displayName: string | null;
}) {
  return (
    <ConnectorShell anchor="card-onbase-admin">
      <div className="flex items-center justify-between gap-4">
        <ConnectorHeading>
          {/*
            why: resolves to the same Hyland mark as OnBase via connector-logos'
            LOGO_FILE map: same vendor and product, its Administration surface.
          */}
          <ConnectorIcon capabilityKey="onbase-admin" label="OnBase Administration" size={20} />
          OnBase Administration
        </ConnectorHeading>
        <ConnectorStatusBadge connected={connected} />
      </div>

      <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
        {connected && displayName ? (
          <>
            Connected as <strong>{displayName}</strong>. MCP tools can create and configure document
            types, keyword types and their assignments in your organization&apos;s OnBase as you.
          </>
        ) : (
          "Grant Renkei access to configure your organization's OnBase as you: create and update " +
          'document types and keyword types, and change which keywords a document type has. ' +
          "You sign in on your organization's own Hyland identity provider."
        )}
      </p>

      {!connected && (
        <CoachTarget name="onbase-admin-connect" as="span" className="mt-3 inline-block">
          <a href={`/api/onbase-admin/authorize`} className={buttonClass('primary', 'lg')}>
            Connect OnBase Administration
          </a>
        </CoachTarget>
      )}

      {connected && (
        <DisconnectControl
          endpoint={`/api/onbase-admin/grant`}
          confirmText="Disconnect your OnBase Administration account? The onbase_admin_* MCP tools stop working until you reconnect."
          buttonLabel="Disconnect OnBase Administration"
        />
      )}
    </ConnectorShell>
  );
}
