'use client';

import { FormEvent, ReactNode, useEffect, useMemo, useReducer } from 'react';
import {
  ATLASSIAN_SCOPE_OPTIONS,
  ATLASSIAN_SCOPE_GROUPS,
  ATLASSIAN_JSM_SCOPE_OPTIONS,
  ATLASSIAN_JSM_SCOPE_GROUPS,
  ATLASSIAN_CONFLUENCE_SCOPE_OPTIONS,
  ATLASSIAN_CONFLUENCE_SCOPE_GROUPS,
  ATLASSIAN_BITBUCKET_SCOPE_OPTIONS,
  ATLASSIAN_BITBUCKET_SCOPE_GROUPS,
  ATLASSIAN_ADMIN_SCOPE_OPTIONS,
  ATLASSIAN_ADMIN_SCOPE_GROUPS,
  ATLASSIAN_OFFLINE_SCOPE,
  BITBUCKET_ACCOUNT_SCOPE,
} from '@/lib/atlassian-scopes';
import type { ScopeGroup, ScopeOption } from '@/lib/scope-catalog';
import ScopePicker from '@/components/scope-picker';
import ExternalLink from '@/components/external-link';
import {
  appRegistrationReducer,
  BITBUCKET_WEBHOOK_HEADER,
  BITBUCKET_WEBHOOK_LEGACY_QUERY,
  initialAppRegistration,
  saveBody,
  secretField,
  webhookSecretField,
  type AppRegistrationConfig,
  type AppRegistrationSpec,
} from './app-registration-form.model';
import {
  useConnectorConfig,
  putJson,
  Card,
  StatusPill,
  CallbackUrl,
  inputClass,
  labelClass,
  hintClass,
  SaveRow,
} from './shared';
import { LoadingRegion, SkeletonForm } from '@/components/skeleton';
import { WorkspaceWebhooks } from './workspace-webhooks';

/* ----------------------------------------------------------------------- */

export function AtlassianForm({ origin }: { origin: string | null }) {
  return (
    <AtlassianAppForm
      origin={origin}
      connector="atlassian"
      title="Atlassian (Jira)"
      groups={ATLASSIAN_SCOPE_GROUPS}
      options={ATLASSIAN_SCOPE_OPTIONS}
    />
  );
}

export function AtlassianJsmForm({ origin }: { origin: string | null }) {
  return (
    <AtlassianAppForm
      origin={origin}
      connector="atlassian-jsm"
      title="Atlassian (Service Management & Ops)"
      groups={ATLASSIAN_JSM_SCOPE_GROUPS}
      options={ATLASSIAN_JSM_SCOPE_OPTIONS}
    />
  );
}

export function AtlassianConfluenceForm({ origin }: { origin: string | null }) {
  return (
    <AtlassianAppForm
      origin={origin}
      connector="atlassian-confluence"
      title="Atlassian (Confluence)"
      groups={ATLASSIAN_CONFLUENCE_SCOPE_GROUPS}
      options={ATLASSIAN_CONFLUENCE_SCOPE_OPTIONS}
    />
  );
}

export function AtlassianAdminForm({ origin }: { origin: string | null }) {
  return (
    <AtlassianAppForm
      origin={origin}
      connector="atlassian-admin"
      title="Atlassian (Jira Administration)"
      groups={ATLASSIAN_ADMIN_SCOPE_GROUPS}
      options={ATLASSIAN_ADMIN_SCOPE_OPTIONS}
      intro={
        <>
          A separate OAuth 2.0 (3LO) app from{' '}
          <ExternalLink
            href="https://developer.atlassian.com/console/myapps/"
            className="text-blue-600 hover:underline dark:text-blue-400"
          >
            developer.atlassian.com
          </ExternalLink>
          , holding Jira&apos;s <strong>classic</strong> scopes (Permissions → Jira API → Classic
          scopes) — the Plans and Forms APIs accept no others, and one app cannot mix classic with
          the granular scopes the Jira app uses. Its callback URL must be{' '}
          <CallbackUrl origin={origin} />. Only Jira admins get anything from connecting it: Jira
          still checks Administer Jira or Administer Projects on every call.
        </>
      }
    />
  );
}

