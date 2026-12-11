'use client';

/**
 * The "What it may do" tab of a bot: everything its owner could let it
 * use, in three levels — what is connected, a kind of thing under that,
 * and a single tool — so most people make four choices in place of
 * thirty and the few who want to be exact still can.
 *
 * There can be dozens of connectors, so they are a grid of cards, two
 * across where the tab's column has the room and one on a phone, the ones
 * the bot uses first. A card has one choice for all of its connector.
 * "Be more exact" opens that connector in a dialog over the grid — its
 * kinds ("Look things up", "Emails", "Meetings"), each with its own
 * choice, and "Show the tools" under a kind — so opening one never pushes
 * the other cards about. Above the grid, "Suggested for this bot" offers
 * the connectors its job calls for and it cannot use yet, one press each.
 *
 * Nothing is saved per press: one choice at the top moves many tools, so
 * the edits wait in a bar at the foot of the page ("6 changes · Save ·
 * Discard"). A suggestion's press is such an edit too.
 *
 * What a choice sets, what each card reads, their order, what is
 * suggested and why, the count of changes, the cap and the request are
 * permissions.model.ts's, tested beside it. This file draws the grid,
 * makes the one call and dispatches its answer.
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
import Modal from '@/components/modal';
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
  exactConnector,
  initPermissions,
  overCapMessage,
  permissionTree,
  permissionsReducer,
  policyNote,
  refusalLines,
  saveBody,
  suggestedConnectors,
  type ActApprovalPolicy,
  type BotJob,
  type CatalogTool,
  type ConnectorNode,
  type GroupLevel,
  type GroupNode,
  type PermissionsAction,
  type Preset,
  type Suggestion,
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
    <div className="border-t border-gray-200 py-3 dark:border-gray-800">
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

function ConnectorMark({ connector }: { connector: { key: string; label: string } }) {
  return (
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
  );
}

/** The one choice for all of a connector; a badge for a person who can only look. */
function PresetControl({
  label,
  connector,
  editable,
  dispatch,
}: {
  /** What the choice is called for a screen reader; the card and the dialog each have one. */
  label: string;
  connector: ConnectorNode;
  editable: boolean;
  dispatch: (action: PermissionsAction) => void;
}) {
  const shown = connector.presets.find((entry) => entry.preset === connector.preset);
  if (!editable) {
    return <Badge tone={presetTone(connector.preset)}>{shown?.label ?? 'Custom'}</Badge>;
  }
  return (
    <Select
      uiSize="sm"
      aria-label={label}
      value={connector.preset}
      onChange={(event) => {
        const chosen = connector.presets.find((entry) => entry.preset === event.target.value);
        if (chosen) {
          dispatch({ type: 'presetChosen', connector: connector.key, preset: chosen.preset });
        }
      }}
    >
      {connector.presets.map((entry) => (
        <option key={entry.preset} value={entry.preset}>
          {entry.label}
        </option>
      ))}
    </Select>
  );
}

/**
 * One connector in the grid: its mark, its name, how much of it is on,
 * the one choice and the way in to being exact. While a search has found
 * tools of its own they are listed inside it, and the card takes the
 * whole row to have the room.
 */
function ConnectorCard({
  connector,
  editable,
  dispatch,
}: {
  connector: ConnectorNode;
  editable: boolean;
  dispatch: (action: PermissionsAction) => void;
}) {
  return (
    <section
      aria-label={connector.label}
      className={`${cardClass('none')} min-w-0 px-4 ${connector.inline ? '@xl:col-span-2' : ''}`}
    >
      <div className="space-y-3 py-3">
        <div className="flex items-start gap-3">
          <ConnectorMark connector={connector} />
          <div className="min-w-0 flex-1">
            <h3 className="font-semibold break-words">{connector.label}</h3>
            <div className={`text-xs ${muted}`}>{connector.countLine}</div>
          </div>
          {/* A search that hides some of its tools leaves the card only saying where it stands. */}
          {connector.inline || !editable ? (
            <PresetControl label="" connector={connector} editable={false} dispatch={dispatch} />
          ) : null}
        </div>
        {connector.inline ? null : (
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            {editable ? (
              <div className="min-w-0 flex-1 basis-44">
                <PresetControl
                  label={`What it may do with ${connector.label}`}
                  connector={connector}
                  editable
                  dispatch={dispatch}
                />
              </div>
            ) : null}
            <button
              type="button"
              aria-haspopup="dialog"
              aria-label={`Be more exact about ${connector.label}`}
              onClick={() => dispatch({ type: 'exactOpened', connector: connector.key })}
              className={`text-xs ${expander}`}
            >
              {editable ? 'Be more exact' : 'See each one'}
            </button>
          </div>
        )}
      </div>
      {connector.inline
        ? connector.groups.map((group) => (
            <GroupRows
              key={group.key}
              connector={connector}
              group={group}
              editable={editable}
              searching
              dispatch={dispatch}
            />
          ))
        : null}
    </section>
  );
}

/**
 * A connector opened to be exact about: the one choice for all of it
 * again, then each kind with its own, and a kind's tools under it. All of
 * the connector, whatever the search box says.
 */
