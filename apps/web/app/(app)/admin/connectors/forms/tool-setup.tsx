'use client';

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { isRecord } from '@renkei/guards';
import { Badge, Button, Notice, cardClass } from '@renkei/ui';
import Modal from '@/components/modal';
import ScopePicker from '@/components/scope-picker';
import { LoadingRegion, SkeletonForm } from '@/components/skeleton';
import { reportFetchFailure } from '@/lib/fetch-json';
import { putJson } from './shared';
import { TOOL_SETUP_SPECS, type ToolSetupKey } from './tool-setup-specs';
import {
  INITIAL_TOOL_SETUP,
  disabledToSave,
  droppedScopes,
  groupRows,
  otherOptions,
  scopeCount,
  scopesNeeded,
  scopesToCopy,
  setupTools,
  toggled,
  toolCount,
  toolDetail,
  toolSetupReducer,
  type GroupRow,
  type ToolSetupAction,
  type ToolSetupSpec,
  type ToolSetupState,
} from './tool-setup.model';

export interface ToolSetupHandle {
  spec: ToolSetupSpec;
  state: ToolSetupState;
  dispatch: (action: ToolSetupAction) => void;
  /**
   * Saves which tools are off, given the boxes the form just saved as its
   * ceiling. Answers why it did not go through, or null.
   */
  save: (checked: ReadonlySet<string>) => Promise<string | null>;
  /** The tools that are not on, given the form's ticked boxes; null until the tools are read. */
  disabled: (checked: ReadonlySet<string>) => string[] | null;
}

/**
 * A registration's tools, read once, and the save of which are off — the
 * calls behind <ToolSetup>. The form keeps its ticked boxes and its own
 * save; it calls `save` here once that went through.
 *
 * Where one registration holds several instances, each with tools of its
 * own switched off (a Salesforce org), the form passes that instance's
 * list as `ofInstance` and saves `disabled(checked)` with the instance
 * itself: nothing is read from or written to the organization-wide list.
 */
export function useToolSetup(
  configKey: ToolSetupKey,
  ofInstance?: readonly string[]
): ToolSetupHandle {
  const spec: ToolSetupSpec = TOOL_SETUP_SPECS[configKey];
  const url = `/api/admin/connector-tools/${configKey}`;
  const [state, dispatch] = useReducer(toolSetupReducer, INITIAL_TOOL_SETUP);

  useEffect(() => {
    let cancelled = false;
    fetch(url)
      .then(async (response) => {
        const body: unknown = await response.json().catch(() => null);
        if (cancelled) return;
        if (!response.ok || !isRecord(body) || !Array.isArray(body.tools)) {
          const message = `The tools could not be listed (${response.status})`;
          reportFetchFailure('GET', url, response.status, message);
          dispatch({ type: 'failed', error: message });
          return;
        }
        dispatch({
          type: 'loaded',
          tools: setupTools(body.tools, spec),
          disabledTools:
            ofInstance ?? (Array.isArray(body.disabledTools) ? body.disabledTools : []),
        });
      })
      .catch((error: unknown) => {
        reportFetchFailure('GET', url, 0, 'Could not reach the server', error);
        if (!cancelled) dispatch({ type: 'failed', error: 'The tools could not be listed' });
      });
    return () => {
      cancelled = true;
    };
    // The instance's list is read once, with the tools: later picks are the page's.
  }, [url, spec]);

  const { tools, off } = state;
  const save = useCallback(
    async (checked: ReadonlySet<string>) => {
      if (!tools || ofInstance) return null;
      const disabledTools = disabledToSave(tools, { off, checked });
      const failure = await putJson(url, { disabledTools });
      if (failure) {
        const error = `The registration was saved, but which tools are off was not: ${failure}`;
        dispatch({ type: 'failed', error });
        return error;
      }
      dispatch({ type: 'saved', disabledTools });
      return null;
    },
    [tools, off, ofInstance, url]
  );
  const disabled = useCallback(
    (checked: ReadonlySet<string>) => (tools ? disabledToSave(tools, { off, checked }) : null),
    [tools, off]
  );

  return { spec, state, dispatch, save, disabled };
}

