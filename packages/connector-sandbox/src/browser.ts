/**
 * why: the worker (apps/worker-sandbox/src/browser.ts, the Playwright side)
 * produces this vocabulary and the web app's sandbox_browser_* tools
 * consume it, so a ref is validated and a snapshot rendered the same way
 * on both ends.
 *
 * invariant: a snapshot is not raw HTML. It is a flat, ordered list of the
 * things a person would see and could act on, with every interactive
 * element carrying a short ref (`e12`) the worker has stamped onto the live
 * DOM. The model acts by ref, never by CSS selector or by generating
 * script, which keeps every browser verb a bounded, named thing the worker
 * does itself.
 */

/** invariant: a session is one caller's context; the worker closes it after this long idle. */
export const BROWSER_SESSION_IDLE_MS = 10 * 60_000;

/** invariant: beyond this many contexts the least recently used is evicted. */
export const BROWSER_MAX_SESSIONS = 8;

/** invariant: covers a goto and the load a click triggers. */
export const BROWSER_NAVIGATION_TIMEOUT_MS = 30_000;

/** invariant: covers one click, fill, select or key press. */
export const BROWSER_ACTION_TIMEOUT_MS = 10_000;

/** invariant: the wait for a quiet network after a navigation or click, before the snapshot. */
export const BROWSER_SETTLE_TIMEOUT_MS = 3_000;

export const BROWSER_SNAPSHOT_DEFAULT_CHARS = 20_000;

export const BROWSER_SNAPSHOT_MAX_CHARS = 80_000;

/** why: where the in-page walk stops, a bound on both DOM work and snapshot size. */
export const BROWSER_SNAPSHOT_MAX_NODES = 2_000;

/** invariant: per field, per call. */
export const BROWSER_TYPE_MAX_CHARS = 10_000;

export const BROWSER_VIEWPORT = { width: 1280, height: 900 } as const;

export const BROWSER_RUN_MAX_STEPS = 20;

/** invariant: the longest single explicit wait, and the longest a wait-for-text will hold. */
export const BROWSER_WAIT_MAX_MS = 10_000;

/** why: caps a run's explicit waits in total; a run must fit inside one tool call's timeout. */
export const BROWSER_RUN_WAIT_BUDGET_MS = 20_000;

export const BROWSER_WAIT_TEXT_MAX_CHARS = 200;

/** invariant: CSS pixels per scroll step. The default is most of a viewport. */
export const BROWSER_SCROLL_MAX_PX = 10_000;
export const BROWSER_SCROLL_DEFAULT_PX = 720;

export const BROWSER_SELECT_MAX_VALUES = 50;

/** example: `Enter`, `PageDown`, `Control+a`; at most three modifiers. */
export const BROWSER_KEY_PATTERN = /^[A-Za-z0-9]+(\+[A-Za-z0-9]+){0,3}$/;
export const BROWSER_KEY_MAX_LENGTH = 40;

/** invariant: the roles the in-page walk assigns refs to. */
export type BrowserInteractiveRole =
  | 'link'
  | 'button'
  | 'textbox'
  | 'searchbox'
  | 'checkbox'
  | 'radio'
  | 'combobox'
  | 'listbox'
  | 'slider'
  | 'switch'
  | 'tab'
  | 'menuitem'
  | 'option'
  | 'editable'
  | 'file';

/** invariant: content the walk reports without a ref. */
export type BrowserContentRole = 'heading' | 'text' | 'image' | 'landmark';

export interface BrowserSnapshotNode {
  role: BrowserInteractiveRole | BrowserContentRole;
  /** invariant: the accessible name or visible text, already collapsed and trimmed. */
  name: string;
  /** invariant: present on interactive elements only; the handle the model acts with. */
  ref?: string;
  /** invariant: the current value of a text-like control, or the selected option labels. */
  value?: string;
  /** invariant: absolute. */
  href?: string;
  /** invariant: a heading's level, 1 to 6. */
  level?: number;
  checked?: boolean;
  disabled?: boolean;
  /** invariant: a select's option labels, bounded by the walk. */
  options?: string[];
  /** invariant: the DOM tag, for landmarks only (nav, main, form). */
  tag?: string;
}

