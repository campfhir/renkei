import React from 'react';
import { redirect, notFound } from 'next/navigation';
import Link from 'next/link';
import { getOrgSettings } from '@renkei/settings';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { resolvePublicOrigin } from '@/lib/public-origin';
import { definitionFor } from '@/lib/connectors/definitions';
import BackLink from '@/components/back-link';
import ConnectorIcon from '@/components/connector-icon';
import AvailabilityToggles from '../availability-toggles';
import AudienceControl from './audience-control';
import { observedIdpGroups } from '@/lib/identity';
import { getTenantOidcClaims } from '@/lib/tenant-operations';
import CoachTarget from '@/components/coach-marks/anchor';
import { cardClass, Notice } from '@renkei/ui';
import { ZOOM } from '@renkei/provider-grants';
import { ZOOM_CONNECTOR } from '@/lib/zoom-app';
import { missingScopesFor } from '@/lib/connectors/missing-scopes';
import { instanceKey } from '@/lib/connectors/instance-keys';
import { TOOL_SETUP_SPECS } from '../forms/tool-setup-specs';
import { listSalesforceConnectors } from '@/lib/salesforce-app';
import { SALESFORCE_ADMIN_KIND, SALESFORCE_CRM_KIND } from '@/lib/salesforce-kinds';

/**
 * One connector's page: its credentials form, and the org-wide switches
 * for the capabilities it provisions. Addressable — /admin/connectors/zoom
 * is a link somebody can be sent — which is what the catalog list is for.
 */
export default async function AdminConnectorPage({
  params,
}: {
  params: Promise<{ configKey: string }>;
}): Promise<React.ReactNode> {
  const { configKey } = await params;
  if (!(await checkAccess([ROLE_OPERATOR]))) {
    redirect(`/admin`);
  }

  const definition = definitionFor(configKey);
  if (!definition) notFound();
  if (definition.manageHref) redirect(definition.manageHref());

  const origin = await resolvePublicOrigin();
  const settings = await getOrgSettings();
  const disabledConnectors = settings.ok ? settings.val.disabledConnectors : [];
  const audiences = settings.ok ? settings.val.connectorAudiences : {};
  const [observedGroups, oidcClaims] = await Promise.all([
    observedIdpGroups('', 10_000),
    getTenantOidcClaims(),
  ]);
  // null: no groups claim is configured, so nobody is in any group and a
  // restricted audience closes the connector to everyone. The control says so.
  const groupsClaim = (oidcClaims.ok ? oidcClaims.val?.groupsClaim : null) || null;
  // Each Salesforce org is a connector of its own, with its own audience
  // beside the one for the connector type as a whole.
  const salesforceKind = [SALESFORCE_CRM_KIND, SALESFORCE_ADMIN_KIND].find(
    (kind) => kind.key === configKey
  );
  const salesforceOrgs = salesforceKind ? await listSalesforceConnectors(salesforceKind) : [];
  // Zoom mints only the scopes on the organization's Marketplace app: what
  // people asked for and did not get is the admin's to fix, so it is said here.
  const zoomMissing = configKey === ZOOM_CONNECTOR ? await missingScopesFor(ZOOM) : null;
  const Form = definition.adminForm;
  const togglable = definition.entries.filter((entry) => entry.togglable);
  // One switch per capability key, listed once.
  const seen = new Set<string>();
  const switches = togglable
    .filter((entry) => {
      if (seen.has(entry.capabilityKey)) return false;
      seen.add(entry.capabilityKey);
      return true;
    })
    .map((entry) => ({
      capabilityKey: entry.capabilityKey,
      label: entry.label,
      toolPrefix: togglable
        .filter((product) => product.capabilityKey === entry.capabilityKey)
        .map((product) => product.toolPrefix)
        .join(', '),
    }));

  // A setup by tool lays the tools beside the scopes they need, and takes the room.
  const width = Object.hasOwn(TOOL_SETUP_SPECS, configKey) ? 'max-w-5xl' : 'max-w-3xl';

  return (
    <div className={`${width} space-y-6`}>
      <div>
        <div className="mb-1 flex items-center gap-2">
          <BackLink href={`/admin/connectors`} label="All connectors" />
          <ConnectorIcon
            capabilityKey={definition.entries[0].capabilityKey}
            label={definition.label}
            size={22}
            maxWidth={88}
          />
          <h1 className="min-w-0 truncate text-xl font-bold">{definition.label}</h1>
        </div>
        <p className="text-sm text-gray-600 dark:text-gray-400">
          {definition.entries.length === 1
            ? definition.entries[0].summary
            : `One registration provisions ${definition.entries.map((entry) => entry.label).join(', ')}.`}
        </p>
      </div>

      {zoomMissing && (
        <Notice tone="warning" data-testid="missing-scopes">
          <strong>
            {zoomMissing.people === 1
              ? '1 person connected Zoom without permissions they asked for.'
              : `${zoomMissing.people} people connected Zoom without permissions they asked for.`}
          </strong>{' '}
          Zoom only grants scopes that exist on your Marketplace app, so the tools needing these are
          not offered to them:
          <code className="mt-1 block font-mono text-xs">{zoomMissing.scopes.join(' ')}</code>
          Add them to the Marketplace app (Scopes → Add Scopes). Each person then disconnects Zoom
          and connects it again.
        </Notice>
      )}

      <CoachTarget name="admin-connector-form">
        {Form ? (
          <Form origin={origin} />
        ) : (
          <section className={`${cardClass()} text-sm text-gray-600 dark:text-gray-400`}>
            Nothing to configure: Renkei provides this connector without credentials.
          </section>
        )}
      </CoachTarget>

      {switches.length > 0 && (
        <AvailabilityToggles initialDisabled={disabledConnectors} products={switches} />
      )}

      {switches.map((product) => (
        <AudienceControl
          key={product.capabilityKey}
          capabilityKey={product.capabilityKey}
          label={product.label}
          initialValues={audiences[product.capabilityKey] ?? []}
          groupsClaim={groupsClaim}
          observedGroups={observedGroups.length}
        />
      ))}

      {salesforceKind &&
        salesforceOrgs.map((org) => {
          const capabilityKey = instanceKey(salesforceKind.key, org.key);
          return (
            <AudienceControl
              key={capabilityKey}
              capabilityKey={capabilityKey}
              label={`${salesforceKind.label} · ${org.name}`}
              initialValues={audiences[capabilityKey] ?? []}
              groupsClaim={groupsClaim}
              observedGroups={observedGroups.length}
            />
          );
        })}

      <p className="text-xs text-gray-500 dark:text-gray-400">
        People connect their own account from{' '}
        <Link href={`/preferences/connectors`} className="underline">
          Connectors
        </Link>
        , where this appears in their catalog once it is enabled here.
      </p>
    </div>
  );
}
