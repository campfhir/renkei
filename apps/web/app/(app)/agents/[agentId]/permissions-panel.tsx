'use client';

/**
 * The "What it may do" tab of a bot: what it has access to, and no more.
 * A bot starts with access to nothing; "Give it access" opens the
 * connectors its owner has and it lacks, the ones its job calls for
 * first, and "Remove" in a connector's dialog takes one away again. So the tab reads
 * as a short list ("Has access to: Jira, Outlook") however many
 * connectors the organization has.
 *
 * A connector is added at the most it offers: the bot is given it to
 * work with it. Each is a card, two across where the tab's column has
 * the room and one on a phone, that only names the connector, so the
 * cards are all one height. Pressing the card opens the connector in a
 * dialog. Its top line is the one permission for all of it — Read only,
 * Ask to modify, Automatically modify — with Remove beside it, and
 * under that each kind
 * ("Look things up", "Emails", "Meetings") has its own choice, with
 * "Show the tools" for a single tool. Above the grid, "Suggested for
 * this bot" offers the connectors its job calls for and it does not
 * have, one press each.
 *
 * Renkei's own tools are not connectors and are not listed as such
 * (lib/agents/platform-tools.ts). Every bot can leave its owner a card,
 * read what Renkei remembers about them and work with files, with
 * nothing to switch. The one capability an owner decides is under the
 * grid: "Can also · Browse the web", a switch.
 *
 * Nothing is saved per press: adding one connector moves many tools, so
 * the edits wait in a bar at the foot of the page ("6 changes · Save ·
 * Discard"). A connector removed leaves the grid at once and comes back
 * with Discard.
 *
 * Which connectors the bot has, which are offered and in what order,
 * what adding one turns on, what each card reads, the count of changes,
 * the cap and the request are permissions.model.ts's, tested beside it.
 * This file draws the grid, makes the one call and dispatches its answer.
 */

import Link from 'next/link';
import { useMemo, useReducer } from 'react';
import {
  Badge,
  Button,
  Input,
  Notice,
  Switch,
  buttonClass,
  cardClass,
  chipClass,
  insetClass,
} from '@renkei/ui';
import ConnectorIcon from '@/components/connector-icon';
import Modal from '@/components/modal';
import { Icon, ICONS } from '@/components/icons';
import type { StoredAgent } from '@/lib/agents/store';
import { sendJsonFull } from '@/lib/fetch-json';
import { withBack } from '@/lib/connectors/connect-return';
import { useRefresh } from '@/lib/use-refresh';
import { connectForBotHref } from './setup.model';
import {
  LEVEL_LABEL,
  OTHER_CONNECTOR,
  addableConnectors,
  botConnectors,
  browserCapability,
  canSave,
  changeCount,
  changesLine,
  exactConnector,
  initPermissions,
  onChoices,
  overCapMessage,
  permissionTree,
  permissionsReducer,
  policyNote,
  refusalLines,
  saveBody,
  type ActApprovalPolicy,
  type AddableConnector,
  type BotJob,
  type CatalogTool,
  type ConnectSuggestion,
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

/** The pill of a choice that is the one in force. */
const PRESSED =
  'border-blue-600 bg-blue-600 font-medium text-white hover:bg-blue-600 dark:border-blue-500 dark:bg-blue-600 dark:text-white dark:hover:bg-blue-600';

/** Off / Ask first / Allowed for a kind or a tool, as pills; "Mixed" shows but cannot be chosen. */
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
    <div role="group" aria-label={label} className="flex shrink-0 flex-wrap items-center gap-1.5">
      {level === 'mixed' ? <LevelBadge level="mixed" /> : null}
      {options.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === level}
          onClick={() => onChange(option)}
          className={`${chipClass()} ${option === level ? PRESSED : ''}`}
        >
          {LEVEL_LABEL[option]}
        </button>
      ))}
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

/** How far the bot goes with a connector, as a badge, where it cannot be changed. */
function PresetBadge({ connector }: { connector: ConnectorNode }) {
  const shown = connector.presets.find((entry) => entry.preset === connector.preset);
  return <Badge tone={presetTone(connector.preset)}>{shown?.label ?? 'Custom'}</Badge>;
}

/**
 * The one permission for all of a connector, as pills: Read only, Ask to
 * modify, Automatically modify, as many as the connector offers. Tools
 * set one by one that match none show as Custom, with nothing pressed.
 */