const sectionHead =
  'flex flex-wrap items-center gap-2 border-b border-gray-200 px-4 py-3 dark:border-gray-800';
const quiet = 'text-sm text-gray-600 dark:text-gray-400';
const boxClass = 'h-5 w-5 flex-none';
/** Past this many tools a group starts folded, so the page opens on its headings. */
const FOLD_OVER = 30;

/** A group's box: ticked when all its tools are on, a dash when only some are. */
function GroupBox({
  id,
  group,
  onToggle,
}: {
  id: string;
  group: GroupRow;
  onToggle: (on: boolean) => void;
}) {
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (box.current) box.current.indeterminate = group.some;
  }, [group.some]);
  return (
    <input
      ref={box}
      id={id}
      type="checkbox"
      className={boxClass}
      checked={group.all}
      onChange={(e) => onToggle(e.target.checked)}
    />
  );
}

/**
 * A registration's setup by tool, where a form used to list its
 * capability boxes: the admin ticks the tools people may be offered, and
 * the page says which scopes that takes at the provider. Ticking a tool
 * ticks the boxes it stands on in the form (`checked`, `onToggle` — the
 * form still saves the ceiling from them); a tool left off is offered to
 * nobody. The rules are tool-setup.model.ts.
 */
export function ToolSetup({
  setup,
  checked,
  onToggle,
  storedCeiling,
}: {
  setup: ToolSetupHandle;
  checked: ReadonlySet<string>;
  onToggle: (optionId: string, on: boolean) => void;
  /** The ceiling as last saved, to say which scopes are no longer needed. */
  storedCeiling?: string | null;
}) {
  const { spec, state, dispatch } = setup;
  const [copied, setCopied] = useState(false);
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const { tools } = state;

  if (!tools) {
    // Without the tools the boxes are still the ceiling: the form stays usable.
    return state.error ? (
      <div className="space-y-3">
        <Notice tone="warning">
          {state.error}. The permissions can still be set by capability.
        </Notice>
        <ScopePicker
          groups={[...spec.groups]}
          options={[...spec.options]}
          checked={checked}
          onToggle={onToggle}
        />
      </div>
    ) : (
      <LoadingRegion label="Loading tools…">
        <SkeletonForm fields={3} />
      </LoadingRegion>
    );
  }

  const picked = { off: state.off, checked };
  const groups = groupRows(tools, picked, spec.flags);
  const scopes = scopesNeeded(tools, picked, spec);
  const dropped = droppedScopes(scopes, storedCeiling, spec);
  const detail = toolDetail(tools, picked, state.open);
  const others = otherOptions(tools, spec.options);
  const folds = tools.length > FOLD_OVER;

  function toggle(names: readonly string[], on: boolean) {
    const next = toggled(tools ?? [], picked, names, on);
    for (const option of spec.options) {
      const now = next.checked.has(option.id);
      if (now !== checked.has(option.id)) onToggle(option.id, now);
    }
    dispatch({ type: 'picked', off: next.off });
    setCopied(false);
  }

  async function copyScopes() {
    await navigator.clipboard.writeText(scopesToCopy(scopes)).catch(() => undefined);
    setCopied(true);
  }

  return (
    <div className="space-y-4" data-testid="tool-setup">
      <div className="grid items-start gap-5 lg:grid-cols-[3fr_2fr]">
        <section className={cardClass('none')} aria-label="Tools">
          <div className={sectionHead}>
            <h3 className="flex-1 font-semibold">Tools</h3>
            <span className={quiet} data-testid="tool-count">
              {toolCount(tools, picked)}
            </span>
          </div>
          {groups.map((group) => {
            const id = `tool-group-${group.label.replace(/\W+/g, '-').toLowerCase()}`;
            const shown = !folds || unfolded.has(group.label);
            const on = group.tools.filter((tool) => tool.on).length;
            return (
              <div key={group.label} className="border-b border-gray-200 dark:border-gray-800">
                <div className="flex items-center gap-3 bg-gray-50 px-4 py-1 dark:bg-gray-900">
                  <GroupBox
                    id={id}
                    group={group}
                    onToggle={(next) =>
                      toggle(
                        group.tools.map((tool) => tool.name),
                        next
                      )
                    }
                  />
                  <label
                    htmlFor={id}
                    className="flex min-h-11 flex-1 items-center text-sm font-bold"
                  >
                    {group.label}
                  </label>
                  {group.flag && <Badge tone="amber">{group.flag}</Badge>}
                  {folds && (
                    <Button
                      type="button"
                      variant="quiet"
                      aria-expanded={shown}
                      aria-label={`${group.label} tools`}
                      onClick={() =>
                        setUnfolded((current) => {
                          const next = new Set(current);
                          if (shown) next.delete(group.label);
                          else next.add(group.label);
                          return next;
                        })
                      }
                    >
                      {on} of {group.tools.length} {shown ? '▾' : '▸'}
                    </Button>
                  )}
                </div>
                {shown &&
                  group.tools.map((tool) => (
                    <div key={tool.name} className="flex items-start gap-3 px-4 py-2">
                      <input
                        type="checkbox"
                        aria-label={tool.name}
                        className={`${boxClass} mt-3`}
                        checked={tool.on}
                        onChange={(e) => toggle([tool.name], e.target.checked)}
                      />
                      <div className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => dispatch({ type: 'toolOpened', name: tool.name })}
                            className="min-h-11 text-left font-mono text-sm font-semibold break-words text-blue-700 hover:underline dark:text-blue-300"
                          >
                            {tool.name}
                          </button>
                          {tool.acts && <Badge tone="blue">Changes things</Badge>}
                        </span>
                        <p className="mb-1 max-w-[60ch] text-sm text-gray-700 dark:text-gray-300">
                          {tool.summary}
                        </p>
                      </div>
                    </div>
                  ))}
              </div>
            );
          })}
          <p className={`${quiet} px-4 py-3`}>
            A tool that is off is not offered to anyone. Select a tool&apos;s name to see the scopes
            it needs.
          </p>
        </section>

        <section className={cardClass('none')} aria-label="Scopes needed">
          <div className={sectionHead}>
            <div className="min-w-0 flex-1">
              <h3 className="font-semibold">Scopes needed</h3>
              <div className={quiet} data-testid="scope-count">
                {scopeCount(scopes, spec.where)}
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
            <p className={`${quiet} p-4`}>Nothing to add for the tools that are on.</p>
          )}
          {spec.alwaysScopes.length > 0 && (
            <p className="px-4 py-2.5 text-xs text-gray-600 dark:text-gray-400">
              <code className="font-mono break-words">{spec.alwaysScopes.join(' ')}</code>
              <br />
              Always asked.
            </p>
          )}
          {dropped.length > 0 && (
            <p
              className="border-t border-gray-200 px-4 py-2.5 text-xs text-gray-600 dark:border-gray-800 dark:text-gray-400"
              data-testid="scopes-dropped"
            >
              Not needed any more, can be removed at the provider:{' '}
              <code className="font-mono break-words">{dropped.join(' ')}</code>
            </p>
          )}
        </section>
      </div>

      {others.length > 0 && (
        <div>
          <p className="mb-2 text-sm font-semibold">Other permissions</p>
          <p className={`${quiet} mb-3`}>
            These add no tool: they widen what the tools above can reach, or serve a page of Renkei
            rather than a chat.
          </p>
          <ScopePicker
            groups={[...spec.groups]}
            options={others}
            checked={checked}
            onToggle={onToggle}
          />
        </div>
      )}
      {state.error && <Notice tone="error">{state.error}</Notice>}

      {detail && (
        <Modal title={detail.name} size="lg" onClose={() => dispatch({ type: 'toolClosed' })}>
          <p className="text-sm text-gray-700 dark:text-gray-300">{detail.description}</p>
          <h3 className="mt-4 mb-1 text-sm font-semibold">Scopes it needs</h3>
          {detail.scopes.length === 0 ? (
            <p className={quiet}>None beyond what every connection carries.</p>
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
              onClick={() => toggle([detail.name], !detail.on)}
            >
              {detail.on ? 'Turn this tool off' : 'Turn this tool on'}
            </Button>
            <Button type="button" variant="quiet" onClick={() => dispatch({ type: 'toolClosed' })}>
              Close
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
