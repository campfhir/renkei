'use client';

/**
 * invariant: toggling anything pins an explicit list on the chat. The
 * list comes from the person's own catalog, so a connector they have not
 * linked never appears, except one the chat's space requires (`locked`,
 * e.g. Bitbucket in a code space): shown checked and not uncheckable, or,
 * when the person has not linked it, as missing, with where to link it.
 *
 * why: a dialog rather than a popover: the catalog has grown past what a
 * popover can show without running off the screen, so the list scrolls
 * in a box of its own and the actions stay put in a footer whatever the
 * list's length or the screen's height.
 */

import React, { useEffect, useReducer, useState } from 'react';
import Modal from '@/components/modal';
import ConnectorIcon from '@/components/connector-icon';
import { Icon, ICONS } from '@/components/icons';
import { chatClient } from '@/lib/chat/client';
import { LoadingLine } from '@/components/skeleton';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import { subscribePreferencesChanged } from '@/lib/preferences-events';
import { defaultToolsReload } from '../../preferences-sync.model';
import ChatToolAnswers from './chat-tool-answers';
import {
  connectorLabel,
  optionLabel,
  effectiveTools,
  instanceChecked,
  explanation as explanationFor,
  footer as footerFor,
  hasConnectors,
  initialToolsDialogState,
  isLocked as isLockedKey,
  listView,
  missingLocked as missingLockedFor,
  needsConnectors,
  saveDefaultConnectors,
  toggledInstance,
  toggledTools,
  toolsDialogReducer,
  triggerCount,
  type ToolsDialogProps,
} from './tools-dialog.model';
import { buttonClass, fieldClass } from '@renkei/ui';

const footerButton = buttonClass('secondary');