function PresetWays({
  connector,
  dispatch,
}: {
  connector: ConnectorNode;
  dispatch: (action: PermissionsAction) => void;
}) {
  const ways = onChoices(connector);
  return (
    <>
      {ways.length > 0 ? (
        <div
          role="group"
          aria-label={`What it may do with ${connector.label}`}
          className="flex flex-wrap gap-1.5"
        >
          {ways.map((entry) => (
            <button
              key={entry.preset}
              type="button"
              aria-pressed={entry.preset === connector.preset}
              onClick={() =>
                dispatch({ type: 'presetChosen', connector: connector.key, preset: entry.preset })
              }
              className={`${chipClass()} ${entry.preset === connector.preset ? PRESSED : ''}`}
            >
              {entry.label}
            </button>
          ))}
        </div>
      ) : null}
      {connector.preset === 'custom' ? <Badge tone="blue">Custom</Badge> : null}
    </>
  );
}

/**
 * One of the bot's connectors in the grid: its mark and its name, on one
 * line, so every card is the same height. A name too long for the card
 * is cut short; hovering shows all of it, and so does the dialog, which
 * the whole card opens (the name is the button, stretched over the
 * card). How far the bot goes with the connector, and the press that
 * takes it away, are in that dialog. While a search has found tools of
 * its own they are listed inside the card, which then says where the
 * connector stands and takes the whole row to have the room.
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
      className={`${cardClass('none')} relative min-w-0 px-4 ${
        connector.inline
          ? '@xl:col-span-2'
          : 'focus-within:border-blue-400 hover:border-blue-400 dark:focus-within:border-blue-500 dark:hover:border-blue-500'
      }`}
    >
      <div className="flex items-center gap-3 py-3">
        <ConnectorMark connector={connector} />
        <h3 className="min-w-0 flex-1 truncate font-semibold" title={connector.label}>
          {connector.inline ? (
            connector.label
          ) : (
            <button
              type="button"
              aria-haspopup="dialog"
              aria-label={`${connector.label}: ${editable ? 'change' : 'see'} what it may do`}
              onClick={() => dispatch({ type: 'exactOpened', connector: connector.key })}
              className="max-w-full truncate text-left align-bottom after:absolute after:inset-0 after:rounded-[inherit] focus-visible:outline-none"
            >
              {connector.label}
            </button>
          )}
        </h3>
        {connector.inline ? (
          <PresetBadge connector={connector} />
        ) : (
          <Icon path={ICONS.chevron} className="h-4 w-4 shrink-0 text-gray-400" />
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
 * A connector opened from its card. The top line is the one permission
 * for all of it; under that each kind has its own choice, and a kind's
 * tools are under it, for being exact. All of the connector, whatever
 * the search box says.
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
    <Modal title={connector.label} size="lg" onClose={close}>
      <div className="space-y-2 pb-4">
        <h4 className="text-sm font-semibold">With {connector.label}, this bot may</h4>
        {editable ? (
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <PresetWays connector={connector} dispatch={dispatch} />
            </div>
            <Button
              variant="danger"
              size="sm"
              aria-label={`Remove ${connector.label}`}
              onClick={() => dispatch({ type: 'connectorRemoved', connector: connector.key })}
            >
              Remove
            </Button>
          </div>
        ) : (
          <PresetBadge connector={connector} />
        )}
        {editable ? (
          <p className={`text-xs ${muted}`}>
            That is for all of it. Below, one kind of thing or a single tool can be set apart.
          </p>
        ) : null}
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

/**
 * A connector the bot does not have, with the press that adds it: a
 * suggestion above the grid, or a row of "Give it access". Under its
 * name is why the bot's job calls for it, or else what adding it turns on.
 */
function AddRow({
  connector,
  dispatch,
}: {
  connector: AddableConnector;
  dispatch: (action: PermissionsAction) => void;
}) {
  return (
    <li className={`flex min-w-0 items-center gap-3 px-3 py-2 ${insetClass()}`}>
      <ConnectorMark connector={connector} />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium break-words">{connector.label}</div>
        <div className={`text-xs ${muted}`}>{connector.reason ?? connector.presetLabel}</div>
      </div>
      <Button
        variant="secondary"
        size="sm"
        aria-label={`Add ${connector.label}: ${connector.presetLabel}`}
        onClick={() =>
          dispatch({ type: 'presetChosen', connector: connector.key, preset: connector.preset })
        }
      >
        Add
      </Button>
    </li>
  );
}