export function AtlassianBitbucketForm({ origin }: { origin: string | null }) {
  return (
    <div className="space-y-6">
      <AtlassianAppForm
        origin={origin}
        connector="atlassian-bitbucket"
        title="Atlassian (Bitbucket)"
        groups={ATLASSIAN_BITBUCKET_SCOPE_GROUPS}
        options={ATLASSIAN_BITBUCKET_SCOPE_OPTIONS}
        // No offline_access on Bitbucket — refresh tokens are always issued;
        // `account` rides instead, for the identity read at connect time.
        alwaysScope={BITBUCKET_ACCOUNT_SCOPE}
        intro={
          <>
            An OAuth consumer from your Bitbucket workspace&apos;s settings (Workspace settings →
            OAuth consumers). Its callback URL must be <CallbackUrl origin={origin} />, and it needs
            &quot;This is a private consumer&quot; checked.
          </>
        }
        scopeHint={
          <>
            This is the ceiling: users can narrow it when they connect, never widen it. Every
            checked scope must also be granted to the consumer on bitbucket.org — and unlike the
            other Atlassian apps, Bitbucket&apos;s consent screen always shows the consumer&apos;s
            full set: narrowing here decides what Renkei USES, not what the token carries.{' '}
            <code className="font-mono text-xs">{BITBUCKET_ACCOUNT_SCOPE}</code> is always included
            (it is how Renkei learns whose grant it stored). Users who already connected keep their
            old choices until they reconnect.
          </>
        }
        showWebhookSecret
      />
      <WorkspaceWebhooks />
    </div>
  );
}

/**
 * One form serves every Atlassian app registration — Jira, "Renkei JSM"
 * (the split exists because Atlassian's all-of scope enforcement times its
 * consent-URL length cliff makes the combined scope union unfittable on one
 * app), Confluence, Bitbucket and Jira Administration. Each connector stores
 * its own client id/secret and scope ceiling.
 */
