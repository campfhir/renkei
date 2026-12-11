'use client';

/**
 * The "What it may do" tab of a bot: everything its owner could let it
 * use, in three levels — what is connected, a kind of thing under that,
 * and a single tool — so most people make four choices in place of
 * thirty and the few who want to be exact still can.
 *
 * Each connector is a card with one choice for all of it. "Be more exact"
 * opens its kinds ("Look things up", "Emails", "Meetings"), each with its
 * own choice, and "Show the tools" opens a kind to its tools. Nothing is
 * saved per press: one choice at the top moves many tools, so the edits
 * wait in a bar at the foot of the page ("6 changes · Save · Discard").
 *
 * What a choice sets, what each row reads, the count of changes, the cap
 * and the request are permissions.model.ts's, tested beside it. This file
 * draws the tree, makes the one call and dispatches its answer.
 */

import { useMemo, useReducer } from 'react';
import {
  Badge,
  Button,
  Input,
  Notice,
  Select,
  buttonClass,
  cardClass,
  insetClass,
} from '@renkei/ui';
import ConnectorIcon from '@/components/connector-icon';
import { Icon, ICONS } from '@/components/icons';
import type { StoredAgent } from '@/lib/agents/store';
import { sendJsonFull } from '@/lib/fetch-json';
import { useRefresh } from '@/lib/use-refresh';
import {
  LEVEL_LABEL,
  OTHER_CONNECTOR,
  canSave,
  changeCount,
  changesLine,
  initPermissions,
  overCapMessage,
  permissionTree,
  permissionsReducer,
  policyNote,
  refusalLines,
  saveBody,
  type ActApprovalPolicy,
  type CatalogTool,
  type ConnectorNode,
  type GroupLevel,
  type GroupNode,
  type PermissionsAction,
  type Preset,
  type ToolLevel,
  type ToolNode,
} from './permissions.model';

const muted = 'text-gray-600 dark:text-gray-400';
const expander = 'font-medium text-blue-700 hover:underline dark:text-blue-400';

/** A level as a badge, for a person who can look but not change. */
function LevelBadge({ level }: { level: GroupLevel }) {
  const tone = level === 'allowed' ? 'green' : level === 'ask' ? 'amber' : 'neutral';
  return <Badge tone={tone}>{LEVEL_LABEL[level]}</Badge>;
}

/** Off / Ask first / Allowed for a kind or a tool; "Mixed" shows but cannot be chosen. */
function LevelControl({
  label,
  level,
  options,
  editable,
  onChange,
}: {
  /** What the choice is about, for a screen reader: the visible name is beside it. */
  label: string;
  level: GroupLevel;
  options: ToolLevel[];
  editable: boolean;
  onChange: (level: ToolLevel) => void;
}) {
  if (!editable) return <LevelBadge level={level} />;
  return (
    <div className="w-full shrink-0 sm:w-36">
      <Select
        uiSize="sm"
        aria-label={label}
        value={level}
        onChange={(event) => {
          const chosen = options.find((option) => option === event.target.value);
          if (chosen) onChange(chosen);
        }}
      >
        {level === 'mixed' ? (
          <option value="mixed" disabled>
            {LEVEL_LABEL.mixed}
          </option>
        ) : null}
        {options.map((option) => (
          <option key={option} value={option}>
            {LEVEL_LABEL[option]}
          </option>
        ))}
      </Select>
    </div>
  );
}

function ToolRow({
  tool,
  editable,
  dispatch,
}: {
  tool: ToolNode;
  editable: boolean;
  dispatch: (action: PermissionsAction) => void;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2">
      <div className="min-w-0 flex-1 basis-48">
        <div className="text-sm">{tool.title}</div>
        <code className={`font-mono text-xs break-all ${muted}`}>{tool.name}</code>
        {tool.locked ? (
          <div className="mt-0.5 text-xs text-amber-700 dark:text-amber-400">
            Your organization requires asking
          </div>
        ) : null}
      </div>
      <LevelControl
        // The wire name is part of the name: two tools can share a title.
        label={`${tool.title} (${tool.name})`}
        level={tool.level}
        options={tool.options}
        editable={editable}
        onChange={(level) => dispatch({ type: 'toolSet', name: tool.name, level })}
      />
    </li>
  );
}

