'use client';

/**
 * The admin's list of MCP servers, with one inline form for creating or
 * editing. A server's tool prefix (`slug`) is fixed once created — chats
 * remember tools by it and switches name it. Saving a different server URL,
 * sign-in mode or client ends everyone's connection; the form says so
 * before it is saved. "Check" runs discovery through the delegate and
 * reports what it found, without anyone's token.
 *
 * What the form starts with, what Save sends and when it is off, and what
 * a row says are server-manager.model.ts's; this makes the calls and draws.
 * The picked picture's bytes stay here (a File is not state a reducer
 * holds) and go up after the server itself is saved.
 */

import { useCallback, useEffect, useReducer, useRef } from 'react';
import { getJson, sendJson, sendJsonFull } from '@/lib/fetch-json';
import { badgeClass, buttonClass, fieldClass } from '@renkei/ui';
import ConnectorIcon from '@/components/connector-icon';
import {
  canSave,
  checkAfterSave,
  checkText,
  clientSettings,
  iconProblem,
  iconStep,
  init,
  isChecking,
  orgSecretLabel,
  orgSignIn,
  reducer,
  rowBadges,
  saveRequest,
  type CheckResponse,
  type Draft,
  type ServerRow,
} from './server-manager.model';

const inputClass = fieldClass('sm');
const linkClass = 'text-blue-600 hover:underline dark:text-blue-400';

/** Send the picked picture as the request's body; the server reads what it is from its bytes. */
async function uploadIcon(serverId: string, file: File): Promise<string | null> {
  const response = await fetch(`/api/admin/mcp-servers/${serverId}/icon`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: file,
  }).catch(() => null);
  if (response?.ok) return null;
  const answer: unknown = await response?.json().catch(() => null);
  const message =
    typeof answer === 'object' && answer !== null && 'error' in answer ? answer.error : null;
  return typeof message === 'string' ? message : 'The picture was not saved.';
}

