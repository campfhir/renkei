'use client';

import { FormEvent, useEffect, useReducer, useRef, useState } from 'react';
import { Badge, Button, Notice, cardClass } from '@renkei/ui';
import { POWERBI_REQUIRED_SCOPES } from '@/lib/powerbi-scopes';
import { POWERBI_SCOPE_NOTES, POWERBI_TOOL_GROUPS } from '@/lib/powerbi-tools';
import ExternalLink from '@/components/external-link';
import Modal from '@/components/modal';
import { LoadingRegion, SkeletonForm } from '@/components/skeleton';
import {
  INITIAL_POWERBI_SETUP,
  canSave,
  droppedScopes,
  groupRows,
  powerbiSetupReducer,
  registrationSummary,
  saveBody,
  scopeCount,
  scopesNeeded,
  scopesToCopy,
  toolCount,
  toolDetail,
  type GroupRow,
  type PowerBiSetupConfig,
} from './powerbi-setup.model';
import {
  useConnectorConfig,
  putJson,
  Card,
  StatusPill,
  CallbackUrl,
  inputClass,
  labelClass,
  hintClass,
} from './shared';

const URL = `/api/admin/connectors/powerbi`;
const sectionHead =
  'flex flex-wrap items-center gap-2 border-b border-gray-200 px-4 py-3 dark:border-gray-800';
const quiet = 'text-sm text-gray-600 dark:text-gray-400';
const boxClass = 'h-5 w-5 flex-none';

/** A group's box: ticked when all its tools are on, a dash when only some are. */
function GroupBox({ group, onToggle }: { group: GroupRow; onToggle: (on: boolean) => void }) {
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (box.current) box.current.indeterminate = group.some;
  }, [group.some]);
  return (
    <input
      ref={box}
      id={`powerbi-group-${group.id}`}
      type="checkbox"
      className={boxClass}
      checked={group.all}
      onChange={(e) => onToggle(e.target.checked)}
    />
  );
}

/**
 * Power BI's setup, by tool: the admin ticks the tools people may be
 * offered and the page says which delegated permissions that takes in
 * Entra. A tool left off is offered to nobody; the ceiling people connect
 * under is worked out from the rest when this saves. The rules are
 * powerbi-setup.model.ts.
 */
