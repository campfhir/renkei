/**
 * Shared look and DOM helpers for the preview cards.
 *
 * One small stylesheet, injected at runtime, keeps the three cards visually
 * one system. Colors are CSS custom properties so a host that provides style
 * variables (hostContext.styles.variables) restyles the card; the fallbacks
 * below cover hosts that provide none, in both themes. Theme selection is
 * `data-theme` stamped by the bridge, falling back to prefers-color-scheme.
 */

import { offerDecision } from './bridge';
import {
  chipLabel,
  chipsReducer,
  initialChips,
  offeredOptions,
  type ChipsAction,
} from './chips.model';

const STYLE = `
:root {
  --card-bg: #ffffff;
  --card-fg: #1a1d21;
  --card-muted: #6b7280;
  --card-border: #e2e5e9;
  --card-field-bg: #f6f7f8;
  --card-accent: #4c61e4;
  --card-accent-fg: #ffffff;
  --card-danger: #b42318;
  --card-warn: #b45309;
  --card-ok: #157347;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme='light']) {
    --card-bg: #1e2124;
    --card-fg: #e7e9ec;
    --card-muted: #9aa1ab;
    --card-border: #383d44;
    --card-field-bg: #26292e;
    --card-accent: #7286ff;
    --card-accent-fg: #101218;
    --card-ok: #4ade80;
    --card-danger: #f87171;
    --card-warn: #fbbf24;
  }
}
:root[data-theme='dark'] {
  --card-bg: #1e2124;
  --card-fg: #e7e9ec;
  --card-muted: #9aa1ab;
  --card-border: #383d44;
  --card-field-bg: #26292e;
  --card-accent: #7286ff;
  --card-accent-fg: #101218;
  --card-ok: #4ade80;
  --card-danger: #f87171;
  --card-warn: #fbbf24;
}
* { box-sizing: border-box; margin: 0; }
html, body { background: var(--card-bg); color: var(--card-fg); }
body {
  font: 14px/1.45 system-ui, -apple-system, 'Segoe UI', sans-serif;
  font-family: var(--card-font, system-ui, -apple-system, 'Segoe UI', sans-serif);
  padding: 16px;
}
.card { display: flex; flex-direction: column; gap: 10px; }
.done-links { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 6px; }
.done-links a {
  color: var(--card-accent); text-decoration: none; font-weight: 500; font-size: 13px;
}
.done-links a:hover { text-decoration: underline; }
.card-title { font-size: 15px; font-weight: 600; }
.card-subtitle { color: var(--card-muted); font-size: 12px; }
.field { display: flex; flex-direction: column; gap: 3px; }
.field-label {
  font-size: 11px; font-weight: 600; letter-spacing: 0.04em;
  text-transform: uppercase; color: var(--card-muted);
}
.field-value, .field input:not([type="checkbox"]), .field textarea, .field select {
  font: inherit; color: inherit; width: 100%;
  background: var(--card-field-bg);
  border: 1px solid var(--card-border); border-radius: var(--card-radius, 6px);
  padding: 6px 9px;
}
.field-value { white-space: pre-wrap; overflow-wrap: anywhere; }
.field-html { white-space: normal; }
.field-html p, .field-html ul, .field-html ol, .field-html blockquote { margin: 0 0 8px; }
.field-html ul, .field-html ol { padding-left: 22px; }
.field-html > div > :last-child { margin-bottom: 0; }
.field-html a { color: var(--card-accent); }
.field textarea { resize: vertical; min-height: 72px; }
.field input:not([type="checkbox"]):focus, .field textarea:focus, .field select:focus {
  outline: 2px solid var(--card-accent); outline-offset: -1px;
}
/* 16px or larger: iOS Safari zooms the page in on focus of any smaller field. */
.field input:not([type="checkbox"]), .field textarea, .field select,
.chips-box input.chips-input { font-size: 16px; }
/* Nothing may size itself past its card: a native date/time control brings its own
   intrinsic width (iOS Safari draws it wider than the column), so cap every field
   and drop the native appearance that sets that width. */
.card, .field { min-width: 0; max-width: 100%; }
.field input:not([type="checkbox"]), .field textarea, .field select {
  min-width: 0; max-width: 100%;
}
.field input[type="date"], .field input[type="time"] {
  -webkit-appearance: none; appearance: none; display: block;
}
/* Two fields on one row (a date and its time); each takes an equal share, and
   neither can grow past its share on a narrow screen. */
.field-row { display: flex; gap: 8px; }
.field-row > .field { flex: 1 1 0; min-width: 0; }
.checkbox-row {
  display: flex; align-items: center; gap: 8px;
  padding: 5px 0; font-size: 13px; cursor: pointer;
}
.checkbox-row input { flex: none; cursor: pointer; }
.chips-box { display: flex; flex-direction: column; gap: 8px; }
.chips-box input.chips-input { width: 100%; }
.chips-row { display: flex; flex-wrap: wrap; gap: 6px; }
.chips-row:empty { display: none; }
.chip {
  display: inline-flex; align-items: center; gap: 4px; max-width: 100%;
  background: var(--card-field-bg); border: 1px solid var(--card-border);
  border-radius: 999px; padding: 1px 4px 1px 10px; font-size: 13px;
}
.chip button {
  all: unset; cursor: pointer; line-height: 1; padding: 2px 5px; border-radius: 999px;
  color: var(--card-muted); font-size: 15px;
}
.chip button:hover, .chip button:focus-visible { color: var(--card-fg); background: var(--card-bg); }
.actions { display: flex; gap: 8px; justify-content: flex-end; align-items: center; }
.status { margin-right: auto; font-size: 13px; }
.status.error { color: var(--card-danger); }
.status.ok { color: var(--card-ok); }
button {
  font: inherit; font-weight: 600; cursor: pointer;
  border-radius: var(--card-radius, 6px); padding: 7px 14px;
  border: 1px solid var(--card-border);
  background: var(--card-bg); color: var(--card-fg);
}
button.primary {
  background: var(--card-accent); color: var(--card-accent-fg);
  border-color: var(--card-accent);
}
button:disabled { opacity: 0.5; cursor: default; }
.done { display: flex; align-items: center; gap: 12px; padding: 6px 0; }
.done-icon {
  width: 30px; height: 30px; border-radius: 50%; flex: none;
  display: flex; align-items: center; justify-content: center;
  font-size: 15px; font-weight: 700; color: var(--card-bg);
}
.done-icon.sent { background: var(--card-ok); }
.done-icon.cancelled { background: var(--card-muted); }
.done-headline { font-weight: 600; overflow-wrap: anywhere; }
.done-detail { color: var(--card-muted); font-size: 12px; overflow-wrap: anywhere; }
.rows { display: flex; flex-direction: column; }
.row {
  display: flex; flex-direction: column; gap: 3px;
  padding: 10px 0; border-top: 1px solid var(--card-border);
}
.row:first-child { border-top: none; }
.row-title { font-weight: 600; overflow-wrap: anywhere; }
.row-meta { color: var(--card-muted); font-size: 12px; }
.row-body {
  font-size: 13px; white-space: pre-wrap; overflow-wrap: anywhere;
  max-height: 9em; overflow-y: auto;
}
.row-head { display: flex; align-items: center; gap: 8px; }
.row-head .row-title { flex: 1; }
.chip {
  font-size: 11px; font-weight: 600; padding: 2px 9px; border-radius: 999px;
  flex: none; white-space: nowrap;
  background: color-mix(in srgb, currentColor 14%, transparent);
}
.chip.todo { color: var(--card-muted); }
.chip.progress { color: var(--card-accent); }
.chip.done { color: var(--card-ok); }
.chip.neutral { color: var(--card-muted); }
.chip.urgent { color: var(--card-danger); }
.chip.warn { color: var(--card-warn); }
.group-header {
  display: flex; align-items: center; gap: 8px;
  padding: 12px 0 4px; margin-top: 4px;
}
.group-count { color: var(--card-muted); font-size: 12px; }
.avatar {
  width: 20px; height: 20px; border-radius: 50%; flex: none;
  position: relative; overflow: hidden;
  background: color-mix(in srgb, var(--card-accent) 18%, transparent);
  color: var(--card-accent);
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 9px; font-weight: 700; letter-spacing: 0.02em;
}
.avatar img {
  position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover;
}
.row-people {
  display: flex; align-items: center; gap: 14px; flex-wrap: wrap;
  font-size: 12px; color: var(--card-muted); margin-top: 2px;
}
.row-person { display: inline-flex; align-items: center; gap: 6px; }
.row-links { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 3px; }
button.link {
  font-size: 12px; font-weight: 600; padding: 3px 10px;
  border-radius: 999px; color: var(--card-accent);
  background: transparent; border: 1px solid var(--card-border);
}
button.link:hover { border-color: var(--card-accent); }
.title-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.person { display: flex; align-items: center; gap: 10px; }
.person-name { font-weight: 600; overflow-wrap: anywhere; }
.person-detail { color: var(--card-muted); font-size: 12px; overflow-wrap: anywhere; }
.avatar.lg { width: 36px; height: 36px; font-size: 13px; flex: none; }
.chip-row {
  display: flex; flex-wrap: wrap; gap: 6px; align-content: flex-start;
  max-height: 8em; overflow-y: auto; padding-right: 2px;
}
.secret-row { display: flex; align-items: center; gap: 8px; }
.secret-row .field-value {
  flex: 1; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  letter-spacing: 0.02em;
}
`;

