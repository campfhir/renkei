'use client';

import { useCallback, useEffect, useReducer, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  Input,
  Notice,
  Select,
  Stat,
  chipClass,
  cx,
  insetClass,
} from '@renkei/ui';
import { reportFetchFailure } from '@/lib/fetch-json';
import {
  addLabel,
  addableNow,
  canAdd,
  filterOptions,
  removalOf,
  initSources,
  keepsReading,
  keyToAdd,
  sourceRows,
  sourceTotals,
  sourceWords,
  sourcesReducer,
  type IndexableSource,
  type Source,
  type SourceRow,
  type WatchProvider,
} from '../sources.model';
import Modal from '@/components/modal';
import SitePicker from './site-picker';

/**
 * What this person keeps indexed, as one list: every Jira project,
 * Confluence space and SharePoint library, with what is searchable of it
 * now and what can be done with it. The rules are sources.model.ts's; this
 * makes the calls and draws.
 *
 * These are the rows the MCP tools write (jira_watch_project and its
 * siblings), through the same helpers: a source added here is the same as
 * one an assistant added.
 */

const POLL_MS = 15_000;

/** A change's answer: the body where it was accepted, or why it was not. */
async function send(
  method: 'POST' | 'DELETE',
  path: string,
  refused: string,
  body?: Record<string, unknown>
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; error: string }> {
  try {
    const response = await fetch(path, {
      method,
      ...(body
        ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
        : {}),
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok) return { ok: true, data };
    const error = typeof data.error === 'string' ? data.error : refused;
    reportFetchFailure(method, path.split('?')[0], response.status, error);
    return { ok: false, error };
  } catch (error) {
    reportFetchFailure(method, path.split('?')[0], 0, 'Could not reach the server', error);
    return { ok: false, error: 'Could not reach the server.' };
  }
}

export default function SourcesList({
  addable,
  initial,
  readAt,
}: {
  addable: IndexableSource[];
  /** The person's sources as the page read them on the server; null where it could not. */
  initial: Source[] | null;
  /** When the server read them. */
  readAt: number;
}) {
  const [state, dispatch] = useReducer(sourcesReducer, initial, initSources);
  // When the list was last read: "Checked 4 minutes ago" is counted from it.
  const [now, setNow] = useState(readAt);

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/watches');
      if (!response.ok) throw new Error('failed');
      const data = await response.json();
      setNow(Date.now());
      dispatch({ type: 'loaded', sources: Array.isArray(data.watches) ? data.watches : [] });
    } catch {
      // What is on screen stays.
      dispatch({ type: 'loadFailed' });
    }
  }, []);

  // The list arrives with the page. It is read again on a timer only while
  // something on it is still moving (keepsReading), and at once where the
  // server could not read it.
  const reading = keepsReading(state);
  const unread = state.sources === null;
  useEffect(() => {
    if (!reading) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wait = () => {
      timer = setTimeout(tick, document.visibilityState === 'visible' ? POLL_MS : POLL_MS * 4);
    };
    const tick = async () => {
      await load();
      if (!cancelled) wait();
    };
    if (unread) void tick();
    else wait();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [reading, unread, load]);

  // A list at rest is read once more when the person comes back to the page.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  async function openPicker(provider: WatchProvider) {
    dispatch({ type: 'pickerOpened', provider });
    // SharePoint has no flat list: its picker asks for sites, then a site's libraries.
    if (provider === 'sharepoint') return;
    const many = sourceWords(provider).many;
    try {
      const response = await fetch(`/api/watches/options?provider=${provider}`);
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const error = data.error ?? `Could not list ${many}.`;
        reportFetchFailure('GET', '/api/watches/options', response.status, error);
        dispatch({ type: 'optionsFailed', error });
        return;
      }
      dispatch({ type: 'optionsLoaded', options: Array.isArray(data.options) ? data.options : [] });
    } catch (error) {
      reportFetchFailure('GET', '/api/watches/options', 0, 'Could not reach the server', error);
      dispatch({ type: 'optionsFailed', error: 'Could not reach the server.' });
    }
  }

  /** `site` is SharePoint's second half: the server checks the library is one of that site's. */
  async function add(provider: WatchProvider, scopeKey: string, site?: string) {
    dispatch({ type: 'sent' });
    const answer = await send('POST', '/api/watches', 'Could not start indexing.', {
      provider,
      scopeKey,
      ...(site ? { site } : {}),
    });
    if (!answer.ok) return dispatch({ type: 'failed', error: answer.error });
    dispatch({ type: 'added', kind: provider, created: answer.data.created === true });
    await load();
  }

  /** The person's own OneDrive, whole: there is nothing to choose, so no picker opens. */
  async function addOneDrive() {
    dispatch({ type: 'sent' });
    const answer = await send('POST', '/api/watches', 'Could not start indexing.', {
      provider: 'sharepoint',
      onedrive: true,
    });
    if (!answer.ok) return dispatch({ type: 'failed', error: answer.error });
    dispatch({ type: 'added', kind: 'onedrive', created: answer.data.created === true });
    await load();
  }

  async function stop(row: SourceRow) {
    dispatch({ type: 'sent' });
    const answer = await send(
      'DELETE',
      `/api/watches?provider=${row.provider}&scopeKey=${encodeURIComponent(row.scopeKey)}`,
      'Could not stop updates.'
    );
    if (!answer.ok) return dispatch({ type: 'failed', error: answer.error });
    dispatch({ type: 'stopped' });
    await load();
  }

  async function resume(row: SourceRow) {
    dispatch({ type: 'sent' });
    const answer = await send('POST', '/api/watches', 'Could not resume updates.', {
      provider: row.provider,
      scopeKey: row.scopeKey,
      resume: true,
    });
    if (!answer.ok) return dispatch({ type: 'failed', error: answer.error });
    dispatch({ type: 'resumed' });
    await load();
  }

  /** Renkei's own copy is dropped and read again; nothing is written to the tool. */
  async function rebuild(row: SourceRow) {
    dispatch({ type: 'sent' });
    const answer = await send('POST', '/api/watches/reindex', 'Could not start the rebuild.', {
      provider: row.provider,
      scopeKey: row.scopeKey,
    });
    if (!answer.ok) return dispatch({ type: 'failed', error: answer.error });
    dispatch({
      type: 'rebuilt',
      kind: row.kind,
      purged: Number(answer.data.purged ?? 0),
      discarded: Number(answer.data.discarded ?? 0),
    });
    await load();
  }

  /** Out of this person's search at once; Renkei's copy goes when nobody else has the source. */
  async function remove(row: SourceRow) {
    dispatch({ type: 'sent' });
    const answer = await send(
      'DELETE',
      `/api/watches?provider=${row.provider}&scopeKey=${encodeURIComponent(row.scopeKey)}&remove=1`,
      'Could not remove the source.'
    );
    if (!answer.ok) return dispatch({ type: 'failed', error: answer.error });
    dispatch({ type: 'removed', kind: row.kind });
    await load();
  }

  const totals = sourceTotals(state);
  const removal = removalOf(state, now);
  const rows = sourceRows(state, now);
  const filters = filterOptions(state);
  const offered = addableNow(addable, state);
  const picker = state.picker;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card>
          <Stat label="Sources kept up to date" value={totals.upToDate} />
        </Card>
        <Card>
          <Stat label="Items searchable now" value={totals.searchable} />
        </Card>
        <Card>
          <Stat label="Still being indexed" value={totals.indexing} />
        </Card>
        <Card>
          <Stat label="Needs attention" value={totals.needsAttention} />
        </Card>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {filters.length > 1 && (
          <div role="group" aria-label="Show sources from" className="flex flex-wrap gap-2">
            {filters.map((option) => (
              <button
                key={option.kind}
                type="button"
                aria-pressed={option.on}
                onClick={() => dispatch({ type: 'filterToggled', kind: option.kind })}
                className={cx(
                  chipClass(),
                  option.on &&
                    'border-blue-600 bg-blue-50 text-blue-800 dark:border-blue-400 dark:bg-blue-950 dark:text-blue-200'
                )}
              >
                {option.label} <span className="tabular-nums opacity-70">{option.count}</span>
              </button>
            ))}
          </div>
        )}
        {offered.length > 0 && !picker && (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <span className="text-xs text-gray-500 dark:text-gray-400">Index a</span>
            {offered.map((source) => (
              <Button
                key={source.kind}
                variant="secondary"
                size="sm"
                disabled={state.busy}
                onClick={() =>
                  void (source.kind === 'onedrive' ? addOneDrive() : openPicker(source.kind))
                }
              >
                {addLabel(source)}
              </Button>
            ))}
          </div>
        )}
      </div>

      {picker && (
        <div className={cx(insetClass(), 'p-3')}>
          <p className="mb-2 text-sm font-medium">
            Index a {sourceWords(picker.provider).tool} {sourceWords(picker.provider).one}
          </p>
          {picker.provider === 'sharepoint' ? (
            <SitePicker
              busy={state.busy}
              onPick={(driveId, siteId) => void add('sharepoint', driveId, siteId)}
              onCancel={() => dispatch({ type: 'pickerClosed' })}
            />
          ) : (
            <>
              {picker.options === null && picker.optionsError === null && (
                <p className="text-xs text-gray-500">
                  Loading {sourceWords(picker.provider).many}…
                </p>
              )}
              {picker.optionsError !== null && (
                <p className="mb-2 text-xs text-amber-700 dark:text-amber-400">
                  {picker.optionsError}
                </p>
              )}
              {(picker.options !== null || picker.optionsError !== null) && (
                <div className="flex flex-wrap items-center gap-2">
                  {picker.optionsError !== null ? (
                    <Input
                      uiSize="sm"
                      className="w-auto"
                      aria-label={`${sourceWords(picker.provider).tool} ${sourceWords(picker.provider).one}`}
                      value={picker.typedKey}
                      onChange={(event) =>
                        dispatch({ type: 'typedKeyChanged', value: event.target.value })
                      }
                      placeholder={
                        picker.provider === 'jira' ? 'Project key, e.g. ENG' : 'Space key or id'
                      }
                    />
                  ) : (
                    <Select
                      uiSize="sm"
                      className="w-auto min-w-48"
                      aria-label={`${sourceWords(picker.provider).tool} ${sourceWords(picker.provider).one}`}
                      value={picker.choice}
                      onChange={(event) =>
                        dispatch({ type: 'choiceChanged', choice: event.target.value })
                      }
                    >
                      <option value="">Choose a {sourceWords(picker.provider).one}…</option>
                      {(picker.options ?? []).map((option) => (
                        <option key={option.key} value={option.key}>
                          {option.label}
                          {option.hint ? ` (${option.hint})` : ''}
                        </option>
                      ))}
                    </Select>
                  )}
                  <Button
                    size="sm"
                    disabled={!canAdd(state)}
                    onClick={() => void add(picker.provider, keyToAdd(picker))}
                  >
                    Start indexing
                  </Button>
                </div>
              )}
              <Button
                variant="quiet"
                size="sm"
                className="mt-2"
                onClick={() => dispatch({ type: 'pickerClosed' })}
              >
                Cancel
              </Button>
            </>
          )}
        </div>
      )}

      {state.notice && <Notice>{state.notice}</Notice>}

      {state.sources !== null && state.sources.length === 0 && (
        <Card>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            Nothing indexed yet.{' '}
            {addable.length > 0
              ? 'Index a project, space or library to make its content searchable.'
              : ''}
          </p>
        </Card>
      )}

      {rows.length > 0 && (
        <Card padding="none">
          <ul className="divide-y divide-gray-100 dark:divide-gray-900">
            {rows.map((row) => (
              <li
                key={row.id}
                data-testid="source-row"
                className={cx(
                  'flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3',
                  row.status === 'failing' && 'bg-amber-50 dark:bg-amber-950/30'
                )}
              >
                <div className="min-w-0 flex-1 basis-48">
                  <p className="truncate text-sm font-medium">{row.name}</p>
                  <p className="truncate text-xs text-gray-500 dark:text-gray-400">
                    {row.kindLabel}
                  </p>
                </div>
                <div className="min-w-0 flex-1 basis-56">
                  <p className="flex flex-wrap items-center gap-2 text-sm">
                    <Badge tone={row.tone}>{row.statusLabel}</Badge>
                    <span className="tabular-nums">{row.searchable}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{row.detail}</p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-1">
                  {row.canStop && (
                    <Button
                      variant="quiet"
                      size="sm"
                      disabled={state.busy}
                      aria-label={`Stop updates of ${row.name}`}
                      onClick={() => void stop(row)}
                    >
                      Stop updates
                    </Button>
                  )}
                  {row.canResume && (
                    <Button
                      variant="quiet"
                      size="sm"
                      disabled={state.busy}
                      aria-label={`Resume updates of ${row.name}`}
                      onClick={() => void resume(row)}
                    >
                      Resume updates
                    </Button>
                  )}
                  <Button
                    variant="quiet"
                    size="sm"
                    disabled={state.busy}
                    aria-label={`Rebuild ${row.name}`}
                    title="Clear Renkei's indexed copy and read the source again"
                    onClick={() => void rebuild(row)}
                  >
                    Rebuild
                  </Button>
                  <Button
                    variant="quiet"
                    size="sm"
                    disabled={state.busy}
                    aria-label={`Remove ${row.name}`}
                    onClick={() => dispatch({ type: 'removeAsked', id: row.id })}
                  >
                    Remove
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {state.sources !== null && state.sources.length > 0 && (
        <p className="text-xs text-gray-500 dark:text-gray-400">
          <strong className="font-medium">Stop updates</strong> keeps what is indexed searchable.{' '}
          <strong className="font-medium">Rebuild</strong> clears Renkei&apos;s copy and reads the
          source again. <strong className="font-medium">Remove</strong> takes the source out of your
          search and your bots&apos; search. Nothing changes in the tool itself.
        </p>
      )}

      {removal && (
        <Modal
          title={`Remove ${removal.row.name} from Knowledge?`}
          size="sm"
          onClose={() => dispatch({ type: 'removeCancelled' })}
        >
          <div className="space-y-2 text-sm">
            <p>You and your bots stop seeing it in search, straight away.</p>
            <p>Renkei deletes its copy once nobody is using it.</p>
            <p>Nothing in {removal.tool} changes.</p>
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => dispatch({ type: 'removeCancelled' })}>
              Cancel
            </Button>
            <Button
              variant="dangerSolid"
              disabled={state.busy}
              onClick={() => void remove(removal.row)}
            >
              Remove
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