export interface BrowserPageState {
  url: string;
  title: string;
  /** invariant: rendered by `renderBrowserSnapshot`, already bounded by the caller's maxChars. */
  snapshot: string;
  /** invariant: true when the snapshot was cut at maxChars or the node ceiling. */
  truncated: boolean;
}

import { parseSecretRef, type SecretRef } from './secrets';
import { isRecord } from '@renkei/guards';

const REF_PATTERN = /^e\d{1,5}$/;

/** example: `e1` to `e99999`, what the in-page walk could have minted. */
export function isBrowserRef(value: unknown): value is string {
  return typeof value === 'string' && REF_PATTERN.test(value);
}

/**
 * invariant: a run is an ordered list of these, executed in one round
 * trip. Refs in later steps must come from the snapshot the caller already
 * has, so a run is for working one page (fill, select, scroll, wait,
 * submit) rather than for following links.
 */
export type BrowserStep =
  | { kind: 'navigate'; url: string }
  | { kind: 'click'; ref: string }
  | { kind: 'type'; ref: string; text?: string; secret?: SecretRef; submit?: boolean }
  | { kind: 'select'; ref: string; values: string[] }
  | { kind: 'press'; key: string }
  | { kind: 'scroll'; ref?: string; direction?: 'up' | 'down'; amount?: number }
  | { kind: 'wait'; ms?: number; text?: string }
  | { kind: 'back' };

export type BrowserStepKind = BrowserStep['kind'];

export const BROWSER_STEP_KINDS: readonly BrowserStepKind[] = [
  'navigate',
  'click',
  'type',
  'select',
  'press',
  'scroll',
  'wait',
  'back',
];

/**
 * invariant: a refusal comes before anything ran. `bad_ref` is a malformed
 * ref, `bad_request` anything else.
 */
export type BrowserStepRefusal = { ok: false; type: 'bad_ref' | 'bad_request'; message: string };

function refOf(value: unknown, where: string): { ok: true; ref: string } | BrowserStepRefusal {
  if (!isBrowserRef(value)) {
    return {
      ok: false,
      type: 'bad_ref',
      message: `${where}: a ref looks like e12 — take it from the latest snapshot.`,
    };
  }
  return { ok: true, ref: value };
}

/**
 * invariant: every free-text field is bounded, so a step can never carry
 * more than the corresponding single verb accepts.
 */
