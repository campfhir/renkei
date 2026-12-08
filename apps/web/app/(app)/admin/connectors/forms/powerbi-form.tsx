'use client';

import { FormEvent, useEffect, useReducer } from 'react';
import { POWERBI_SCOPE_OPTIONS, POWERBI_REQUIRED_SCOPES } from '@/lib/powerbi-scopes';
import { ToolSetup, useToolSetup } from './tool-setup';
import ExternalLink from '@/components/external-link';
import {
  appRegistrationReducer,
  initialAppRegistration,
  saveBody,
  secretField,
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

/* ----------------------------------------------------------------------- */

const SPEC: AppRegistrationSpec = {
  options: POWERBI_SCOPE_OPTIONS,
  alwaysScopes: POWERBI_REQUIRED_SCOPES,
  directory: true,
};
const reducer = appRegistrationReducer(SPEC);

/**
 * The Power BI app registration — the fabric-form.tsx shape for a FOURTH
 * Entra app: delegated Power BI permissions, which Entra mints on a token
 * of their own (Power BI is a separate resource from Graph).
 */
export function PowerBiForm({ origin }: { origin: string | null }) {
  const url = `/api/admin/connectors/powerbi`;
  const [state, reload] = useConnectorConfig<AppRegistrationConfig>(url);
  const tools = useToolSetup('powerbi');
  const [form, dispatch] = useReducer(reducer, SPEC, initialAppRegistration);
  const { fields, busy, notice, error } = form;

  useEffect(() => {
    if (state.data) dispatch({ type: 'loaded', config: state.data });
  }, [state.data]);

  async function save(e: FormEvent) {
    e.preventDefault();
    dispatch({ type: 'saving' });
    const failure =
      (await putJson(url, saveBody(SPEC, fields))) ?? (await tools.save(fields.checkedIds));
    if (failure) {
      dispatch({ type: 'save-failed', error: failure });
      return;
    }
    dispatch({ type: 'saved' });
    reload();
  }

  if (state.loading)
    return (
      <Card title="Power BI" status={null}>
        <LoadingRegion label="Loading settings…">
          <SkeletonForm fields={3} />
        </LoadingRegion>
      </Card>
    );
  if (state.error) {
    return (
      <Card title="Power BI" status={null}>
        <p className="text-sm text-red-700 dark:text-red-300">{state.error}</p>
      </Card>
    );
  }
  const config = state.data;
  const secret = secretField(Boolean(config?.hasClientSecret));

  return (
    <Card
      title="Power BI"
      status={
        <StatusPill configured={config?.configured ?? false} enabled={config?.enabled ?? false} />
      }
    >
      <p className="mb-4 text-sm text-gray-600 dark:text-gray-400">
        A <strong>separate</strong>{' '}
        <ExternalLink
          href="https://entra.microsoft.com"
          className="text-blue-600 hover:underline dark:text-blue-400"
        >
          Entra app registration
        </ExternalLink>{' '}
        through which a person lets Renkei read Power BI as them: reports and their pages, visuals
        and filters, dashboards, installed apps and — if you tick it below — the data in semantic
        models. Register a <strong>Web</strong> platform whose redirect URI is{' '}
        <CallbackUrl origin={origin} />, and add the delegated permissions matching the ceiling
        below from <strong>Power BI Service</strong>. It cannot be the Microsoft 365
        registration&apos;s grant: Entra mints a token for one API at a time. Power BI still applies
        each person&apos;s own access on every call. Querying data also needs the Power BI tenant
        setting <strong>Dataset Execute Queries REST API</strong>, and reading a report&apos;s
        filters needs people to be allowed to download reports.
      </p>
      <form onSubmit={(e) => void save(e)} className="space-y-3">
        <div>
          <label htmlFor="powerbi-client-id" className={labelClass}>
            Client ID
          </label>
          <input
            id="powerbi-client-id"
            required
            value={fields.clientId}
            onChange={(e) => dispatch({ type: 'edit', patch: { clientId: e.target.value } })}
            className={`${inputClass} font-mono`}
          />
        </div>
        <div>
          <label htmlFor="powerbi-directory-id" className={labelClass}>
            Directory (tenant) ID
          </label>
          <input
            id="powerbi-directory-id"
            required
            value={fields.directoryTenantId}
            onChange={(e) =>
              dispatch({ type: 'edit', patch: { directoryTenantId: e.target.value } })
            }
            className={`${inputClass} font-mono`}
          />
          <p className={hintClass}>
            The Entra directory GUID from the app registration&apos;s Overview page — not{' '}
            <code className="font-mono text-xs">common</code>; Renkei authorizes against your
            directory alone.
          </p>
        </div>
        <div>
          <label htmlFor="powerbi-client-secret" className={labelClass}>
            Client secret
          </label>
          <input
            id="powerbi-client-secret"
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
        <fieldset>
          <legend className={labelClass}>The tools people may be offered</legend>
          <ToolSetup
            setup={tools}
            checked={fields.checkedIds}
            onToggle={(optionId, on) => dispatch({ type: 'toggle', optionId, on })}
            storedCeiling={state.data?.scopes}
          />
          <p className={hintClass}>
            This is the ceiling: users can narrow it when they connect, never widen it. Every scope
            listed above must also be added to the app registration as a delegated Power BI Service
            permission, with consent granted where your tenant requires it — Microsoft refuses the
            authorize step otherwise.{' '}
            <code className="font-mono text-xs">{POWERBI_REQUIRED_SCOPES.join(' ')}</code> are
            always included (identifying who granted, and keeping the grant refreshable). Users who
            already connected keep their old scopes until they reconnect.
          </p>
        </fieldset>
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
