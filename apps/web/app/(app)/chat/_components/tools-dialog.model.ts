/**
 * invariant: the boxes checked when nothing is chosen follow the chain
 * the server follows (tool-config.ts's effectiveToolConfig): the chat's
 * own list, else its space's toolset, else the person's default for this
 * kind, else the built-in set (core for a chat, the code default for
 * code). Connectors the space requires (`locked`) are always checked.
 */

import type { ConnectorOption } from '@/lib/chat/tool-surface';
import { CONNECTOR_CATALOG } from '@/lib/connector-catalog';
import { instanceOn, productOfKey, toggledInstances } from '@/lib/connectors/instance-keys';

export function connectorLabel(key: string): string {
  return CONNECTOR_CATALOG.find((entry) => entry.capabilityKey === key)?.label ?? key;
}

/**
 * invariant: the name a row came with (a remote MCP server's, as its
 * admin wrote it) wins over the catalog's.
 */
export function optionLabel(option: Pick<ConnectorOption, 'key' | 'label'>): string {
  return option.label ?? connectorLabel(option.key);
}

export interface ToolsDialogProps {
  /** invariant: null = nothing chosen. */
  selected: string[] | null;
  context: 'chat' | 'space';
  kind: 'chat' | 'code';
  /** invariant: offer the personal-default actions whatever the context. */
  saveDefault?: boolean;
  /** invariant: null outside a space or when the space has no toolset. */
  spaceDefault: string[] | null;
  /** invariant: connectors always on here (a code space's code hosts). */
  locked: readonly string[];
}

export interface ConnectorsAnswer {
  connectors: ConnectorOption[];
  core: string[];
  codeDefault?: string[];
  userDefault: { connectors: string[] } | null;
  userCodeDefault?: { connectors: string[] } | null;
}

export interface ToolsDialogState {
  /** invariant: null until the catalog answers; empty when it failed or is empty. */
  options: ConnectorOption[] | null;
  core: string[];
  codeDefault: string[];
  userDefault: string[] | null;
  userCodeDefault: string[] | null;
  savingDefault: boolean;
  savedWord: string | null;
  filter: string;
}

export type ToolsDialogAction =
  | { type: 'connectorsLoaded'; answer: ConnectorsAnswer }
  | { type: 'connectorsFailed' }
  /**
   * invariant: the person's default toolsets were changed somewhere else,
   * by the chat's model on their word or in another tab
   * (lib/preferences-events.ts): what was loaded is out of date.
   */
  | { type: 'defaultsChangedElsewhere' }
  | { type: 'filterChanged'; filter: string }
  /** why: the search and the "Saved" word were for that opening. */
  | { type: 'closed' }
  | { type: 'saveDefaultStarted' }
  /** invariant: `connectors` is what the PUT says the default now is (null on failure). */
  | { type: 'saveDefaultAnswered'; kind: 'chat' | 'code'; ok: boolean; connectors: string[] | null }
  | { type: 'clearDefaultStarted' }
  | { type: 'clearDefaultAnswered'; kind: 'chat' | 'code' };

export function initialToolsDialogState(): ToolsDialogState {
  return {
    options: null,
    core: [],
    codeDefault: [],
    userDefault: null,
    userCodeDefault: null,
    savingDefault: false,
    savedWord: null,
    filter: '',
  };
}

function withPersonal(
  state: ToolsDialogState,
  kind: 'chat' | 'code',
  connectors: string[] | null
): ToolsDialogState {
  return kind === 'code'
    ? { ...state, userCodeDefault: connectors }
    : { ...state, userDefault: connectors };
}

export function toolsDialogReducer(
  state: ToolsDialogState,
  action: ToolsDialogAction
): ToolsDialogState {
  switch (action.type) {
    case 'connectorsLoaded':
      return {
        ...state,
        options: action.answer.connectors,
        core: action.answer.core,
        codeDefault: action.answer.codeDefault ?? [],
        userDefault: action.answer.userDefault?.connectors ?? null,
        userCodeDefault: action.answer.userCodeDefault?.connectors ?? null,
      };
    case 'connectorsFailed':
      return { ...state, options: [] };
    // why: forgotten, so it is fetched again: now if the dialog is open, else
    // when it next opens (needsConnectors).
    case 'defaultsChangedElsewhere':
      return { ...state, options: null };
    case 'filterChanged':
      return { ...state, filter: action.filter };
    case 'closed':
      return { ...state, filter: '', savedWord: null };
    case 'saveDefaultStarted':
    case 'clearDefaultStarted':
      return { ...state, savingDefault: true, savedWord: null };
    case 'saveDefaultAnswered':
      if (!action.ok) return { ...state, savingDefault: false };
      return {
        ...withPersonal(state, action.kind, action.connectors),
        savingDefault: false,
        savedWord: 'Saved as your default.',
      };
    case 'clearDefaultAnswered':
      // why: cleared on screen whatever the answer, as the dialog always has.
      return {
        ...withPersonal(state, action.kind, null),
        savingDefault: false,
        savedWord: 'Your default is cleared.',
      };
  }
}

export function needsConnectors(state: ToolsDialogState, open: boolean): boolean {
  return open && state.options === null;
}

export function personalDefault(state: ToolsDialogState, props: ToolsDialogProps): string[] | null {
  return props.kind === 'code' ? state.userCodeDefault : state.userDefault;
}