export function parseBrowserStep(
  value: unknown,
  where = 'step'
): { ok: true; step: BrowserStep } | BrowserStepRefusal {
  const refuse = (message: string): BrowserStepRefusal => ({
    ok: false,
    type: 'bad_request',
    message: `${where}: ${message}`,
  });
  if (!isRecord(value)) return refuse('a step is an object with a kind.');
  const kind = value.kind;
  switch (kind) {
    case 'navigate': {
      if (typeof value.url !== 'string' || !value.url) return refuse('navigate needs a url.');
      return { ok: true, step: { kind, url: value.url } };
    }
    case 'click': {
      const ref = refOf(value.ref, where);
      if (!ref.ok) return ref;
      return { ok: true, step: { kind, ref: ref.ref } };
    }
    case 'type': {
      const ref = refOf(value.ref, where);
      if (!ref.ok) return ref;
      if (value.submit !== undefined && typeof value.submit !== 'boolean') {
        return refuse('submit must be true or false.');
      }
      const submit = value.submit ? { submit: true } : {};
      // security: exactly one of text (typed as given) or secret (typed by
      // the worker from a stored secret the model never sees).
      if (value.secret !== undefined) {
        if (value.text !== undefined) return refuse('give text OR secret, not both.');
        const secret = parseSecretRef(value.secret);
        if (!secret) {
          return refuse('secret is { name, field } — see sandbox_browser_list_secrets.');
        }
        return { ok: true, step: { kind, ref: ref.ref, secret, ...submit } };
      }
      if (typeof value.text !== 'string' || value.text.length > BROWSER_TYPE_MAX_CHARS) {
        return refuse(`text must be a string of at most ${BROWSER_TYPE_MAX_CHARS} characters.`);
      }
      return { ok: true, step: { kind, ref: ref.ref, text: value.text, ...submit } };
    }
    case 'select': {
      const ref = refOf(value.ref, where);
      if (!ref.ok) return ref;
      const values = value.values;
      if (
        !Array.isArray(values) ||
        values.length === 0 ||
        values.length > BROWSER_SELECT_MAX_VALUES ||
        !values.every((option) => typeof option === 'string' && option.length <= 200)
      ) {
        return refuse(`values must be 1-${BROWSER_SELECT_MAX_VALUES} option labels or values.`);
      }
      // why: the every() above proved each entry is a string.
      // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
      return { ok: true, step: { kind, ref: ref.ref, values: values as string[] } };
    }
    case 'press': {
      const key = value.key;
      if (
        typeof key !== 'string' ||
        key.length > BROWSER_KEY_MAX_LENGTH ||
        !BROWSER_KEY_PATTERN.test(key)
      ) {
        return refuse('key must be a key name like Enter, Escape, Tab, PageDown or Control+a.');
      }
      return { ok: true, step: { kind, key } };
    }
    case 'scroll': {
      const step: BrowserStep = { kind };
      if (value.ref !== undefined) {
        const ref = refOf(value.ref, where);
        if (!ref.ok) return ref;
        step.ref = ref.ref;
      }
      if (value.direction !== undefined) {
        if (value.direction !== 'up' && value.direction !== 'down') {
          return refuse('direction is "up" or "down".');
        }
        step.direction = value.direction;
      }
      if (value.amount !== undefined) {
        if (
          typeof value.amount !== 'number' ||
          !Number.isFinite(value.amount) ||
          value.amount <= 0 ||
          value.amount > BROWSER_SCROLL_MAX_PX
        ) {
          return refuse(`amount is a number of pixels between 1 and ${BROWSER_SCROLL_MAX_PX}.`);
        }
        step.amount = Math.floor(value.amount);
      }
      return { ok: true, step };
    }
    case 'wait': {
      const step: BrowserStep = { kind };
      if (value.ms !== undefined) {
        if (
          typeof value.ms !== 'number' ||
          !Number.isFinite(value.ms) ||
          value.ms <= 0 ||
          value.ms > BROWSER_WAIT_MAX_MS
        ) {
          return refuse(`ms is a number of milliseconds between 1 and ${BROWSER_WAIT_MAX_MS}.`);
        }
        step.ms = Math.floor(value.ms);
      }
      if (value.text !== undefined) {
        if (
          typeof value.text !== 'string' ||
          !value.text.trim() ||
          value.text.length > BROWSER_WAIT_TEXT_MAX_CHARS
        ) {
          return refuse(`text is 1-${BROWSER_WAIT_TEXT_MAX_CHARS} characters to wait for.`);
        }
        step.text = value.text;
      }
      if (step.ms === undefined && step.text === undefined) {
        return refuse('wait needs ms, text, or both.');
      }
      return { ok: true, step };
    }
    case 'back':
      return { ok: true, step: { kind } };
    default:
      return refuse(`unknown kind — one of ${BROWSER_STEP_KINDS.join(', ')}.`);
  }
}

/**
 * why: the explicit waits may add up to no more than the run's wait
 * budget, since a run has to finish inside one tool call.
 */