export default function ServerManager() {
  const [state, dispatch] = useReducer(reducer, undefined, init);
  const { servers, draft, error, notes } = state;
  const pickedFile = useRef<File | null>(null);

  const load = useCallback(async () => {
    const { data, error: loadError } = await getJson<{ servers: ServerRow[] }>(
      '/api/admin/mcp-servers'
    );
    if (loadError) dispatch({ type: 'failed', error: loadError });
    else dispatch({ type: 'serversLoaded', servers: data?.servers ?? [] });
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    if (!draft) return;
    dispatch({ type: 'saveStarted' });
    const request = saveRequest(draft);
    const { data, error: saveError } = await sendJsonFull<{ server: ServerRow }>(
      request.url,
      request.method,
      request.body
    );
    if (saveError || !data) {
      dispatch({ type: 'saveFailed', error: saveError ?? 'The server was not saved.' });
      return;
    }
    // The server is saved; its picture is a second step on its own route.
    const step = iconStep(draft);
    const iconError =
      step === 'upload' && pickedFile.current
        ? await uploadIcon(data.server.id, pickedFile.current)
        : step === 'remove'
          ? await sendJson(`/api/admin/mcp-servers/${data.server.id}/icon`, 'DELETE')
          : null;
    pickedFile.current = null;
    dispatch({ type: 'saved' });
    if (iconError) {
      dispatch({ type: 'failed', error: `${data.server.name} was saved, but: ${iconError}` });
    }
    await load();
    // A saved server is checked at once: that it is there, that its
    // credential works, and that it lists tools.
    const toCheck = checkAfterSave(data.server);
    if (toCheck) await check(toCheck);
  };

  // What is being checked right now, kept beside the state so that two
  // presses in one tick, or a press during the check a save starts, do not
  // both go out.
  const checking = useRef(new Set<string>());

  const check = async (id: string) => {
    if (checking.current.has(id)) return;
    checking.current.add(id);
    dispatch({ type: 'checkStarted', id });
    const { data, error: checkError } = await sendJsonFull<CheckResponse>(
      `/api/admin/mcp-servers/${id}/check`,
      'POST',
      {}
    );
    dispatch({
      type: 'checkAnswered',
      id,
      text: checkError || !data ? (checkError ?? 'The check did not answer.') : checkText(data),
    });
    checking.current.delete(id);
    await load();
  };

  const remove = async (row: ServerRow) => {
    if (!window.confirm(`Delete ${row.name}? Everyone's connection to it ends.`)) return;
    const deleteError = await sendJson(`/api/admin/mcp-servers/${row.id}`, 'DELETE');
    if (deleteError) dispatch({ type: 'failed', error: deleteError });
    else await load();
  };

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    dispatch({ type: 'draftChanged', patch: { [key]: value } });

  const pickIcon = (file: File | undefined) => {
    pickedFile.current = file ?? null;
    if (file) dispatch({ type: 'iconPicked', name: file.name, size: file.size });
    else dispatch({ type: 'iconUnpicked' });
  };

  const cancel = () => {
    pickedFile.current = null;
    dispatch({ type: 'cancelled' });
  };

  const editing = draft?.id ? servers.find((row) => row.id === draft.id) : undefined;
  const pictureProblem = draft ? iconProblem(draft) : null;

  const clientFields = draft ? (
    <>
      <label className="block">
        <span className="mb-1 block font-medium">Client ID</span>
        <input
          className={`${inputClass} font-mono`}
          value={draft.clientId}
          onChange={(event) => set('clientId', event.target.value)}
        />
      </label>
      <label className="block">
        <span className="mb-1 block font-medium">
          Client secret {draft.hasClientSecret ? '(stored — type to replace)' : ''}
        </span>
        <input
          type="password"
          autoComplete="off"
          className={`${inputClass} font-mono`}
          value={draft.clientSecret}
          onChange={(event) => set('clientSecret', event.target.value)}
        />
      </label>
      {draft.hasClientSecret ? (
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={draft.clearClientSecret}
            onChange={(event) => set('clearClientSecret', event.target.checked)}
          />
          Remove the stored secret
        </label>
      ) : null}
      <label className="block">
        <span className="mb-1 block font-medium">Scopes (optional)</span>
        <input
          className={`${inputClass} font-mono`}
          value={draft.scopes}
          onChange={(event) => set('scopes', event.target.value)}
          placeholder="what the server advertises"
        />
      </label>
    </>
  ) : null;

  return (
    <div className="space-y-4">
      {servers.length === 0 && !draft ? (
        <p className="text-sm text-gray-600 dark:text-gray-400">No MCP servers listed yet.</p>
      ) : null}

      <ul className="space-y-2" data-testid="mcp-server-list">
        {servers.map((row) => (
          <li key={row.id} className="rounded-md border border-gray-200 p-3 dark:border-gray-800">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
                  <ConnectorIcon
                    capabilityKey={`mcp-${row.slug}`}
                    label={row.name}
                    size={18}
                    sources={row.iconSources}
                  />
                  {row.name}
                  <code className="rounded-sm bg-gray-100 px-1.5 py-0.5 text-xs font-normal dark:bg-gray-800">
                    {row.slug}__*
                  </code>
                  {rowBadges(row).map((badge) => (
                    <span key={badge.text} className={badgeClass(badge.tone, 'outline')}>
                      {badge.text}
                    </span>
                  ))}
                </p>
                <p className="mt-1 truncate font-mono text-xs text-gray-500 dark:text-gray-400">
                  {row.url}
                </p>
                {row.context ? (
                  <p className="mt-1 line-clamp-2 text-xs text-gray-600 dark:text-gray-400">
                    {row.context}
                  </p>
                ) : null}
              </div>
              <div className="flex shrink-0 flex-wrap gap-3 text-sm font-medium">
                {orgSignIn(row) ? (
                  <a href={orgSignIn(row)?.href} className={linkClass}>
                    {orgSignIn(row)?.label}
                  </a>
                ) : null}
                <button
                  type="button"
                  disabled={isChecking(state, row.id)}
                  onClick={() => void check(row.id)}
                  className={`${linkClass} disabled:opacity-50`}
                >
                  Check
                </button>
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'editPressed', server: row })}
                  className="text-blue-600 hover:underline dark:text-blue-400"
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => void remove(row)}
                  className="text-red-600 hover:underline dark:text-red-400"
                >
                  Delete
                </button>
              </div>
            </div>
            {notes[row.id] ? (
              <p className="mt-2 text-sm text-gray-700 dark:text-gray-300">{notes[row.id]}</p>
            ) : null}
          </li>
        ))}
      </ul>

      {draft ? (
        <div className="space-y-3 rounded-md border border-gray-200 p-3 dark:border-gray-800">
          <p className="text-sm font-medium">
            {draft.id ? `Edit ${draft.name}` : 'New MCP server'}
          </p>

          <label className="block text-sm">
            <span className="mb-1 block font-medium">Name</span>
            <input
              className={inputClass}
              value={draft.name}
              onChange={(event) => set('name', event.target.value)}
              placeholder="Acme Docs"
            />
          </label>

          <label className="block text-sm">
            <span className="mb-1 block font-medium">Server URL</span>
            <input
              className={`${inputClass} font-mono`}
              value={draft.url}
              onChange={(event) => set('url', event.target.value)}
              placeholder="https://mcp.example.com/mcp"
            />
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Transport</span>
              <select
                className={inputClass}
                value={draft.transport}
                onChange={(event) =>
                  set('transport', event.target.value === 'sse' ? 'sse' : 'streamable_http')
                }
              >
                <option value="streamable_http">Streamable HTTP</option>
                <option value="sse">Legacy HTTP + SSE</option>
              </select>
            </label>
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Sign-in</span>
              <select
                className={inputClass}
                value={draft.authMode}
                onChange={(event) =>
                  set(
                    'authMode',
                    event.target.value === 'none'
                      ? 'none'
                      : event.target.value === 'org'
                        ? 'org'
                        : 'oauth'
                  )
                }
              >
                <option value="oauth">Each person signs in at the server (OAuth)</option>
                <option value="org">Everyone uses the organization&apos;s credential</option>
                <option value="none">None — an open server</option>
              </select>
            </label>
          </div>

          {draft.authMode === 'org' ? (
            <div className="space-y-3 rounded-md border border-gray-200 p-3 dark:border-gray-800">
              <p className="text-xs text-gray-500 dark:text-gray-400">
                One credential for everybody who adds this server. It is sealed with the
                organization&apos;s key, not yours: any admin can replace or remove it, and nobody
                can read it back.
              </p>
              <label className="block text-sm">
                <span className="mb-1 block font-medium">Credential</span>
                <select
                  className={inputClass}
                  value={draft.orgAuthKind}
                  onChange={(event) =>
                    set(
                      'orgAuthKind',
                      event.target.value === 'header'
                        ? 'header'
                        : event.target.value === 'oauth'
                          ? 'oauth'
                          : event.target.value === 'client'
                            ? 'client'
                            : 'bearer'
                    )
                  }
                >
                  <option value="bearer">A token (sent as a bearer token)</option>
                  <option value="header">An API key in a header</option>
                  <option value="oauth">A sign-in an admin completes (OAuth)</option>
                  <option value="client">A client ID and secret (OAuth client credentials)</option>
                </select>
              </label>
              {draft.orgAuthKind === 'header' ? (
                <label className="block text-sm">
                  <span className="mb-1 block font-medium">Header name</span>
                  <input
                    className={`${inputClass} font-mono`}
                    value={draft.orgAuthHeader}
                    onChange={(event) => set('orgAuthHeader', event.target.value)}
                    placeholder="X-API-Key"
                  />
                </label>
              ) : null}
              {draft.orgAuthKind === 'oauth' ? (
                <p className="text-sm text-gray-600 dark:text-gray-400">
                  Save the server, then use “Sign in for the organization” on its row. Nobody is
                  offered the server until that sign-in is done.
                </p>
              ) : draft.orgAuthKind === 'client' ? (
                <>
                  <p className="text-sm text-gray-600 dark:text-gray-400">
                    Nobody signs in: Renkei asks the server&apos;s authorization server for a token
                    with this client ID and secret, and again whenever the token runs out.
                  </p>
                  {clientFields}
                </>
              ) : (
                <label className="block text-sm">
                  <span className="mb-1 block font-medium">{orgSecretLabel(draft)}</span>
                  <input
                    type="password"
                    autoComplete="off"
                    className={`${inputClass} font-mono`}
                    value={draft.orgSecret}
                    onChange={(event) => set('orgSecret', event.target.value)}
                  />
                </label>
              )}
              {draft.storedOrgKind && draft.orgAuthKind !== 'client' ? (
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={draft.clearOrgCredential}
                    onChange={(event) => set('clearOrgCredential', event.target.checked)}
                  />
                  Remove the stored credential
                </label>
              ) : null}
            </div>
          ) : null}

          <div className="space-y-2 text-sm">
            <span className="block font-medium">Icon</span>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Shown beside the server&apos;s name wherever people pick it. Link a picture, upload
              one (PNG, SVG, WebP, JPEG, GIF or ICO, 256 KB at most), or both: the upload shows
              where the link does not load.
            </p>
            <label className="block">
              <span className="mb-1 block">Picture address</span>
              <input
                className={`${inputClass} font-mono`}
                value={draft.iconUrl}
                onChange={(event) => set('iconUrl', event.target.value)}
                placeholder="https://example.com/logo.svg"
              />
            </label>
            <div className="flex flex-wrap items-center gap-3">
              {editing ? (
                <ConnectorIcon
                  capabilityKey={`mcp-${editing.slug}`}
                  label={editing.name}
                  size={24}
                  sources={editing.iconSources}
                />
              ) : null}
              <label className="block">
                <span className="sr-only">Upload a picture</span>
                <input
                  type="file"
                  accept="image/png,image/svg+xml,image/webp,image/jpeg,image/gif,image/x-icon,.ico"
                  onChange={(event) => pickIcon(event.target.files?.[0])}
                  className="text-xs"
                />
              </label>
              {draft.hasIcon && !draft.pickedIcon ? (
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={draft.removeIcon}
                    onChange={(event) => set('removeIcon', event.target.checked)}
                  />
                  Remove the uploaded picture
                </label>
              ) : null}
            </div>
            {pictureProblem ? (
              <p className="text-red-600 dark:text-red-400">{pictureProblem}</p>
            ) : null}
          </div>

          <label className="block text-sm">
            <span className="mb-1 block font-medium">Context</span>
            <textarea
              className={inputClass}
              rows={4}
              value={draft.context}
              onChange={(event) => set('context', event.target.value)}
              placeholder="What this server is for, the systems and vocabulary it covers. Used to find it and shown to the model beside its tools."
            />
            <span className="mt-1 block text-xs text-gray-500 dark:text-gray-400">
              {draft.context.length} / 4000
            </span>
          </label>

          {!draft.id ? (
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Tool prefix (optional)</span>
              <input
                className={`${inputClass} font-mono`}
                value={draft.slug}
                onChange={(event) => set('slug', event.target.value)}
                placeholder="derived from the name"
              />
              <span className="mt-1 block text-xs text-gray-500 dark:text-gray-400">
                Tools are named prefix__tool. It cannot change after the server is created.
              </span>
            </label>
          ) : null}

          {draft && clientSettings(draft) === 'advanced' ? (
            <details className="text-sm">
              <summary className="cursor-pointer font-medium">Advanced sign-in settings</summary>
              <div className="mt-3 space-y-3">
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  Renkei registers itself with the server automatically when the server allows it.
                  Fill these in only for a server that issued a client for Renkei by hand.
                </p>
                {clientFields}
              </div>
            </details>
          ) : null}

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={draft.enabled}
              onChange={(event) => set('enabled', event.target.checked)}
            />
            Offered to people
          </label>

          {draft.id ? (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              Changing the server&apos;s address, its sign-in mode, or its client ends
              everyone&apos;s connection to it, and removes the organization&apos;s credential where
              it has one.
            </p>
          ) : null}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!canSave(state)}
              onClick={() => void save()}
              className={buttonClass()}
            >
              {draft.id ? 'Save changes' : 'Add server'}
            </button>
            <button type="button" onClick={cancel} className={buttonClass('secondary')}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => dispatch({ type: 'addPressed' })}
          className="text-sm font-medium text-blue-600 hover:underline dark:text-blue-400"
        >
          + Add MCP server
        </button>
      )}

      {error ? <p className="text-sm text-red-600 dark:text-red-400">{error}</p> : null}
    </div>
  );
}