export default function ToolsDialog({
  selected,
  onChange,
  context = 'chat',
  kind = 'chat',
  locked,
  saveDefault,
  spaceDefault = null,
  open: controlledOpen,
  onOpenChange,
  trigger = true,
  chatId,
}: {
  selected: string[] | null;
  onChange: (next: string[] | null) => void;
  /**
   * why: 'space' hides "Save as my default" / "Clear my default", which
   * write the person's own cross-chat preference. A space's toolset is its
   * own stored setting, saved the moment a box here is toggled; writing
   * the user-level preference from inside a space's settings would read as
   * "set this space's default" while changing something else.
   */
  context?: 'chat' | 'space';
  /**
   * invariant: which defaults apply when nothing is chosen, and which personal default
   * the save actions write: 'chat' (the person's chat default, else the
   * core set) or 'code' (their code-space default, else the code default
   * — tool-config.ts, tool-prefs.ts).
   */
  kind?: 'chat' | 'code';
  /** invariant: offer the personal-default actions whatever the context (the new code space form). */
  saveDefault?: boolean;
  /**
   * invariant: the tier between "nothing chosen on this chat" and the
   * person's personal default, matching the server's chat ?? space ??
   * userDefault ?? default chain (tool-config.ts's effectiveToolConfig).
   * Null outside a space, or when the space has none. Only meaningful in
   * `context: 'chat'`; a space's own dialog has no higher tier than
   * personal/built-in.
   */
  spaceDefault?: string[] | null;
  /**
   * invariant: always on in this chat, whatever is chosen: a code space's
   * Bitbucket and GitHub (tool-config.ts's CODE_SPACE_CONNECTORS). The
   * server adds them to every turn's toolset too; here they render checked
   * and disabled so the picker says what the turn will do.
   */
  locked?: readonly string[];
  /**
   * invariant: when opened from elsewhere (the space page's "⋯" → Tools),
   * the caller holds whether it is open and gets told when it should
   * close, and `trigger: false` leaves out the button.
   */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  trigger?: boolean;
  /**
   * invariant: set when the dialog is about one chat (its owner's view):
   * the dialog then also lists what was allowed or blocked in this chat
   * from its permission cards, with a way to take each back.
   */
  chatId?: string;
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = controlledOpen ?? ownOpen;
  const setOpen = (next: boolean) => {
    if (onOpenChange) onOpenChange(next);
    else setOwnOpen(next);
  };
  const toolsAnchor = useCoachAnchor('chat-tools');
  const [state, dispatch] = useReducer(toolsDialogReducer, undefined, initialToolsDialogState);
  const model: ToolsDialogProps = {
    selected,
    context,
    kind,
    saveDefault,
    spaceDefault,
    locked: locked ?? [],
  };

  const loadNeeded = needsConnectors(state, open);
  useEffect(() => {
    if (!loadNeeded) return;
    void chatClient.connectors().then((result) => {
      if (result.data) dispatch({ type: 'connectorsLoaded', answer: result.data });
      else dispatch({ type: 'connectorsFailed' });
    });
  }, [loadNeeded]);

  useEffect(
    () =>
      subscribePreferencesChanged(({ documents }) => {
        if (defaultToolsReload(documents)) dispatch({ type: 'defaultsChangedElsewhere' });
      }),
    []
  );

  // why: the search and the "Saved" word are for one opening of the dialog.
  useEffect(() => {
    if (!open) dispatch({ type: 'closed' });
  }, [open]);

  const effective = effectiveTools(state, model);
  const count = triggerCount(model);
  const missingLocked = missingLockedFor(state, model);
  const list = listView(state);
  const foot = footerFor(state, model);
  const explanation = explanationFor(model);

  const saveAsDefault = () => {
    dispatch({ type: 'saveDefaultStarted' });
    void chatClient.setDefaultTools(saveDefaultConnectors(state, model), kind).then((result) => {
      dispatch({
        type: 'saveDefaultAnswered',
        kind,
        ok: Boolean(result.data),
        connectors: result.data?.userDefault?.connectors ?? null,
      });
    });
  };
  const clearDefault = () => {
    dispatch({ type: 'clearDefaultStarted' });
    void chatClient.setDefaultTools(null, kind).then(() => {
      dispatch({ type: 'clearDefaultAnswered', kind });
    });
  };

  return (
    <>
      {trigger ? (
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label="Tools"
          title="Which tools the assistant may use"
          {...toolsAnchor}
          className={`${buttonClass('secondary', 'sm')} flex items-center gap-1.5`}
        >
          <Icon path={ICONS.tool} className="h-4 w-4" />
          <span className="hidden sm:inline">Tools</span>
          {count !== null ? <span className="text-gray-400">{count}</span> : null}
        </button>
      ) : null}
      {open ? (
        <Modal title="Tools" onClose={() => setOpen(false)}>
          <div className="flex max-h-[75vh] flex-col text-sm" data-testid="tools-dialog">
            <p className="mb-2 text-xs text-gray-500">{explanation}</p>

            {hasConnectors(state) ? (
              <input
                type="search"
                value={state.filter}
                onChange={(event) =>
                  dispatch({ type: 'filterChanged', filter: event.target.value })
                }
                placeholder="Search connectors"
                aria-label="Search connectors"
                autoComplete="off"
                autoFocus
                className={`${fieldClass('sm')} mb-2`}
              />
            ) : null}
            <div
              className="min-h-0 flex-1 overflow-y-auto rounded-md border border-gray-200 p-1 dark:border-gray-800"
              data-testid="tools-dialog-list"
            >
              {list.kind === 'loading' ? (
                <LoadingLine size="xs" className="px-1 py-1" label="Loading connectors…" />
              ) : list.kind === 'nothing-connected' ? (
                <p className="px-1 py-1 text-xs text-gray-500">
                  Nothing connected yet — link a connector on the Connectors page.
                </p>
              ) : list.kind === 'no-match' ? (
                <p className="px-1 py-1 text-xs text-gray-500">
                  No connector matches “{list.filter}”.
                </p>
              ) : (
                list.rows.map((option) => {
                  const isLocked = isLockedKey(model, option.key);
                  return (
                    <React.Fragment key={option.key}>
                      <label
                        title={isLocked ? 'Always on in a code space' : undefined}
                        className={`flex items-center gap-2 rounded px-2 py-1.5 ${
                          isLocked ? 'cursor-default' : 'hover:bg-gray-100 dark:hover:bg-gray-800'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={effective.has(option.key)}
                          disabled={isLocked}
                          aria-label={
                            isLocked
                              ? `${optionLabel(option)} (always on in a code space)`
                              : undefined
                          }
                          onChange={(event) =>
                            onChange(toggledTools(state, model, option.key, event.target.checked))
                          }
                        />
                        <ConnectorIcon
                          capabilityKey={option.key}
                          label={optionLabel(option)}
                          size={16}
                        />
                        <span className="flex-1">{optionLabel(option)}</span>
                        {isLocked ? (
                          <Icon path={ICONS.lock} className="h-3.5 w-3.5 text-gray-400" />
                        ) : null}
                        <span className="text-xs text-gray-400">{option.count}</span>
                      </label>
                      {effective.has(option.key) &&
                        option.instances?.map((instance) => (
                          <label
                            key={instance.key}
                            className="flex items-center gap-2 rounded py-1 pl-8 pr-2 text-xs hover:bg-gray-100 dark:hover:bg-gray-800"
                          >
                            <input
                              type="checkbox"
                              checked={instanceChecked(effective, option, instance.key)}
                              onChange={(event) =>
                                onChange(
                                  toggledInstance(
                                    state,
                                    model,
                                    option,
                                    instance.key,
                                    event.target.checked
                                  )
                                )
                              }
                            />
                            <span className="flex-1">{instance.label}</span>
                          </label>
                        ))}
                    </React.Fragment>
                  );
                })
              )}
              {missingLocked.map((key) => (
                <div
                  key={key}
                  className="flex items-center gap-2 rounded px-2 py-1.5 text-gray-400"
                  title="Always on in a code space, but not linked yet"
                >
                  <input
                    type="checkbox"
                    checked
                    disabled
                    aria-label={`${connectorLabel(key)} (always on in a code space, not linked yet)`}
                  />
                  <span className="flex-1">
                    {connectorLabel(key)}
                    {' — '}
                    <a
                      href={`/connectors`}
                      className="text-blue-600 hover:underline dark:text-blue-400"
                    >
                      not linked yet
                    </a>
                  </span>
                  <Icon path={ICONS.lock} className="h-3.5 w-3.5" />
                </div>
              ))}
            </div>
            {chatId ? <ChatToolAnswers chatId={chatId} /> : null}
            {foot.spaceNote ? (
              <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
                Saved on the space as soon as you toggle it. Your personal default for new chats
                outside this space lives in{' '}
                <a
                  href={`/preferences/chats`}
                  className="text-blue-600 hover:underline dark:text-blue-400"
                >
                  Preferences
                </a>
                .
              </p>
            ) : null}
            <div
              className="mt-3 flex shrink-0 flex-wrap items-center gap-2 border-t border-gray-200 pt-3 dark:border-gray-800"
              data-testid="tools-dialog-footer"
            >
              {state.savedWord ? (
                <span role="status" className="text-xs text-green-700 dark:text-green-400">
                  {state.savedWord}
                </span>
              ) : null}
              {foot.reset ? (
                <button
                  type="button"
                  onClick={() => onChange(null)}
                  className="text-xs text-blue-600 hover:underline dark:text-blue-400"
                >
                  Reset to defaults
                </button>
              ) : null}
              <span className="ml-auto flex flex-wrap items-center justify-end gap-2">
                {foot.clear ? (
                  <button
                    type="button"
                    disabled={foot.clear.disabled}
                    onClick={clearDefault}
                    className={footerButton}
                  >
                    Clear my default
                  </button>
                ) : null}
                {foot.save ? (
                  <button
                    type="button"
                    disabled={foot.save.disabled}
                    onClick={saveAsDefault}
                    className={footerButton}
                  >
                    {foot.save.label}
                  </button>
                ) : null}
                <button type="button" onClick={() => setOpen(false)} className={buttonClass()}>
                  Done
                </button>
              </span>
            </div>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