export function injectStyle(): void {
  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.appendChild(style);
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Label + read-only value block. */
export function readonlyField(label: string, value: string): HTMLElement {
  const field = el('div', 'field');
  field.append(el('div', 'field-label', label), el('div', 'field-value', value));
  return field;
}

/** Label + single-line input; returns both so callers can read the value back. */
export function inputField(
  label: string,
  value: string
): { field: HTMLElement; input: HTMLInputElement } {
  const field = el('div', 'field');
  const input = el('input');
  input.value = value;
  field.append(el('div', 'field-label', label), input);
  return { field, input };
}

/**
 * Label + HTML the server rendered from the caller's Markdown. The markup
 * is ours (markdown.ts escapes raw HTML and drops unsafe link targets), so
 * innerHTML is the point, not a hazard; links open outside the iframe.
 */
export function htmlField(label: string, html: string): HTMLElement {
  const field = el('div', 'field');
  const value = el('div', 'field-value field-html');
  value.innerHTML = html;
  for (const anchor of value.querySelectorAll('a')) {
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
  }
  field.append(el('div', 'field-label', label), value);
  return field;
}

/** Label + textarea; returns both so callers can read the value back. */
export function textField(
  label: string,
  value: string
): { field: HTMLElement; input: HTMLTextAreaElement } {
  const field = el('div', 'field');
  const input = el('textarea');
  input.value = value;
  field.append(el('div', 'field-label', label), input);
  return { field, input };
}

/** Label + number input; returns both so callers can read the value back. */
export function numberField(
  label: string,
  value: string
): { field: HTMLElement; input: HTMLInputElement } {
  const field = el('div', 'field');
  const input = el('input');
  input.type = 'number';
  input.value = value;
  field.append(el('div', 'field-label', label), input);
  return { field, input };
}

/** One option a select/checkbox field offers. */
export interface FieldOption {
  label: string;
  value: string;
}

/**
 * Label + single-choice dropdown — a Jira `option` field (priority, a
 * single-select custom field). `blankLabel` becomes an empty, unselected
 * first entry when `value` matches none of `options` — clearing a field
 * is a legitimate edit, and a dropdown needs somewhere to land for it.
 */
export function selectField(
  label: string,
  value: string,
  options: readonly FieldOption[]
): { field: HTMLElement; input: HTMLSelectElement } {
  const field = el('div', 'field');
  const input = el('select');
  if (!options.some((option) => option.value === value)) {
    input.append(new Option('—', '', true, true));
  }
  for (const option of options) {
    input.append(new Option(option.label, option.value, false, option.value === value));
  }
  field.append(el('div', 'field-label', label), input);
  return { field, input };
}

/**
 * Label + a checkbox per option — a Jira `array` field whose members are
 * themselves option-shaped (a multi-select custom field, components,
 * versions). Returns a getter rather than one input, since the value is
 * every checked box's value, not any single control's.
 */
export function checkboxGroupField(
  label: string,
  values: readonly string[],
  options: readonly FieldOption[]
): { field: HTMLElement; getValues: () => string[] } {
  const field = el('div', 'field');
  field.append(el('div', 'field-label', label));
  const checked = new Set(values);
  const boxes: HTMLInputElement[] = [];
  for (const option of options) {
    const row = el('label', 'checkbox-row');
    const box = el('input');
    box.type = 'checkbox';
    box.value = option.value;
    box.checked = checked.has(option.value);
    boxes.push(box);
    row.append(box, document.createTextNode(option.label));
    field.append(row);
  }
  return { field, getValues: () => boxes.filter((box) => box.checked).map((box) => box.value) };
}

let chipsCount = 0;

/**
 * Label + a combo box, with its picks collected below it as removable chips — for a
 * multi-select with too many options for a checkbox per option (a desk's
 * components can run to dozens). Type to narrow the list, pick (or press
 * Enter on an exact label) to add a chip, press its × to take it off.
 * Options already chosen leave the list. Returns a getter for the chosen
 * values, like checkboxGroupField.
 */
export function chipsField(
  label: string,
  values: readonly string[],
  options: readonly FieldOption[]
): { field: HTMLElement; getValues: () => string[] } {
  const field = el('div', 'field');
  const box = el('div', 'chips-box');
  const input = el('input', 'chips-input');
  const row = el('div', 'chips-row');
  const listId = `chips-list-${chipsCount++}`;
  const list = document.createElement('datalist');
  list.id = listId;
  input.setAttribute('list', listId);
  input.setAttribute('aria-label', label);
  input.placeholder = 'Search to add…';
  input.autocomplete = 'off';
  let state = initialChips(options, values);
  const dispatch = (action: ChipsAction) => {
    const next = chipsReducer(state, action);
    if (next === state) return false;
    state = next;
    refresh();
    return true;
  };

  function refresh() {
    row.textContent = '';
    for (const value of state.chosen) {
      const chip = el('span', 'chip', chipLabel(state, value));
      const remove = el('button', undefined, '×');
      remove.type = 'button';
      remove.setAttribute('aria-label', `Remove ${chipLabel(state, value)}`);
      remove.addEventListener('click', () => {
        dispatch({ type: 'remove', value });
        input.focus();
      });
      chip.append(remove);
      row.append(chip);
    }
    list.textContent = '';
    for (const option of offeredOptions(state)) list.append(new Option(option.label, option.label));
  }
  const take = () => {
    if (dispatch({ type: 'typed', text: input.value })) input.value = '';
  };
  // A pick from the list fires `input` with the full label; typing a
  // prefix does not match, so a half-typed word never adds a chip.
  input.addEventListener('input', take);
  input.addEventListener('change', take);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      take();
    } else if (event.key === 'Backspace' && !input.value) {
      dispatch({ type: 'backspace' });
    }
  });
  box.append(input, list, row);
  refresh();
  field.append(el('div', 'field-label', label), box);
  return { field, getValues: () => [...state.chosen] };
}