function GroupRows({
  connector,
  group,
  editable,
  searching,
  dispatch,
}: {
  connector: ConnectorNode;
  group: GroupNode;
  editable: boolean;
  searching: boolean;
  dispatch: (action: PermissionsAction) => void;
}) {
  const listId = `permission-tools-${group.key}`;
  return (
    <div className="border-t border-gray-200 py-3 sm:pl-10 dark:border-gray-800">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-48">
          <h4 className="text-sm font-semibold">{group.title}</h4>
          <div className={`text-xs ${muted}`}>
            {group.countLine}
            {searching ? null : (
              <>
                {' · '}
                <button
                  type="button"
                  aria-expanded={group.open}
                  aria-controls={listId}
                  aria-label={`${group.open ? 'Hide' : 'Show'} the tools of ${connector.label}, ${group.title}`}
                  onClick={() => dispatch({ type: 'groupToggled', group: group.key })}
                  className={expander}
                >
                  {group.open ? 'Hide the tools' : 'Show the tools'}
                </button>
              </>
            )}
          </div>
        </div>
        {/* While a search hides some of its tools, a kind only says where it stands. */}
        <LevelControl
          label={`${connector.label}, ${group.title}`}
          level={group.level}
          options={group.options}
          editable={editable && !searching}
          onChange={(level) => dispatch({ type: 'groupSet', group: group.key, level })}
        />
      </div>
      {group.open ? (
        <ul
          id={listId}
          className={`mt-2 divide-y divide-gray-100 dark:divide-gray-900 ${insetClass()}`}
        >
          {group.tools.map((tool) => (
            <ToolRow key={tool.name} tool={tool} editable={editable} dispatch={dispatch} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function ConnectorCard({
  connector,
  editable,
  searching,
  dispatch,
}: {
  connector: ConnectorNode;
  editable: boolean;
  searching: boolean;
  dispatch: (action: PermissionsAction) => void;
}) {
  const groupsId = `permission-kinds-${connector.key}`;
  const shown = connector.presets.find((entry) => entry.preset === connector.preset);
  return (
    <section aria-label={connector.label} className={`${cardClass('none')} px-4`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center" aria-hidden="true">
          {connector.key === OTHER_CONNECTOR ? (
            <Icon path={ICONS.tool} className="h-5 w-5 text-gray-500" />
          ) : (
            <ConnectorIcon
              capabilityKey={connector.key}
              label={connector.label}
              size={20}
              maxWidth={28}
            />
          )}
        </span>
        <div className="min-w-0 flex-1 basis-48">
          <h3 className="font-semibold">{connector.label}</h3>
          <div className={`text-xs ${muted}`}>
            {connector.countLine}
            {searching ? null : (
              <>
                {' · '}
                <button
                  type="button"
                  aria-expanded={connector.open}
                  aria-controls={groupsId}
                  aria-label={
                    connector.open
                      ? `Close ${connector.label}`
                      : `Be more exact about ${connector.label}`
                  }
                  onClick={() => dispatch({ type: 'connectorToggled', connector: connector.key })}
                  className={expander}
                >
                  {connector.open ? 'Close' : 'Be more exact'}
                </button>
              </>
            )}
          </div>
        </div>
        {editable && !searching ? (
          <div className="w-full shrink-0 sm:w-64">
            <Select
              uiSize="sm"
              aria-label={`What it may do with ${connector.label}`}
              value={connector.preset}
              onChange={(event) => {
                const chosen = connector.presets.find(
                  (entry) => entry.preset === event.target.value
                );
                if (chosen) {
                  dispatch({
                    type: 'presetChosen',
                    connector: connector.key,
                    preset: chosen.preset,
                  });
                }
              }}
            >
              {connector.presets.map((entry) => (
                <option key={entry.preset} value={entry.preset}>
                  {entry.label}
                </option>
              ))}
            </Select>
          </div>
        ) : (
          <Badge tone={presetTone(connector.preset)}>{shown?.label ?? 'Custom'}</Badge>
        )}
      </div>
      {connector.open ? (
        <div id={groupsId}>
          {connector.groups.map((group) => (
            <GroupRows
              key={group.key}
              connector={connector}
              group={group}
              editable={editable}
              searching={searching}
              dispatch={dispatch}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}

function presetTone(preset: Preset): 'neutral' | 'green' | 'amber' | 'blue' {
  if (preset === 'off') return 'neutral';
  if (preset === 'look') return 'green';
  return preset === 'look-ask' ? 'amber' : 'blue';
}

export default function PermissionsPanel({
  agent,
  catalog,
  lockedTools,
  actApprovalPolicy,
  canEdit,
}: {
  agent: StoredAgent;
  /** What the bot's owner could give it (`offeredToBot`). */
  catalog: CatalogTool[];
  lockedTools: string[];
  actApprovalPolicy: ActApprovalPolicy;
  canEdit: boolean;
}) {
  const [state, dispatch] = useReducer(
    permissionsReducer,
    { catalog, tools: agent.tools, allowedActions: agent.allowedActions, lockedTools },
    initPermissions
  );
  const { refresh, pending } = useRefresh();
  const tree = useMemo(() => permissionTree(state), [state]);
  const overCap = overCapMessage(state);
  const note = policyNote(actApprovalPolicy);
  const nothingToShow = tree.connectors.length === 0 && tree.unavailable.length === 0;

  async function save() {
    const body = saveBody(state, agent);
    dispatch({ type: 'saveSent' });
    const result = await sendJsonFull(`/api/agents/${agent.id}`, 'PUT', body);
    if (result.error) {
      dispatch({ type: 'saveRefused', issues: refusalLines(result.data, result.error) });
      return;
    }
    dispatch({ type: 'saved', tools: body.tools, allowedActions: body.allowedActions });
    refresh();
  }

  return (
    <div className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold">What this bot may do</h2>
        <p className={`mt-0.5 text-sm ${muted}`}>
          {canEdit
            ? 'One choice for each thing you have connected. Open one only if you want to be more exact.'
            : 'What it can look up, and what it can change with or without asking first.'}
        </p>
      </div>

      {note ? <Notice tone="info">{note}</Notice> : null}

      <Input
        type="search"
        aria-label="Find a tool by name"
        placeholder="Find a tool by name"
        value={state.search}
        onChange={(event) => dispatch({ type: 'searchChanged', value: event.target.value })}
      />

      {nothingToShow ? (
        <p className={`${cardClass()} text-sm ${muted}`}>
          {tree.searching
            ? 'No tool has that in its name.'
            : 'Nothing is connected yet, so there is nothing for this bot to use.'}
        </p>
      ) : null}

      {tree.connectors.map((connector) => (
        <ConnectorCard
          key={connector.key}
          connector={connector}
          editable={canEdit}
          searching={tree.searching}
          dispatch={dispatch}
        />
      ))}

      {tree.unavailable.length > 0 ? (
        <section aria-labelledby="permissions-unavailable" className={`${cardClass('none')} px-4`}>
          <div className="py-3">
            <h3 id="permissions-unavailable" className={`text-sm font-semibold ${muted}`}>
              No longer available
            </h3>
            <p className={`text-xs ${muted}`}>
              The bot has these, but the account they need is not connected any more. They are kept
              as they are; a save is refused while any of them is on, so turn them off or connect
              the account again.
            </p>
          </div>
          <ul className="divide-y divide-gray-100 border-t border-gray-200 dark:divide-gray-900 dark:border-gray-800">
            {tree.unavailable.map((row) => (
              <li key={row.name} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <code className={`font-mono text-xs break-all ${muted}`}>{row.name}</code>
                {canEdit ? (
                  <div className="w-full shrink-0 sm:w-36">
                    <Select
                      uiSize="sm"
                      aria-label={row.name}
                      value={row.kept ? 'keep' : 'off'}
                      onChange={(event) =>
                        dispatch({
                          type: 'unavailableSet',
                          name: row.name,
                          keep: event.target.value === 'keep',
                        })
                      }
                    >
                      <option value="keep">Keep as it is</option>
                      <option value="off">Off</option>
                    </Select>
                  </div>
                ) : (
                  <Badge tone="neutral">Kept</Badge>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {canEdit && (changeCount(state) > 0 || state.issues.length > 0) ? (
        <div
          role="region"
          aria-label="Changes waiting to be saved"
          className={`sticky bottom-3 z-10 space-y-2 shadow-lg ${cardClass('none')} p-3`}
        >
          {state.issues.length > 0 ? (
            <Notice tone="error">
              <p className="font-medium">Not saved. Your changes are still here.</p>
              <ul className="mt-1 list-disc pl-5">
                {state.issues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            </Notice>
          ) : null}
          {overCap ? <Notice tone="warning">{overCap}</Notice> : null}
          <div className="flex flex-wrap items-center gap-3">
            <span className="min-w-0 flex-1 text-sm font-medium" aria-live="polite">
              {changesLine(state)}
            </span>
            <button
              type="button"
              onClick={() => dispatch({ type: 'discarded' })}
              disabled={state.saving || pending}
              className={buttonClass('secondary')}
            >
              Discard
            </button>
            <Button onClick={() => void save()} disabled={!canSave(state) || pending}>
              {state.saving ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