export function PowerBiForm({ origin }: { origin: string | null }) {
  const [config, reload] = useConnectorConfig<PowerBiSetupConfig>(URL);
  const [state, dispatch] = useReducer(powerbiSetupReducer, INITIAL_POWERBI_SETUP);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (config.data) dispatch({ type: 'loaded', config: config.data });
  }, [config.data]);

  async function save(e: FormEvent) {
    e.preventDefault();
    dispatch({ type: 'saving' });
    const failure = await putJson(URL, saveBody(state));
    if (failure) {
      dispatch({ type: 'saveFailed', error: failure });
      return;
    }
    dispatch({ type: 'saved' });
    reload();
  }

  async function copyScopes() {
    await navigator.clipboard.writeText(scopesToCopy(state)).catch(() => undefined);
    setCopied(true);
  }

  if (config.error) {
    return (
      <Card title="Power BI" status={null}>
        <p className="text-sm text-red-700 dark:text-red-300">{config.error}</p>
      </Card>
    );
  }
  if (!state.loaded) {
    return (
      <Card title="Power BI" status={null}>
        <LoadingRegion label="Loading settings…">
          <SkeletonForm fields={3} />
        </LoadingRegion>
      </Card>
    );
  }

  const groups = groupRows(state, POWERBI_TOOL_GROUPS);
  const scopes = scopesNeeded(state, POWERBI_SCOPE_NOTES);
  const dropped = droppedScopes(state);
  const detail = toolDetail(state);

  return (
    <form onSubmit={(e) => void save(e)} className="space-y-5">
      <div className="grid items-start gap-5 lg:grid-cols-[3fr_2fr]">
        <section className={cardClass('none')} aria-labelledby="powerbi-tools-heading">
          <div className={sectionHead}>
            <h2 id="powerbi-tools-heading" className="flex-1 font-semibold">
              Tools
            </h2>
            <span className={quiet} data-testid="tool-count">
              {toolCount(state)}
            </span>
          </div>
          {groups.map((group) => (
            <div key={group.id} className="border-b border-gray-200 dark:border-gray-800">
              <div className="flex items-center gap-3 bg-gray-50 px-4 py-1 dark:bg-gray-900">
                <GroupBox
                  group={group}
                  onToggle={(on) => dispatch({ type: 'groupToggled', group: group.id, on })}
                />
                <label
                  htmlFor={`powerbi-group-${group.id}`}
                  className="flex min-h-11 flex-1 items-center text-sm font-bold"
                >
                  {group.label}
                </label>
                {group.flag && <Badge tone="amber">{group.flag}</Badge>}
              </div>
              {group.tools.map((tool) => (
                <div key={tool.name} className="flex items-start gap-3 px-4 py-2">
                  <input
                    type="checkbox"
                    aria-label={tool.name}
                    className={`${boxClass} mt-3`}
                    checked={tool.on}
                    onChange={(e) =>
                      dispatch({ type: 'toolToggled', name: tool.name, on: e.target.checked })
                    }
                  />
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => dispatch({ type: 'toolOpened', name: tool.name })}
                      className="min-h-11 text-left font-mono text-sm font-semibold break-words text-blue-700 hover:underline dark:text-blue-300"
                    >
                      {tool.name}
                    </button>
                    <p className="mb-1 max-w-[60ch] text-sm text-gray-700 dark:text-gray-300">
                      {tool.summary}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          ))}
          <p className={`${quiet} px-4 py-3`}>
            A tool that is off is not offered to anyone. Select a tool&apos;s name to see the scopes
            it needs.
          </p>
        </section>

        <section className={cardClass('none')} aria-labelledby="powerbi-scopes-heading">
          <div className={sectionHead}>
            <div className="min-w-0 flex-1">
              <h2 id="powerbi-scopes-heading" className="font-semibold">
                Scopes needed
              </h2>
              <div className={quiet} data-testid="scope-count">
                {scopeCount(state)}
              </div>
            </div>
            <Button
              type="button"
              variant="secondary"
              disabled={scopes.length === 0}
              onClick={() => void copyScopes()}
            >
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
          <ul data-testid="scopes-needed">
            {scopes.map((scope) => (
              <li
                key={scope.name}
                className="border-b border-gray-200 px-4 py-2.5 dark:border-gray-800"
              >
                <code className="font-mono text-sm font-bold break-words">{scope.name}</code>
                <div className="text-xs text-gray-600 dark:text-gray-400">{scope.usedBy}</div>
                {scope.note && (
                  <Notice tone="warning" className="mt-1.5 text-xs">
                    {scope.note}
                  </Notice>
                )}
              </li>
            ))}
          </ul>
          {scopes.length === 0 && (
            <p className={`${quiet} p-4`}>No tools on. People would only sign in.</p>
          )}
          <p className="px-4 py-2.5 text-xs text-gray-600 dark:text-gray-400">
            <code className="font-mono">{POWERBI_REQUIRED_SCOPES.join(' ')}</code>
            <br />
            Always asked, for sign-in.
          </p>
          {dropped.length > 0 && (
            <p
              className="border-t border-gray-200 px-4 py-2.5 text-xs text-gray-600 dark:border-gray-800 dark:text-gray-400"
              data-testid="scopes-dropped"
            >
              Not needed, can be removed from the app registration:{' '}
              <code className="font-mono break-words">{dropped.join(' ')}</code>
            </p>
          )}
        </section>
      </div>

      <section className={cardClass('none')} aria-labelledby="powerbi-app-heading">
        <div className={state.editing ? sectionHead : sectionHead.replace('border-b ', '')}>
          <h2 id="powerbi-app-heading" className="flex-1 font-semibold">
            App registration
          </h2>
          <span className={quiet}>{registrationSummary(state)}</span>
          <StatusPill configured={state.configured} enabled={state.enabled} />
          {state.configured && (
            <Button
              type="button"
              variant="secondary"
              aria-expanded={state.editing}
              onClick={() => dispatch({ type: 'editingToggled' })}
            >
              {state.editing ? 'Close' : 'Edit'}
            </Button>
          )}
        </div>
        {state.editing && (
          <div className="space-y-3 p-4">
            <p className={quiet}>
              A <strong>separate</strong>{' '}
              <ExternalLink
                href="https://entra.microsoft.com"
                className="text-blue-600 hover:underline dark:text-blue-400"
              >
                Entra app registration
              </ExternalLink>{' '}
              through which a person lets Renkei read Power BI as them. Register a{' '}
              <strong>Web</strong> platform whose redirect URI is <CallbackUrl origin={origin} />,
              and add the scopes listed above as delegated permissions from{' '}
              <strong>Power BI Service</strong>, with consent granted where your tenant requires it.
              It cannot be the Microsoft 365 registration: Entra mints a token for one API at a
              time. Power BI still applies each person&apos;s own access on every call. Querying
              data also needs the Power BI tenant setting{' '}
              <strong>Dataset Execute Queries REST API</strong>, and reading a report&apos;s filters
              needs people to be allowed to download reports.
            </p>
            <div>
              <label htmlFor="powerbi-client-id" className={labelClass}>
                Client ID
              </label>
              <input
                id="powerbi-client-id"
                required
                value={state.clientId}
                onChange={(e) => dispatch({ type: 'edited', patch: { clientId: e.target.value } })}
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
                value={state.directoryTenantId}
                onChange={(e) =>
                  dispatch({ type: 'edited', patch: { directoryTenantId: e.target.value } })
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
                required={!state.hasClientSecret}
                value={state.clientSecret}
                onChange={(e) =>
                  dispatch({ type: 'edited', patch: { clientSecret: e.target.value } })
                }
                placeholder={state.hasClientSecret ? 'Stored — leave blank to keep' : ''}
                className={`${inputClass} font-mono`}
              />
              {state.hasClientSecret && (
                <p className={hintClass}>
                  A secret is stored but never shown; leave blank to keep it.
                </p>
              )}
            </div>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                className={boxClass}
                checked={state.enabled}
                onChange={(e) => dispatch({ type: 'edited', patch: { enabled: e.target.checked } })}
              />
              People can connect
            </label>
          </div>
        )}
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="lg" disabled={!canSave(state)}>
          {state.busy ? 'Saving…' : 'Save'}
        </Button>
        {state.notice && (
          <span className="text-sm text-green-700 dark:text-green-300">{state.notice}</span>
        )}
        {state.error && (
          <span className="text-sm text-red-700 dark:text-red-300">{state.error}</span>
        )}
        <span className={quiet}>
          People already connected keep their grant until they reconnect.
        </span>
      </div>

      {detail && (
        <Modal title={detail.name} size="lg" onClose={() => dispatch({ type: 'toolClosed' })}>
          <p className="text-sm text-gray-700 dark:text-gray-300">{detail.description}</p>
          <h3 className="mt-4 mb-1 text-sm font-semibold">Scopes it needs</h3>
          {detail.scopes.length === 0 ? (
            <p className={quiet}>None beyond sign-in.</p>
          ) : (
            <ul className="space-y-1.5">
              {detail.scopes.map((scope) => (
                <li key={scope.name}>
                  <code className="font-mono text-sm font-bold break-words">{scope.name}</code>
                  <div className="text-xs text-gray-600 dark:text-gray-400">{scope.sharing}</div>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="secondary"
              onClick={() => dispatch({ type: 'toolToggled', name: detail.name, on: !detail.on })}
            >
              {detail.on ? 'Turn this tool off' : 'Turn this tool on'}
            </Button>
            <Button type="button" variant="quiet" onClick={() => dispatch({ type: 'toolClosed' })}>
              Close
            </Button>
          </div>
        </Modal>
      )}
    </form>
  );
}