/**
 * The card's footer: a status line that doubles as the error surface, and the
 * cancel/confirm pair. `run` wires a button to an async action with every
 * button disabled while it runs — a second click mid-flight would double-send.
 */
export interface CardActions {
  actions: HTMLElement;
  setStatus: (text: string, kind?: 'ok' | 'error') => void;
  finish: (text: string, kind: 'ok' | 'error') => void;
  run: (button: HTMLButtonElement, action: () => Promise<void>) => void;
}

export function cardActions(buttons: HTMLButtonElement[]): CardActions {
  const actions = el('div', 'actions');
  const status = el('span', 'status');
  actions.append(status, ...buttons);
  const setStatus = (text: string, kind?: 'ok' | 'error') => {
    status.textContent = text;
    status.className = `status${kind ? ` ${kind}` : ''}`;
  };
  const setDisabled = (disabled: boolean) => {
    buttons.forEach((button) => {
      button.disabled = disabled;
    });
  };
  /** A press on `button`, and whether its action went through. */
  const presses = new Map<HTMLButtonElement, () => Promise<boolean>>();
  // Every card puts its cancel first and its confirm last: that is what
  // the host presses for the person when they decide several cards at once.
  offerDecision((decision) => {
    const button = decision === 'cancel' ? buttons[0] : buttons[buttons.length - 1];
    const press = button && actions.isConnected && !button.disabled ? presses.get(button) : null;
    return press ? press() : Promise.resolve(false);
  });
  return {
    actions,
    setStatus,
    finish: (text, kind) => {
      setStatus(text, kind);
      setDisabled(true);
    },
    run: (button, action) => {
      const press = () => {
        setDisabled(true);
        setStatus('Working…');
        return action().then(
          () => true,
          (error: unknown) => {
            setStatus(error instanceof Error ? error.message : 'Something went wrong', 'error');
            setDisabled(false);
            return false;
          }
        );
      };
      presses.set(button, press);
      button.addEventListener('click', () => void press());
    },
  };
}

