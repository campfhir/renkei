'use client';

/**
 * What a chat may do without asking, and what it may never do — decided
 * per tool, ahead of time.
 *
 * Every act tool the person can reach is listed (permission-catalog.ts),
 * one fold per connector plus the chat's own tools and a code space's,
 * shut by default: there are a couple of hundred act tools across the
 * connectors, and a page that laid them all out flat would be a wall.
 * Each fold's line says how many of its tools are allowed or blocked, so
 * a shut fold still tells the person where their decisions are.
 *
 * Three answers per tool: Ask (the default — the chat parks and its card
 * asks), Allow (runs unasked; what "Always allow" on the card writes),
 * Block (never offered to the model, refused if it calls the name from
 * memory). A connector-wide "all" for each answer sits at the top of its
 * fold. Nothing is saved until Save, like the notifications form: a
 * person working through a connector should not fire a request per click.
 * Those rules are tool-permissions-form.model.ts's, tested beside it.
 */

import { useId, useMemo, useReducer } from 'react';
import ConnectorIcon from '@/components/connector-icon';
import { Icon, ICONS } from '@/components/icons';
import { chatClient } from '@/lib/chat/client';
// The PURE half, not permission-prefs.ts: that one reaches the database,
// and a client component that pulled it in would drag `pg` into the bundle.
import {
  CHAT_OWN_TOOLS_KEY,
  CODE_TOOLS_KEY,
  type ActToolGroup,
  type ChatToolPermissionPrefs,
  type ToolPermissionRule,
} from '@/lib/chat/permission-rules';
import {
  canSave,
  groupSummary,
  initToolPermissions,
  allowLocked,
  shownRule,
  saveBody,
  toolPermissionsReducer,
  unlistedDecisions,
} from './tool-permissions-form.model';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import { buttonClass, cardClass } from '@renkei/ui';

const RULES: readonly { rule: ToolPermissionRule; label: string; hint: string }[] = [
  { rule: 'ask', label: 'Ask', hint: 'The chat stops and asks each time.' },
  { rule: 'allow', label: 'Allow', hint: 'Runs without asking.' },
  { rule: 'deny', label: 'Block', hint: 'Never offered to the chat; refused if it tries.' },
];