export function parseBrowserSteps(
  value: unknown
): { ok: true; steps: BrowserStep[] } | BrowserStepRefusal {
  if (!Array.isArray(value) || value.length === 0) {
    return { ok: false, type: 'bad_request', message: 'steps must be a non-empty list.' };
  }
  if (value.length > BROWSER_RUN_MAX_STEPS) {
    return {
      ok: false,
      type: 'bad_request',
      message: `at most ${BROWSER_RUN_MAX_STEPS} steps per run — split the rest into another call.`,
    };
  }
  const steps: BrowserStep[] = [];
  let waiting = 0;
  for (let index = 0; index < value.length; index += 1) {
    const parsed = parseBrowserStep(value[index], `step ${index + 1}`);
    if (!parsed.ok) return parsed;
    if (parsed.step.kind === 'wait' && parsed.step.ms) waiting += parsed.step.ms;
    steps.push(parsed.step);
  }
  if (waiting > BROWSER_RUN_WAIT_BUDGET_MS) {
    return {
      ok: false,
      type: 'bad_request',
      message: `explicit waits add up to more than ${BROWSER_RUN_WAIT_BUDGET_MS}ms for one run.`,
    };
  }
  return { ok: true, steps };
}

export interface BrowserRunResult {
  /** invariant: the steps that finished, in order; equals steps.length on success. */
  completed: number;
  /** invariant: the page after the last step that ran; null only when it could not be read at all. */
  page: BrowserPageState | null;
  failed: { index: number; kind: BrowserStepKind; type: string; message: string } | null;
}

export function snapshotCharsOf(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return BROWSER_SNAPSHOT_DEFAULT_CHARS;
  }
  return Math.min(Math.floor(value), BROWSER_SNAPSHOT_MAX_CHARS);
}

function quoted(text: string): string {
  return JSON.stringify(text);
}

export function renderSnapshotNode(node: BrowserSnapshotNode): string {
  switch (node.role) {
    case 'heading':
      return `${'#'.repeat(Math.min(Math.max(node.level ?? 1, 1), 6))} ${node.name}`;
    case 'text':
      return node.name;
    case 'image':
      return `[image ${quoted(node.name)}]`;
    case 'landmark':
      return `<${node.tag ?? 'section'}${node.name ? ` ${quoted(node.name)}` : ''}>`;
    default: {
      const parts: string[] = [`[${node.ref ?? '?'}] ${node.role}`];
      if (node.name) parts.push(quoted(node.name));
      if (node.value !== undefined && node.value !== '') parts.push(`= ${quoted(node.value)}`);
      if (node.href) parts.push(`→ ${node.href}`);
      if (node.checked !== undefined) parts.push(node.checked ? '(checked)' : '(unchecked)');
      if (node.disabled) parts.push('(disabled)');
      if (node.options && node.options.length > 0) {
        parts.push(`options: ${node.options.map(quoted).join(', ')}`);
      }
      return parts.join(' ');
    }
  }
}

/**
 * invariant: the header (title and URL) always survives, and the body is
 * cut at a line boundary.
 *
 * why: a trailing note says the body was cut, so the model knows to ask
 * for more or scroll rather than assume the page ended.
 */
export function renderBrowserSnapshot(
  page: { url: string; title: string },
  nodes: readonly BrowserSnapshotNode[],
  maxChars: number,
  walkTruncated = false
): { snapshot: string; truncated: boolean } {
  const header = `Page: ${page.title || '(untitled)'}\nURL: ${page.url}\n---\n`;
  const budget = Math.max(0, maxChars - header.length);
  const lines: string[] = [];
  let used = 0;
  let truncated = walkTruncated;
  for (const node of nodes) {
    const line = renderSnapshotNode(node);
    if (used + line.length + 1 > budget) {
      truncated = true;
      break;
    }
    lines.push(line);
    used += line.length + 1;
  }
  const body = lines.join('\n');
  const note = truncated
    ? `\n[snapshot truncated at ${lines.length} of ${nodes.length}${walkTruncated ? '+' : ''} items — ask for more with a larger maxChars]`
    : '';
  return { snapshot: `${header}${body}${note}`, truncated };
}