/**
 * The card's terminal state: once the user has sent or cancelled, the form
 * has no further job — it collapses to a compact receipt. `remember`/`recall`
 * keep that receipt across re-renders (a host may re-mount the iframe when
 * the conversation reopens, and re-showing an editable form for an email
 * that already went out invites a double send). localStorage may be
 * unavailable in an opaque-origin sandbox, so persistence is best-effort —
 * without it the card degrades to re-showing the form, never to re-sending.
 */
export interface DoneLink {
  label: string;
  href: string;
}

export interface DoneState {
  icon: 'sent' | 'cancelled';
  headline: string;
  detail?: string;
  /**
   * Where the thing that was just created now lives. Without these the card
   * ends at "Created ENG-789" and finding it means going back to the model
   * and asking for a link it already had.
   */
  links?: DoneLink[];
}

/**
 * Markdown links in a tool's reply text, in order.
 *
 * The confirm tools already answer with `[Open in Jira](url)` because that
 * is what the model needs; the card can use the same text rather than
 * inventing a second channel for it.
 */
export function parseLinks(text: string): DoneLink[] {
  const pattern = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
  const links: DoneLink[] = [];
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const label = (match[1] ?? '').trim();
    const href = (match[2] ?? '').trim();
    if (label && href && !links.some((link) => link.href === href)) links.push({ label, href });
  }
  return links;
}