function AtlassianAppForm({
  origin,
  connector,
  title,
  groups,
  options,
  alwaysScope = ATLASSIAN_OFFLINE_SCOPE,
  intro,
  scopeHint,
  showWebhookSecret = false,
}: {
  origin: string | null;
  connector: string;
  title: string;
  groups: ScopeGroup[];
  options: ScopeOption[];
  /** The scope appended to every save, never offered as a checkbox. */
  alwaysScope?: string;
  /** Replaces the developer.atlassian.com blurb for non-3LO apps. */
  intro?: ReactNode;
  /** Replaces the default ceiling hint under the scope picker. */
  scopeHint?: ReactNode;
  /**
   * Bitbucket only: the secret a webhook to
   * app/api/webhooks/bitbucket/route.ts proves itself with — the key
   * Bitbucket signs with on a workspace webhook registered from this page
   * (workspace-webhooks.tsx), or the value a webhook added by hand sends
   * in its `X-Renkei-Webhook-Secret` header (or legacy `?secret=`).
   */
  showWebhookSecret?: boolean;
}) {
  const url = `/api/admin/connectors/${connector}`;
  const [state, reload] = useConnectorConfig<AppRegistrationConfig>(url);
  const spec = useMemo<AppRegistrationSpec>(
    () => ({
      options,
      alwaysScopes: [alwaysScope],
      redirectUri: true,
      webhookSecret: showWebhookSecret,
    }),
    [options, alwaysScope, showWebhookSecret]
  );
  const reducer = useMemo(() => appRegistrationReducer(spec), [spec]);
  const [form, dispatch] = useReducer(reducer, spec, initialAppRegistration);
  const { fields, busy, notice, error } = form;

  useEffect(() => {
    if (state.data) dispatch({ type: 'loaded', config: state.data });
  }, [state.data]);

  async function save(e: FormEvent) {
    e.preventDefault();
    dispatch({ type: 'saving' });
    const failure = await putJson(url, saveBody(spec, fields));
    if (failure) {
      dispatch({ type: 'save-failed', error: failure });
      return;
    }
    dispatch({ type: 'saved' });
    reload();
  }

  if (state.loading)
    return (
      <Card title={title} status={null}>
        <LoadingRegion label="Loading settings…">
          <SkeletonForm fields={3} />
        </LoadingRegion>
      </Card>
    );
  if (state.error) {
    return (
      <Card title={title} status={null}>
        <p className="text-sm text-red-700 dark:text-red-300">{state.error}</p>
      </Card>
    );
  }
  const config = state.data;
  const secret = secretField(Boolean(config?.hasClientSecret));
  const webhook = webhookSecretField(config);

  return (
    <Card
      title={title}
      status={
        <StatusPill configured={config?.configured ?? false} enabled={config?.enabled ?? false} />
      }
    >
      <p className="mb-4 text-sm text-gray-600 dark:text-gray-400">
        {intro ?? (
          <>
            The OAuth 2.0 (3LO) app from{' '}
            <ExternalLink
              href="https://developer.atlassian.com/console/myapps/"
              className="text-blue-600 hover:underline dark:text-blue-400"
            >
              developer.atlassian.com
            </ExternalLink>
            . Its callback URL must be <CallbackUrl origin={origin} />.
          </>
        )}
      </p>
      <form onSubmit={(e) => void save(e)} className="space-y-3">
        <div>
          <label htmlFor={`${connector}-client-id`} className={labelClass}>
            Client ID
          </label>
          <input
            id={`${connector}-client-id`}
            required
            value={fields.clientId}
            onChange={(e) => dispatch({ type: 'edit', patch: { clientId: e.target.value } })}
            className={`${inputClass} font-mono`}
          />
        </div>
        <div>
          <label htmlFor={`${connector}-client-secret`} className={labelClass}>
            Client secret
          </label>
          <input
            id={`${connector}-client-secret`}
            type="password"
            required={secret.required}
            value={fields.clientSecret}
            onChange={(e) => dispatch({ type: 'edit', patch: { clientSecret: e.target.value } })}
            placeholder={secret.placeholder}
            className={`${inputClass} font-mono`}
          />
          {secret.storedHint && (
            <p className={hintClass}>A secret is stored but never shown; leave blank to keep it.</p>
          )}
        </div>
        {showWebhookSecret && (
          <div>
            <label htmlFor={`${connector}-webhook-secret`} className={labelClass}>
              Webhook secret <span className="font-normal text-gray-500">(optional)</span>
            </label>
            <input
              id={`${connector}-webhook-secret`}
              type="password"
              value={fields.webhookSecret}
              onChange={(e) => dispatch({ type: 'edit', patch: { webhookSecret: e.target.value } })}
              placeholder={webhook.placeholder}
              className={`${inputClass} font-mono`}
            />
            {webhook.hint === 'stored' ? (
              <p className={hintClass}>
                A secret is stored but never shown; leave blank to keep it.
              </p>
            ) : (
              <p className={hintClass}>
                Needed for pull request watches on Bitbucket repositories: pick any long random
                value, save, then register a workspace&apos;s webhook below. A webhook added by hand
                in Bitbucket instead (Repository settings → Webhooks, pointing at{' '}
                <code className="font-mono">/api/webhooks/bitbucket</code>) sends this value as a
                request header{' '}
                <code className="font-mono">{BITBUCKET_WEBHOOK_HEADER}: &lt;this value&gt;</code>.
                Putting the value in the URL as{' '}
                <code className="font-mono">{BITBUCKET_WEBHOOK_LEGACY_QUERY}</code> still works for
                webhooks registered that way, but a URL is copied and logged in more places than a
                header, so prefer the header.
              </p>
            )}
          </div>
        )}
        <div>
          <fieldset>
            <legend className={labelClass}>What users may grant</legend>
            <ScopePicker
              groups={groups}
              options={options}
              checked={fields.checkedIds}
              onToggle={(optionId, on) => dispatch({ type: 'toggle', optionId, on })}
            />
            <p className={hintClass}>
              {scopeHint ?? (
                <>
                  This is the ceiling: users can narrow it when they connect, never widen it. Every
                  checked scope must also be granted to the app on developer.atlassian.com —
                  Atlassian refuses the authorize step otherwise.{' '}
                  <code className="font-mono text-xs">{ATLASSIAN_OFFLINE_SCOPE}</code> is always
                  included (without it grants die within an hour). Users who already connected keep
                  their old scopes until they reconnect.
                </>
              )}
            </p>
          </fieldset>
        </div>
        <div>
          <label htmlFor={`${connector}-redirect`} className={labelClass}>
            Redirect URI override <span className="font-normal text-gray-500">(optional)</span>
          </label>
          <input
            id={`${connector}-redirect`}
            value={fields.redirectUri}
            onChange={(e) => dispatch({ type: 'edit', patch: { redirectUri: e.target.value } })}
            placeholder="Defaults to this origin + /api/oauth/callback"
            className={`${inputClass} font-mono`}
          />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={fields.enabled}
            onChange={(e) => dispatch({ type: 'edit', patch: { enabled: e.target.checked } })}
          />
          Enabled
        </label>
        <SaveRow busy={busy} notice={notice} error={error} />
      </form>
    </Card>
  );
}