export default function ToolPermissionsForm({
  groups,
  initial,
  locked = [],
  kind = 'chat',
}: {
  /** Which kind of chat these lists are for (ordinary, chat space, code space). */
  kind?: 'chat' | 'space' | 'code';
  groups: ActToolGroup[];
  initial: ChatToolPermissionPrefs;
  /** The organization's locked high-risk tools: Allow is not offered for them. */
  locked?: string[];
}) {
  const [state, dispatch] = useReducer(
    toolPermissionsReducer,
    { prefs: initial, locked, groups },
    initToolPermissions
  );
  const { prefs, status } = state;
  // While the page streams in it can hold two copies of this form for a
  // moment. Radios that share a name are one group to the browser, so a
  // fixed name would let one copy uncheck the other's.
  const formId = useId();

  async function save() {
    dispatch({ type: 'save-started' });
    const result = await chatClient.setToolPermissions(saveBody(state), kind);
    if (result.data) dispatch({ type: 'save-succeeded', stored: result.data });
    else dispatch({ type: 'save-failed' });
  }

  const unlisted = useMemo(() => unlistedDecisions(groups, prefs), [groups, prefs]);

  const anchor = useCoachAnchor('prefs-permissions');
  return (
    <section aria-labelledby="tool-permissions-heading" {...anchor} className={cardClass('none')}>
      <div className="p-4 pb-3">
        <h3 id="tool-permissions-heading" className="font-semibold">
          What a chat may do
        </h3>
        <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">
          A chat asks before it does anything that changes something — files an issue, sends a
          message, writes a file. Decide ahead of time here, per tool: keep asking, allow it without
          asking, or block it so the chat never sees it. &ldquo;Always allow&rdquo; on a
          chat&rsquo;s permission card lands here too. Tools that only read never ask, but you can
          still block one here.
        </p>
      </div>

      <div className="space-y-1.5 border-t border-gray-200 px-4 py-3 dark:border-gray-800">
        {groups.map((group) => {
          const summary = groupSummary(group, prefs);
          return (
            <details
              key={group.key}
              className="rounded-lg border border-gray-200 dark:border-gray-800"
            >
              <summary className="flex cursor-pointer list-none items-center gap-2 p-3 text-sm">
                {group.key === CHAT_OWN_TOOLS_KEY ? (
                  <Icon path={ICONS.chat} className="h-4 w-4 shrink-0 text-gray-500" />
                ) : group.key === CODE_TOOLS_KEY ? (
                  <Icon path={ICONS.code} className="h-4 w-4 shrink-0 text-gray-500" />
                ) : (
                  <ConnectorIcon capabilityKey={group.key} label={group.label} size={16} />
                )}
                <span className="min-w-0 flex-1 truncate font-medium">{group.label}</span>
                <span className="shrink-0 text-xs text-gray-500 dark:text-gray-400">{summary}</span>
                <span aria-hidden="true" className="shrink-0 text-gray-400">
                  ▾
                </span>
              </summary>

              <div className="border-t border-gray-200 dark:border-gray-800">
                <div className="flex flex-wrap items-center gap-3 px-3 pt-3 text-xs">
                  <span className="text-gray-500 dark:text-gray-400">All of {group.label}:</span>
                  {RULES.map(({ rule, label }) => (
                    <button
                      key={rule}
                      type="button"
                      onClick={() => dispatch({ type: 'set-all', group, rule })}
                      className={
                        rule === 'deny'
                          ? 'text-red-600 hover:underline dark:text-red-400'
                          : 'text-blue-600 hover:underline dark:text-blue-400'
                      }
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="overflow-x-auto">
                  {/* No minimum width, unlike the notification tables: the
                      tool column wraps, so the three answers stay on
                      screen on a phone instead of past the fold's edge. */}
                  <table className="w-full border-collapse text-sm">
                    <thead>
                      <tr className="text-left text-xs font-medium text-gray-500 dark:text-gray-400">
                        <th className="px-3 py-2 font-medium">Tool</th>
                        {RULES.map(({ rule, label, hint }) => (
                          <th key={rule} className="w-14 px-1 py-2 text-center font-medium">
                            <span title={hint}>{label}</span>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {group.tools.map((tool) => {
                        const current = shownRule(state, tool.name);
                        return (
                          <tr
                            key={tool.name}
                            className={`border-t border-gray-100 dark:border-gray-900 ${
                              current === 'deny' ? 'bg-red-50/60 dark:bg-red-950/20' : ''
                            }`}
                          >
                            <td className="px-3 py-2 align-top">
                              <span className="font-medium">{tool.label}</span>
                              {tool.read ? (
                                <span
                                  className="ml-2 rounded-sm bg-gray-100 px-1 text-[11px] text-gray-600 dark:bg-gray-800 dark:text-gray-400"
                                  title="Only reads: it never asks, but you can block it"
                                >
                                  reads
                                </span>
                              ) : null}
                              <code className="ml-2 font-mono text-xs break-all text-gray-500 dark:text-gray-400">
                                {tool.name}
                              </code>
                            </td>
                            {RULES.map(({ rule, label }) =>
                              tool.read && rule === 'ask' ? (
                                // A reading tool never asks: no Ask to choose.
                                <td
                                  key={rule}
                                  className="px-1 py-2 text-center align-top text-gray-400"
                                  aria-hidden="true"
                                >
                                  —
                                </td>
                              ) : (
                                <td key={rule} className="px-1 py-2 text-center align-top">
                                  <input
                                    type="radio"
                                    disabled={rule === 'allow' && allowLocked(state, tool.name)}
                                    title={
                                      rule === 'allow' && allowLocked(state, tool.name)
                                        ? 'Your organization locks this tool as high risk: it always asks'
                                        : undefined
                                    }
                                    name={`${formId}:${tool.name}`}
                                    // The wire name is part of the accessible name:
                                    // two tools can share a title within a connector.
                                    aria-label={`${tool.label} (${tool.name}) — ${label}`}
                                    checked={current === rule}
                                    onChange={() =>
                                      dispatch({ type: 'set-rule', name: tool.name, rule })
                                    }
                                  />
                                </td>
                              )
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </details>
          );
        })}
        {unlisted.length > 0 ? (
          <p className="px-1 pt-1 text-xs text-gray-500 dark:text-gray-400">
            Also decided, for tools not offered to you right now:{' '}
            {unlisted.map(({ name, rule }, index) => (
              <span key={name}>
                {index > 0 ? ', ' : ''}
                <code className="font-mono">{name}</code>
                {rule === 'deny' ? ' (blocked)' : ' (allowed)'}
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'set-rule', name, rule: 'ask' })}
                  className="ml-1 text-blue-600 hover:underline dark:text-blue-400"
                >
                  ask again
                </button>
              </span>
            ))}
          </p>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t border-gray-200 px-4 py-3 dark:border-gray-800">
        <button
          type="button"
          onClick={() => void save()}
          disabled={!canSave(state)}
          className={buttonClass('primary', 'lg')}
        >
          {status === 'saving' ? 'Saving…' : 'Save'}
        </button>
        {status === 'saved' ? <span className="text-sm text-green-700">Saved.</span> : null}
        {status === 'failed' ? (
          <span className="text-sm text-red-600 dark:text-red-400">Could not save.</span>
        ) : null}
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Applies from the next message you send, in every chat of this kind.
        </p>
      </div>
    </section>
  );
}
