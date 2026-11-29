import ConnectorIcon from '@/components/connector-icon';
import ConnectorStatusBadge from '@/components/connector-status-badge';
import { ConnectorShell, ConnectorHeading } from './connector-shell';
import CoachTarget from '@/components/coach-marks/anchor';
import AuthorizedPermissions from '@/components/authorized-permissions';
import DisconnectControl from './disconnect-control';
import { ConnectScopePanel, ReconnectScopePanel } from './scope-connect-panel';
import { POWERBI_SCOPE_GROUPS, POWERBI_SCOPE_OPTIONS } from '@/lib/powerbi-scopes';

/**
 * The user's grant on the Power BI app registration — a FOURTH Entra app,
 * connected on its own: Entra mints a token for one API, and a Power BI
 * token carries Power BI's scopes only. The Fabric card's shape: connection
 * state server-rendered, connect link with scope narrowing, confirm-gated
 * disconnect. It has no page of its own; its tools are used from a chat or
 * by an agent.
 */
export default function PowerBiConnector({
  connected,
  displayName,
  ceiling,
  priorScopes,
}: {
  connected: boolean;
  displayName: string | null;
  /** The org's allowed scopes — the most a user can grant. */
  ceiling: string[];
  /** Scopes on the user's previous grant, seeding the picker on reconnect. */
  priorScopes: string[] | null;
}) {
  const authorizePath = `/api/powerbi/authorize`;

  return (
    <ConnectorShell anchor="card-powerbi">
      <div className="flex items-center justify-between gap-4">
        <ConnectorHeading>
          <ConnectorIcon capabilityKey="powerbi" label="Power BI" size={20} />
          Power BI
        </ConnectorHeading>
        <ConnectorStatusBadge connected={connected} />
      </div>

      <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
        {connected && displayName ? (
          <>
            Connected as <strong>{displayName}</strong>. Reports, dashboards, apps and semantic
            models are read on this grant, with the access you have to each in Power BI. Nothing in
            Power BI is changed.
          </>
        ) : (
          'Read your Power BI reports, dashboards and apps: what is on each page, the filters applied, and — where your organization allows it — the data in the semantic models behind them. Nothing in Power BI is changed.'
        )}
      </p>

      {!connected && (
        <ConnectScopePanel
          groups={POWERBI_SCOPE_GROUPS}
          options={POWERBI_SCOPE_OPTIONS}
          ceiling={ceiling}
          priorScopes={priorScopes}
          authorizePath={authorizePath}
          connectLabel="Connect Power BI"
          scopesAnchor="powerbi-scopes"
          connectAnchor="powerbi-connect"
        />
      )}

      {connected && (
        <CoachTarget name="powerbi-scopes">
          <AuthorizedPermissions
            options={POWERBI_SCOPE_OPTIONS}
            authorized={priorScopes}
            connectorLabel="Power BI"
          >
            <ReconnectScopePanel
              groups={POWERBI_SCOPE_GROUPS}
              options={POWERBI_SCOPE_OPTIONS}
              ceiling={ceiling}
              priorScopes={priorScopes}
              authorizePath={authorizePath}
            />
          </AuthorizedPermissions>
        </CoachTarget>
      )}

      {connected && (
        <DisconnectControl
          endpoint={`/api/powerbi/grant`}
          confirmText="Disconnect Power BI? Its tools stop working until you reconnect. Your Microsoft 365 and Fabric connections are not affected."
          buttonLabel="Disconnect Power BI"
        />
      )}
    </ConnectorShell>
  );
}