function ExactDialog({
  connector,
  editable,
  dispatch,
}: {
  connector: ConnectorNode;
  editable: boolean;
  dispatch: (action: PermissionsAction) => void;
}) {
  const close = () => dispatch({ type: 'exactClosed' });
  return (
    <Modal title={connector.label} subtitle={connector.countLine} size="lg" onClose={close}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pb-3">
        <div className={`min-w-0 flex-1 basis-48 text-sm ${muted}`}>
          {editable ? 'One choice for all of it, or one for each kind of thing below.' : null}
        </div>
        <div className={editable ? 'w-full shrink-0 sm:w-64' : 'shrink-0'}>
          <PresetControl
            label={`All of ${connector.label}`}
            connector={connector}
            editable={editable}
            dispatch={dispatch}
          />
        </div>
      </div>
      {connector.groups.map((group) => (
        <GroupRows
          key={group.key}
          connector={connector}
          group={group}
          editable={editable}
          searching={false}
          dispatch={dispatch}
        />
      ))}
      <div className="flex justify-end border-t border-gray-200 pt-3 dark:border-gray-800">
        <Button variant="secondary" onClick={close}>
          Done
        </Button>
      </div>
    </Modal>
  );
}

/** One suggested connector: why, and the press that turns it on. */
function SuggestionCard({
  suggestion,
  dispatch,
}: {
  suggestion: Suggestion;
  dispatch: (action: PermissionsAction) => void;
}) {
  return (
    <li className={`flex min-w-0 items-center gap-3 px-3 py-2 ${insetClass()}`}>
      <ConnectorMark connector={suggestion} />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium break-words">{suggestion.label}</div>
        <div className={`text-xs ${muted}`}>{suggestion.reason}</div>
      </div>
      {suggestion.on ? (
        <Badge tone="green">{suggestion.presetLabel}</Badge>
      ) : (
        <Button
          variant="secondary"
          size="sm"
          aria-label={`Turn on ${suggestion.label}: ${suggestion.presetLabel}`}
          onClick={() =>
            dispatch({
              type: 'presetChosen',
              connector: suggestion.key,
              preset: suggestion.preset,
            })
          }
        >
          Turn on
        </Button>
      )}
    </li>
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
  job,
  lockedTools,
  actApprovalPolicy,
  canEdit,
}: {
  agent: StoredAgent;
  /** What the bot's owner could give it (`offeredToBot`). */
  catalog: CatalogTool[];
  /** What the bot is for: what the suggestions above the grid are read from. */
  job: BotJob;
  lockedTools: string[];
  actApprovalPolicy: ActApprovalPolicy;
  canEdit: boolean;
}) {
  const [state, dispatch] = useReducer(
    permissionsReducer,
    { catalog, tools: agent.tools, allowedActions: agent.allowedActions, lockedTools, job },
    initPermissions
  );
  const { refresh, pending } = useRefresh();
  const tree = useMemo(() => permissionTree(state), [state]);
  const exact = useMemo(() => exactConnector(state), [state]);
  // An offer to change the bot is for who may, and not in the middle of a search.
  const suggestions = useMemo(
    () => (canEdit && !tree.searching ? suggestedConnectors(state) : []),
    [canEdit, tree.searching, state]
  );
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
    <div className="@container space-y-3">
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
        placeholder="Find a connector or a tool by name"
        value={state.search}
        onChange={(event) => dispatch({ type: 'searchChanged', value: event.target.value })}
      />

      {nothingToShow ? (
        <p className={`${cardClass()} text-sm ${muted}`}>
          {tree.searching
            ? 'No connector or tool has that in its name.'
            : 'Nothing is connected yet, so there is nothing for this bot to use.'}
        </p>
      ) : null}

      {suggestions.length > 0 ? (
        <section aria-labelledby="permissions-suggested" className={cardClass()}>
          <h3 id="permissions-suggested" className="text-sm font-semibold">
            Suggested for this bot
          </h3>
          <p className={`text-xs ${muted}`}>
            Its job calls for these and it cannot use them yet. Turning one on waits for Save like
            any other change.
          </p>
          <ul className="mt-3 grid grid-cols-1 gap-2 @xl:grid-cols-2">
            {suggestions.map((suggestion) => (
              <SuggestionCard key={suggestion.key} suggestion={suggestion} dispatch={dispatch} />
            ))}
          </ul>
        </section>
      ) : null}

      {tree.connectors.length > 0 ? (
        <div className="grid grid-cols-1 gap-3 @xl:grid-cols-2">
          {tree.connectors.map((connector) => (
            <ConnectorCard
              key={connector.key}
              connector={connector}
              editable={canEdit}
              dispatch={dispatch}
            />
          ))}
        </div>
      ) : null}

      {exact ? <ExactDialog connector={exact} editable={canEdit} dispatch={dispatch} /> : null}

      {tree.unavailable.length > 0 ? (
        <section aria-labelledby="permissions-unavailable" className={`${cardClass('none')} px-4`}>
          <div className="py-3">
            <h3 id="permissions-unavailable" className={`text-sm font-semibold ${muted}`}>
              No longer available
            </h3>
            <p className={`text-xs ${muted}`}>
              {canEdit
                ? 'These are no longer available to this bot’s owner and will be removed when you save.'
                : 'These are no longer available to this bot’s owner.'}
            </p>
          </div>
          <ul className="divide-y divide-gray-100 border-t border-gray-200 dark:divide-gray-900 dark:border-gray-800">
            {tree.unavailable.map((name) => (
              <li key={name} className="py-2">
                <code className={`font-mono text-xs break-all ${muted}`}>{name}</code>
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
