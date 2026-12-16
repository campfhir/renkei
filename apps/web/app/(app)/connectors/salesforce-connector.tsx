import ConnectorIcon from '@/components/connector-icon';
import ConnectorStatusBadge from '@/components/connector-status-badge';
import { ConnectorShell, ConnectorHeading } from './connector-shell';
import CoachTarget from '@/components/coach-marks/anchor';
import AuthorizedPermissions from '@/components/authorized-permissions';
import DisconnectControl from './disconnect-control';
import { ConnectScopePanel, ReconnectScopePanel } from './scope-connect-panel';
import { SALESFORCE_CRM_KIND, type SalesforceKind } from '@/lib/salesforce-kinds';

/**
 * invariant: a connection is to one Salesforce connector (one org, production
 * or a sandbox), with the person's own access there. The same card serves
 * the admin connector (`kind`), which only reads.
 */
export default function SalesforceConnector({
  kind = SALESFORCE_CRM_KIND,
  connectorKey,
  name,
  sandbox,
  orgHost,
  connected,
  displayName,
  username,
  ceiling,
  priorScopes,
}: {
  kind?: SalesforceKind;
  connectorKey: string;
  /** example: Production, UAT. */
  name: string;
  sandbox: boolean;
  /** why: the org's My Domain host, so a person signs in to the right org. */
  orgHost: string;
  connected: boolean;
  displayName: string | null;
  username: string | null;
  /** invariant: this connector's allowed capabilities, the most a person can grant. */
  ceiling: string[];
  priorScopes: string[] | null;
}) {
  const admin = kind.key !== SALESFORCE_CRM_KIND.key;
  const base = `${kind.apiBase}/${encodeURIComponent(connectorKey)}`;
  const label = `${kind.label} · ${name}`;

  return (
    <ConnectorShell anchor={admin ? 'card-salesforce-admin' : 'card-salesforce'}>
      <div className="flex items-center justify-between gap-4">
        <ConnectorHeading>
          <ConnectorIcon capabilityKey="salesforce" label="Salesforce" size={20} />
          {label}
          {sandbox && (
            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-900/40 dark:text-amber-200">
              Sandbox
            </span>
          )}
        </ConnectorHeading>
        <ConnectorStatusBadge connected={connected} />
      </div>

      <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
        {connected && displayName ? (
          <>
            Connected as <strong>{displayName}</strong>
            {username && username !== displayName ? <> ({username})</> : null} to{' '}
            <span className="break-words font-mono text-xs">{orgHost}</span>.{' '}
            {admin
              ? 'This org’s setup is read on this connection; changes go through a code space and its pipeline.'
              : 'Records, related records and reports in this org are read and changed on this connection, with the access you have there.'}
          </>
        ) : admin ? (
          <>
            Read how this {sandbox ? 'sandbox' : 'org'} is built — objects, fields, validation
            rules, layouts and permissions — with the Setup permissions you hold. Changes go through
            a code space and its pipeline. You will sign in at{' '}
            <span className="break-words font-mono text-xs">{orgHost}</span>.
          </>
        ) : (
          <>
            Find and update records — standard objects and your organization&apos;s own custom ones
            — log calls and tasks, and run reports and dashboards in this
            {sandbox ? ' sandbox' : ' org'}, without opening Salesforce. Salesforce checks your own
            access on every call. You will sign in at{' '}
            <span className="break-words font-mono text-xs">{orgHost}</span>.
          </>
        )}
      </p>

      {!connected && (
        <ConnectScopePanel
          groups={kind.scopeGroups}
          options={kind.scopeOptions}
          ceiling={ceiling}
          priorScopes={priorScopes}
          authorizePath={`${base}/authorize`}
          connectLabel={`Connect ${label}`}
          scopesAnchor={admin ? 'salesforce-admin-scopes' : 'salesforce-scopes'}
          connectAnchor={admin ? 'salesforce-admin-connect' : 'salesforce-connect'}
        />
      )}

      {connected && (
        <CoachTarget name={admin ? 'salesforce-admin-scopes' : 'salesforce-scopes'}>
          <AuthorizedPermissions
            options={kind.scopeOptions}
            authorized={priorScopes}
            connectorLabel={label}
          >
            <ReconnectScopePanel
              groups={kind.scopeGroups}
              options={kind.scopeOptions}
              ceiling={ceiling}
              priorScopes={priorScopes}
              authorizePath={`${base}/authorize`}
            />
          </AuthorizedPermissions>
        </CoachTarget>
      )}

      {connected && (
        <DisconnectControl
          endpoint={`${base}/grant`}
          confirmText={`Disconnect ${label}? Its tools stop working in this org until you reconnect, and the connection is revoked in Salesforce too. Your other Salesforce connections are not affected.`}
          buttonLabel={`Disconnect ${label}`}
        />
      )}
    </ConnectorShell>
  );
}

/** why: connections to orgs an admin has since removed are shown so a person can revoke them. */
export function SalesforceOrphanedConnections({
  kind = SALESFORCE_CRM_KIND,
  connections,
}: {
  kind?: SalesforceKind;
  connections: { accountId: string; displayName: string; instanceUrl: string }[];
}) {
  return (
    <ConnectorShell>
      <ConnectorHeading>
        <ConnectorIcon capabilityKey="salesforce" label="Salesforce" size={20} />
        {kind.label} connections to removed orgs
      </ConnectorHeading>
      <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
        Your organization no longer has a {kind.label} connector for{' '}
        {connections
          .map((c) => new URL(c.instanceUrl || 'https://unknown.invalid').hostname)
          .join(', ')}
        , so these connections do nothing. Revoke them to remove them from Salesforce too.
      </p>
      <DisconnectControl
        endpoint={`${kind.apiBase}/-/grant`}
        confirmText={`Revoke these ${kind.label} connections? They are removed from Salesforce too.`}
        buttonLabel="Revoke removed-org connections"
      />
    </ConnectorShell>
  );
}