export function fallbackTools(state: ToolsDialogState, props: ToolsDialogProps): string[] {
  return (
    props.spaceDefault ??
    personalDefault(state, props) ??
    (props.kind === 'code' ? state.codeDefault : state.core)
  );
}

export function effectiveTools(state: ToolsDialogState, props: ToolsDialogProps): Set<string> {
  return new Set([...(props.selected ?? fallbackTools(state, props)), ...props.locked]);
}

export function toggledTools(
  state: ToolsDialogState,
  props: ToolsDialogProps,
  key: string,
  checked: boolean
): string[] {
  const next = effectiveTools(state, props);
  if (checked) next.add(key);
  else {
    // invariant: a connector turned off takes its choice of servers with it.
    for (const entry of next) if (productOfKey(entry) === key) next.delete(entry);
  }
  return [...next].sort();
}

/**
 * invariant: every server or org of a connector is on until some are
 * named, and then only those named.
 */
export function instanceChecked(
  effective: ReadonlySet<string>,
  option: Pick<ConnectorOption, 'instances'>,
  key: string
): boolean {
  return instanceOn([...effective], instanceKeysOf(option), key);
}

function instanceKeysOf(option: Pick<ConnectorOption, 'instances'>): string[] {
  return (option.instances ?? []).map((instance) => instance.key);
}

/**
 * invariant: with every one ticked again none is named, so a server
 * connected later is on too. The last one stays ticked, since turning
 * them all off is the connector's own box.
 */
export function toggledInstance(
  state: ToolsDialogState,
  props: ToolsDialogProps,
  option: Pick<ConnectorOption, 'key' | 'instances'>,
  key: string,
  checked: boolean
): string[] {
  return toggledInstances([...effectiveTools(state, props)], instanceKeysOf(option), key, checked);
}

export function saveDefaultConnectors(state: ToolsDialogState, props: ToolsDialogProps): string[] {
  return [...effectiveTools(state, props)].sort();
}

export function isLocked(props: ToolsDialogProps, key: string): boolean {
  return props.locked.includes(key);
}

/**
 * why: a required connector the person has not linked has nothing in the
 * catalog, so it is listed apart, with where to link it.
 */
export function missingLocked(state: ToolsDialogState, props: ToolsDialogProps): string[] {
  const options = state.options;
  if (options === null) return [];
  return props.locked.filter((key) => !options.some((option) => option.key === key));
}

/** invariant: null while loading. */
export function shownOptions(state: ToolsDialogState): ConnectorOption[] | null {
  if (!state.options) return null;
  const needle = state.filter.trim().toLowerCase();
  if (!needle) return state.options;
  return state.options.filter(
    (option) =>
      optionLabel(option).toLowerCase().includes(needle) ||
      option.key.toLowerCase().includes(needle)
  );
}

export type ToolsListView =
  | { kind: 'loading' }
  | { kind: 'nothing-connected' }
  | { kind: 'no-match'; filter: string }
  | { kind: 'rows'; rows: ConnectorOption[] };

export function listView(state: ToolsDialogState): ToolsListView {
  if (state.options === null) return { kind: 'loading' };
  if (state.options.length === 0) return { kind: 'nothing-connected' };
  const shown = shownOptions(state) ?? [];
  if (shown.length === 0) return { kind: 'no-match', filter: state.filter.trim() };
  return { kind: 'rows', rows: shown };
}

export function hasConnectors(state: ToolsDialogState): boolean {
  return state.options !== null && state.options.length > 0;
}

/** invariant: null when nothing is chosen. */
export function triggerCount(props: ToolsDialogProps): number | null {
  // invariant: counts connectors, not the servers one of them is kept to.
  return props.selected ? props.selected.filter((key) => productOfKey(key) === key).length : null;
}

export function explanation(props: ToolsDialogProps): string {
  if (props.context === 'space') {
    return props.kind === 'code'
      ? 'Connectors chats in this space start with, unless a chat picks its own — from your default for code spaces, or the code default.'
      : 'Connectors chats in this space start with, unless a chat picks its own.';
  }
  if (props.kind === 'code') {
    return 'Connectors the assistant may use in this chat. A code space’s chat starts from the space’s toolset, else your default for code spaces, else the code default.';
  }
  return props.spaceDefault
    ? 'Connectors the assistant may use in this chat. Starts from this space’s toolset, unless you pick your own.'
    : 'Connectors the assistant may use in this chat.';
}

export interface ToolsFooter {
  reset: boolean;
  /** invariant: null when the personal default is not offered here. */
  save: { label: string; disabled: boolean } | null;
  /** invariant: null when no default is saved. */
  clear: { disabled: boolean } | null;

  spaceNote: boolean;
}

export function footer(state: ToolsDialogState, props: ToolsDialogProps): ToolsFooter {
  const offersDefault = props.saveDefault ?? props.context === 'chat';
  const any = hasConnectors(state);
  const offer = offersDefault && any;
  return {
    reset: props.selected !== null,
    save: offer
      ? {
          label: state.savingDefault
            ? 'Saving…'
            : props.kind === 'code'
              ? 'Save as my default for code spaces'
              : 'Save as my default',
          disabled: state.savingDefault,
        }
      : null,
    clear: offer && personalDefault(state, props) ? { disabled: state.savingDefault } : null,
    spaceNote: props.context === 'space' && !offersDefault && any,
  };
}
