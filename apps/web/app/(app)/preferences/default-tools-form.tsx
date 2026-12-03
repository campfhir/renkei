'use client';

/**
 * The person's saved default toolsets — the actual, discoverable home for
 * the preferences that tools-dialog.tsx's "Save as my default" / "Clear
 * my default" links write to. Those links exist for convenience mid-chat;
 * this section is where someone finds and changes the setting on its own,
 * without needing to already be in a chat. Rendered twice: once for new
 * chats (`kind` 'chat', falling back to the core set) and once for new
 * code projects ('code', falling back to the code default, with Bitbucket
 * locked on — a new code project is given this toolset when it is made).
 *
 * The connectors are a table a person searches and ticks; what a tick, the
 * search and Save do is default-tools-form.model.ts.
 */

import { useReducer } from 'react';
import { Badge, Button, Input, cardClass } from '@renkei/ui';
import { chatClient } from '@/lib/chat/client';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import { DataFrame, DataTable, Th } from '@/components/data-table';
import {
  allBox,
  canResetTools,
  canSaveTools,
  defaultToolsReducer,
  initDefaultTools,
  toolRows,
  toolsOn,
  toolsTally,
  type ToolOption,
} from './default-tools-form.model';

export default function DefaultToolsForm({
  connectors,
  initialDefault,
  kind = 'chat',
  baseline,
  locked = [],
}: {
  connectors: ToolOption[];
  /** null = no saved default yet — the built-in default for the kind applies. */
  initialDefault: string[] | null;
  /** Which default this section is: for new chats, or for new code projects. */
  kind?: 'chat' | 'code';
  /** The built-in default shown when nothing is saved. */
  baseline: readonly string[];
  /** Always on for this kind (a code project's Bitbucket): checked, and not a choice. */
  locked?: readonly string[];
}) {
  const [state, dispatch] = useReducer(
    defaultToolsReducer,
    { options: connectors, saved: initialDefault, baseline, locked },
    initDefaultTools
  );
  const rows = toolRows(state);
  const all = allBox(state);
  const saving = state.status === 'saving';

  async function save() {
    dispatch({ type: 'saveStarted' });
    const result = await chatClient.setDefaultTools(toolsOn(state), kind);
    if (result.data) {
      dispatch({ type: 'saveSucceeded', saved: result.data.userDefault?.connectors ?? null });
    } else {
      dispatch({ type: 'saveFailed' });
    }
  }

  async function reset() {
    dispatch({ type: 'saveStarted' });
    const result = await chatClient.setDefaultTools(null, kind);
    dispatch({ type: result.error ? 'saveFailed' : 'resetSucceeded' });
  }

  const anchor = useCoachAnchor('prefs-default-tools');
  return (
    <section aria-labelledby={`default-tools-heading-${kind}`} {...anchor} className={cardClass()}>
      <h3 id={`default-tools-heading-${kind}`} className="font-semibold">
        {kind === 'code' ? 'Default tools for new code projects' : 'Default tools for new chats'}
      </h3>
      <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">
        {kind === 'code'
          ? 'What a code project is given the moment you create it — its chats start from the project’s toolset, and you can still change it on the project’s page or in any chat. Existing projects keep what they were made with. Bitbucket is always on in a code project.'
          : 'What a brand new chat starts with, before you pick anything for it — a project you start the chat in still wins over this if it has its own toolset, and anything you change inside a specific chat only ever affects that chat.'}
      </p>

      {connectors.length === 0 ? (
        <p className="mt-3 text-sm text-gray-500 dark:text-gray-400">
          Nothing connected yet — link a connector on the Connectors page.
        </p>
      ) : (
        <>
          <Input
            uiSize="sm"
            type="search"
            aria-label={kind === 'code' ? 'Search tools for code projects' : 'Search tools'}
            placeholder="Search tools"
            className="mt-3 max-w-64"
            value={state.query}
            onChange={(event) => dispatch({ type: 'searched', query: event.target.value })}
          />
          <DataFrame
            label={kind === 'code' ? 'Tools for new code projects' : 'Tools for new chats'}
            className="mt-2"
            bodyHeight="max-h-96"
            stickyFooter={false}
            footer={
              <span className="text-xs text-gray-500 tabular-nums dark:text-gray-400">
                {toolsTally(state)}
              </span>
            }
            table={
              <DataTable
                head={
                  <>
                    <Th className="w-10">
                      <input
                        type="checkbox"
                        aria-label="Turn every tool shown on or off"
                        checked={all === 'all'}
                        ref={(input) => {
                          if (input) input.indeterminate = all === 'some';
                        }}
                        onChange={(event) =>
                          dispatch({ type: 'allToggled', on: event.target.checked })
                        }
                      />
                    </Th>
                    <Th className="w-40 sm:w-48">Connector</Th>
                    <Th className="hidden sm:table-cell">What it does</Th>
                    <Th className="w-16 text-right">Tools</Th>
                  </>
                }
              >
                {rows.map(({ option, on, locked: fixed }) => (
                  <tr
                    key={option.key}
                    className="border-t border-gray-100 hover:bg-gray-50 dark:border-gray-900 dark:hover:bg-gray-900"
                  >
                    <td className="px-3 py-2">
                      <input
                        id={`default-tool-${kind}-${option.key}`}
                        type="checkbox"
                        checked={on}
                        disabled={fixed}
                        onChange={(event) =>
                          dispatch({ type: 'toggled', key: option.key, on: event.target.checked })
                        }
                      />
                    </td>
                    <td className="px-3 py-2">
                      <label htmlFor={`default-tool-${kind}-${option.key}`}>{option.label}</label>
                      {fixed ? (
                        <Badge tone="neutral" size="sm" className="ml-2">
                          Always on
                        </Badge>
                      ) : null}
                    </td>
                    <td className="hidden px-3 py-2 text-gray-600 sm:table-cell dark:text-gray-400">
                      {option.summary}
                    </td>
                    <td className="px-3 py-2 text-right text-gray-600 tabular-nums dark:text-gray-400">
                      {option.count}
                    </td>
                  </tr>
                ))}
                {rows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={4}
                      className="px-3 py-6 text-center text-gray-500 dark:text-gray-400"
                    >
                      No tool matches “{state.query.trim()}”.
                    </td>
                  </tr>
                ) : null}
              </DataTable>
            }
          />
        </>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button onClick={() => void save()} disabled={!canSaveTools(state)}>
          {saving ? 'Saving…' : 'Save default'}
        </Button>
        {canResetTools(state) ? (
          <button
            type="button"
            onClick={() => void reset()}
            disabled={saving}
            className="text-sm text-gray-500 hover:underline disabled:opacity-50"
          >
            {kind === 'code' ? 'Reset to the code default' : 'Reset to the core set'}
          </button>
        ) : null}
        {state.status === 'saved' ? <span className="text-sm text-green-700">Saved.</span> : null}
        {state.status === 'failed' ? (
          <span className="text-sm text-red-600 dark:text-red-400">Could not save.</span>
        ) : null}
      </div>
    </section>
  );
}
