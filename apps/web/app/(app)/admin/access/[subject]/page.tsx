import React from 'react';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import TokenLimitsCard from '@/components/token-limits-card';
import { readOwnTokenLimits } from '@/lib/token-limits/own';
import { Badge, buttonClass, cardClass } from '@renkei/ui';
import ConnectorIcon from '@/components/connector-icon';
import LocalTime from '@/components/local-time';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { grantProviderLabel } from '@/lib/provider-labels';
import PasswordResetButton from '../password-reset-button';
import { loadAccessPeople } from '../people';
import PersonRoles from '../person-roles';
import ResetSecondStepButton from '../reset-second-step-button';
import { resetOffered } from '../reset-second-step-button.model';
import RevokeGrantButton from '../revoke-grant-button';
import RevokeSessionsButton from '../revoke-sessions-button';
import ShredKeyButton from '../shred-key-button';
import { StandingButton, StopWebhooksButton } from '../standing-buttons';
import { standingOffered, stopWebhooksOffered } from '../standing-buttons.model';
import { removeKeyOffered } from '../shred-key-button.model';
import VerifyEmailButton from '../verify-email-button';

/** provider_grants.provider → the icon the connector catalog uses. */
const PROVIDER_ICON_KEY: Record<string, string> = {
  atlassian: 'jira',
  'atlassian-jsm': 'jsm',
  'atlassian-confluence': 'atlassian-confluence',
  'atlassian-bitbucket': 'atlassian-bitbucket',
  'atlassian-admin': 'jira-admin',
  microsoft: 'microsoft',
  'entra-developer': 'entra-developer',
  fabric: 'fabric',
  powerbi: 'powerbi',
  webex: 'webex',
  zoom: 'zoom',
  onbase: 'onbase',
  'onbase-admin': 'onbase-admin',
};

/**
 * Access › one person: their roles, the tokens they have used against
 * their limits (boosts included), what an administrator does for them
 * (sign them out, hand over a password link, remove a lost key), and
 * each connector they hold with its disconnect. Disconnecting cuts
 * Renkei's access at once; the person can reconnect any time.
 */
export default async function PersonPage({
  params,
}: {
  params: Promise<{ subject: string }>;
}): Promise<React.ReactNode> {
  const subject = decodeURIComponent((await params).subject);
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) redirect(`/admin`);
  const { people, roles } = await loadAccessPeople(new Date());
  const person = people.find((listed) => listed.subject === subject);
  if (!person) notFound();

  const limits = await readOwnTokenLimits(person.subject);
  const own = person.subject === session.subject;
  const offersReset = resetOffered(person.subject, session.subject, person.hasPassword);
  return (
    <div className="max-w-3xl space-y-4">
      <Link
        href="/admin/access"
        className="text-sm text-blue-600 hover:underline dark:text-blue-400"
      >
        ← Access
      </Link>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-bold">
            <span className="truncate">{person.name}</span>
            {person.deactivated && <Badge tone="red">Deactivated</Badge>}
          </h1>
          {person.email && person.email !== person.name && (
            <p className="break-all text-sm text-gray-600 dark:text-gray-400">{person.email}</p>
          )}
        </div>
        <Link
          href={`/admin/usage?user=${encodeURIComponent(person.subject)}`}
          className={buttonClass('secondary')}
        >
          Usage
        </Link>
      </div>

      <section aria-labelledby="person-roles" className={cardClass()}>
        <h2 id="person-roles" className="mb-1 font-semibold">
          Roles
        </h2>
        <PersonRoles
          subject={person.subject}
          displayName={person.name}
          roles={roles}
          held={{
            given: person.given,
            permissions: person.permissions,
            external: person.external,
          }}
          editable={!own}
        />
      </section>

      {limits && (
        <TokenLimitsCard
          limits={limits}
          of={person.name}
          action={
            <Link href="/admin/token-limits" className={buttonClass('secondary', 'sm')}>
              Limits
            </Link>
          }
        />
      )}

      <section aria-labelledby="person-account" className={cardClass()}>
        <h2 id="person-account" className="mb-1 font-semibold">
          Account
        </h2>
        <p className="flex flex-wrap items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
          {person.lastActive ? (
            <span>
              Last active <LocalTime at={person.lastActive} format="date" />
            </span>
          ) : (
            <span>Never signed in</span>
          )}
          {person.webhooksStopped && !person.deactivated && (
            <Badge tone="neutral" size="sm">
              Webhooks stopped
            </Badge>
          )}
        </p>
        {person.unverified && <VerifyEmailButton subject={person.subject} />}
        {!own && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <RevokeSessionsButton subject={person.subject} displayName={person.name} />
            {offersReset && (
              <PasswordResetButton subject={person.subject} displayName={person.name} />
            )}
            {offersReset && (
              <ResetSecondStepButton subject={person.subject} displayName={person.name} />
            )}
            {removeKeyOffered(person.subject, session.subject, person.hasKey) && (
              <ShredKeyButton subject={person.subject} displayName={person.name} />
            )}
            {stopWebhooksOffered(person) && (
              <StopWebhooksButton subject={person.subject} displayName={person.name} />
            )}
            {standingOffered(person.subject, session.subject) && (
              <StandingButton
                subject={person.subject}
                displayName={person.name}
                deactivated={person.deactivated}
              />
            )}
          </div>
        )}
      </section>

      <section aria-labelledby="person-connectors" className={cardClass()}>
        <h2 id="person-connectors" className="mb-1 font-semibold">
          Connectors
        </h2>
        {person.grants.length === 0 ? (
          <p className="text-sm text-gray-600 dark:text-gray-400">No connectors linked</p>
        ) : (
          <ul className="divide-y divide-gray-100 dark:divide-gray-900">
            {person.grants.map((grant) => (
              <li
                key={`${grant.provider}:${grant.accountId}`}
                className="flex items-center gap-3 py-2 text-sm"
              >
                <ConnectorIcon
                  capabilityKey={PROVIDER_ICON_KEY[grant.provider] ?? grant.provider}
                  label={grantProviderLabel(grant.provider)}
                  size={16}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{grantProviderLabel(grant.provider)}</span>
                  <span className="block truncate text-xs text-gray-500">
                    {grant.displayName ?? grant.accountId}
                  </span>
                </span>
                {grant.expired ? (
                  <Badge tone="amber">Expired</Badge>
                ) : (
                  <span className="text-xs text-gray-500">
                    <LocalTime at={grant.expiresAt} format="date" />
                  </span>
                )}
                <RevokeGrantButton
                  provider={grant.provider}
                  providerLabel={grantProviderLabel(grant.provider)}
                  accountId={grant.accountId}
                  displayName={person.name}
                />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