/**
 * Something the bot's job mentions that its owner has not connected: it
 * cannot be added yet, so the press goes to where it is connected, and
 * comes back to this tab after.
 */
function ConnectRow({ agentId, offer }: { agentId: string; offer: ConnectSuggestion }) {
  return (
    <li className={`flex min-w-0 items-center gap-3 px-3 py-2 ${insetClass()}`}>
      <ConnectorMark connector={offer} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 text-sm font-medium break-words">
          {offer.label}
          <Badge tone="neutral">Not connected yet</Badge>
        </div>
        <div className={`text-xs ${muted}`}>{offer.reason}</div>
      </div>
      <Link
        href={connectForBotHref(agentId, offer.label)}
        aria-label={`Connect ${offer.label}`}
        className={buttonClass('secondary', 'sm')}
      >
        Connect
      </Link>
    </li>
  );
}

/**
 * "Give it access": what the bot's owner has connected and the bot does
 * not have, the ones its job calls for first. It stays open so several
 * can be added; one that is added leaves the list.
 */
function AddDialog({
  search,
  connectors,
  dispatch,
}: {
  search: string;
  connectors: AddableConnector[];
  dispatch: (action: PermissionsAction) => void;
}) {
  const close = () => dispatch({ type: 'addClosed' });
  return (
    <Modal title="Give it access" size="lg" onClose={close}>
      <div className="@container space-y-3">
        <Input
          type="search"
          aria-label="Find a connector by name"
          placeholder="Find a connector by name"
          value={search}
          onChange={(event) => dispatch({ type: 'addSearchChanged', value: event.target.value })}
        />
        {connectors.length > 0 ? (
          <ul className="grid grid-cols-1 gap-2 @xl:grid-cols-2">
            {connectors.map((connector) => (
              <AddRow key={connector.key} connector={connector} dispatch={dispatch} />
            ))}
          </ul>
        ) : (
          <p className={`text-sm ${muted}`}>
            {search.trim()
              ? 'No connector you could add has that in its name.'
              : 'This bot already has access to everything there is to give it.'}
          </p>
        )}
        <div className="flex justify-end border-t border-gray-200 pt-3 dark:border-gray-800">
          <Button variant="secondary" onClick={close}>
            Done
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function presetTone(preset: Preset): 'neutral' | 'green' | 'amber' | 'blue' {
  if (preset === 'off' || preset === 'read') return 'neutral';
  if (preset === 'auto') return 'green';
  return preset === 'ask' ? 'amber' : 'blue';
}

export default function PermissionsPanel({
  agent,
  catalog,
  job,
  toConnect,
  lockedTools,
  actApprovalPolicy,
  canEdit,
}: {
  agent: StoredAgent;
  /** What the bot's owner could give it (`offeredToBot`). */
  catalog: CatalogTool[];
  /** What the bot is for: what the suggestions above the grid are read from. */
  job: BotJob;
  /** What its job mentions that its owner has not connected (`suggestedToConnect`). */
  toConnect: ConnectSuggestion[];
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
  const connectors = useMemo(() => botConnectors(tree), [tree]);
  const exact = useMemo(() => exactConnector(state), [state]);
  const addable = useMemo(() => addableConnectors({ ...state, addSearch: '' }), [state]);
  const offered = useMemo(() => addableConnectors(state), [state]);
  // An offer to change the bot is for who may, and not in the middle of a search.
  const suggestions = useMemo(
    () => (canEdit && !tree.searching ? addable.filter((entry) => entry.reason !== null) : []),
    [canEdit, tree.searching, addable]
  );
  const browser = useMemo(() => browserCapability(state), [state]);
  const overCap = overCapMessage(state);
  const note = policyNote(actApprovalPolicy);
  const nothingToShow = connectors.length === 0 && tree.unavailable.length === 0;

  function nothingLine(): string {
    if (tree.searching) return 'None of its connectors or tools has that in its name.';
    if (!canEdit)
      return 'This bot has access to nothing, so it cannot look anything up or change anything.';
    return addable.length > 0
      ? 'This bot can’t reach anything yet. Give it access to let it look things up or do things for you.'
      : 'Nothing of yours is connected yet, so there is nothing to give this bot.';
  }
  // What its job mentions and nobody has connected: offered to who may
  // change the bot, and not in the middle of a search.
  const connectFirst = canEdit && !tree.searching ? toConnect : [];
  const nothingConnected = canEdit && !tree.searching && nothingToShow && addable.length === 0;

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
        <h2 className="text-lg font-semibold">Has access to</h2>
        <p className={`mt-0.5 text-sm ${muted}`}>
          {canEdit
            ? 'What this bot can reach. Press one to choose whether it only reads, asks before it modifies anything, or modifies on its own, or to remove it.'
            : 'What this bot can reach, and whether it only reads, asks before it modifies anything, or modifies on its own.'}
        </p>
      </div>

      {note ? <Notice tone="info">{note}</Notice> : null}

      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 basis-56">
          <Input
            type="search"
            aria-label="Find a tool by name"
            placeholder="Find one of its connectors or tools by name"
            value={state.search}
            onChange={(event) => dispatch({ type: 'searchChanged', value: event.target.value })}
          />
        </div>
        {canEdit ? (
          <Button aria-haspopup="dialog" onClick={() => dispatch({ type: 'addOpened' })}>
            Give it access
          </Button>
        ) : null}
      </div>

      {nothingToShow ? (
        <p className={`${cardClass()} text-sm ${muted}`}>
          {nothingLine()}
          {nothingConnected ? (
            <>
              {' '}
              <Link
                href={withBack('/connectors', `/agents/${agent.id}?tab=may`)}
                className="font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                Connect something
              </Link>
            </>
          ) : null}
        </p>
      ) : null}

      {suggestions.length > 0 || connectFirst.length > 0 ? (
        <section aria-labelledby="permissions-suggested" className={cardClass()}>
          <h3 id="permissions-suggested" className="text-sm font-semibold">
            Suggested for this bot
          </h3>
          <p className={`text-xs ${muted}`}>
            Its job calls for these and it does not have them. Adding one waits for Save like any
            other change; one that is not connected yet is connected first.
          </p>
          <ul className="mt-3 grid grid-cols-1 gap-2 @xl:grid-cols-2">
            {suggestions.map((suggestion) => (
              <AddRow key={suggestion.key} connector={suggestion} dispatch={dispatch} />
            ))}
            {connectFirst.map((offer) => (
              <ConnectRow key={offer.key} agentId={agent.id} offer={offer} />
            ))}
          </ul>
        </section>
      ) : null}

      {connectors.length > 0 ? (
        <div className="grid grid-cols-1 items-start gap-3 @xl:grid-cols-2">
          {connectors.map((connector) => (
            <ConnectorCard
              key={connector.key}
              connector={connector}
              editable={canEdit}
              dispatch={dispatch}
            />
          ))}
        </div>
      ) : null}

      {browser.offered ? (
        <section aria-labelledby="permissions-can-also" className={cardClass()}>
          <h3 id="permissions-can-also" className="text-sm font-semibold">
            Can also
          </h3>
          <div className="mt-2 flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">Browse the web</div>
              <div className={`text-xs ${muted}`}>
                Opens pages in a browser of its own, reads them and fetches files from them.
              </div>
            </div>
            {canEdit ? (
              <Switch
                checked={browser.on}
                label="Browse the web"
                onChange={(on) => dispatch({ type: 'browserSet', on })}
              />
            ) : (
              <Badge tone={browser.on ? 'green' : 'neutral'}>{browser.on ? 'On' : 'Off'}</Badge>
            )}
          </div>
        </section>
      ) : null}

      {exact ? <ExactDialog connector={exact} editable={canEdit} dispatch={dispatch} /> : null}
      {state.adding && canEdit ? (
        <AddDialog search={state.addSearch} connectors={offered} dispatch={dispatch} />
      ) : null}

      {tree.unavailable.length > 0 ? (
        <section aria-labelledby="permissions-unavailable" className={`${cardClass('none')} px-4`}>
          <div className="py-3">
            <h3 id="permissions-unavailable" className={`text-sm font-semibold ${muted}`}>
              No longer available
            </h3>
            <p className={`text-xs ${muted}`}>
              {canEdit
                ? 'These are no longer offered to bots, or no longer available to this bot’s owner, and will be removed when you save.'
                : 'These are no longer offered to bots, or no longer available to this bot’s owner.'}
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