export function renderDone(root: HTMLElement, state: DoneState): void {
  root.textContent = '';
  const done = el('div', 'done');
  const icon = el('div', `done-icon ${state.icon}`, state.icon === 'sent' ? '✓' : '–');
  const text = el('div');
  text.append(el('div', 'done-headline', state.headline));
  if (state.detail) text.append(el('div', 'done-detail', state.detail));

  const links = state.links ?? [];
  if (links.length > 0) {
    const row = el('div', 'done-links');
    for (const link of links) {
      const anchor = document.createElement('a');
      anchor.textContent = link.label;
      anchor.href = link.href;
      // The card runs in a sandboxed iframe; without an explicit target the
      // navigation would try to replace the card itself.
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      row.append(anchor);
    }
    text.append(row);
  }

  done.append(icon, text);
  root.append(done);
}

export function rememberDone(key: string, state: DoneState): void {
  try {
    localStorage.setItem(key, JSON.stringify(state));
  } catch {
    // opaque-origin sandbox — the receipt lives only as long as the iframe
  }
}

/**
 * A `DoneState`, from wherever one might arrive already parsed — the
 * server's own `resolved` field (chat-view.ts stamps it onto structuredContent
 * from `chat_widget_decisions`) as well as JSON.parse'd localStorage. Kept
 * permissive on purpose: an older or newer shape than this build expects
 * degrades to "nothing remembered" rather than a rendering error.
 */
export function doneStateOf(value: unknown): DoneState | null {
  if (typeof value !== 'object' || value === null) return null;
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
  const state = value as Record<string, unknown>;
  if (state.icon !== 'sent' && state.icon !== 'cancelled') return null;
  if (typeof state.headline !== 'string') return null;
  const links = Array.isArray(state.links)
    ? state.links.flatMap((entry: unknown) => {
        if (typeof entry !== 'object' || entry === null) return [];
        const link: { label?: unknown; href?: unknown } = entry;
        return typeof link.label === 'string' && typeof link.href === 'string'
          ? [{ label: link.label, href: link.href }]
          : [];
      })
    : [];
  return {
    icon: state.icon,
    headline: state.headline,
    ...(typeof state.detail === 'string' ? { detail: state.detail } : {}),
    ...(links.length > 0 ? { links } : {}),
  };
}

export function recallDone(key: string): DoneState | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return doneStateOf(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** First letter of up to the first two words, uppercased — for an avatar with no image. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  return words
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? '')
    .join('');
}

/** A plain initials avatar — the `results-list` card overlays a photo on the same markup. */
export function avatar(name: string, size?: 'lg'): HTMLElement {
  return el('div', `avatar${size ? ` ${size}` : ''}`, initials(name));
}

export function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String).filter(Boolean) : [];
}

export function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** "a@x.com, b@y.com" back into a list; the inverse of how lists render. */
export function splitAddresses(value: string): string[] {
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}
