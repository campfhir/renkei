/**
 * A connector's setup by tool, with no network or React: the
 * organization's admin picks TOOLS, and the scopes to add at the provider
 * follow from them. Shared by every registration form that sets a scope
 * ceiling (tool-setup.tsx draws it; use-tool-setup.ts makes the calls).
 *
 * A form already keeps which capability boxes are ticked (a scope
 * catalog's options — the same bundles a person is offered when they
 * connect) and saves the ceiling from them. This works out which bundles
 * each tool stands on, so ticking a tool ticks its bundles and the ceiling
 * always matches a box on the person's side; and which tools are switched
 * off, which is saved beside the form (a tool off registers for nobody).
 *
 * Tested in tool-setup.model.test.ts.
 */

import type { ScopeGroup, ScopeOption } from '@/lib/scope-catalog';

/** A tool as GET /api/admin/connector-tools/<registration> lists it. */
export interface ListedTool {
  name: string;
  description: string;
  /** The product it belongs to, by its label (a registration can provision several). */
  product: string;
  kind: 'read' | 'act';
  /** The scopes its registration gate checks, as a grant names them. */
  scopes: string[];
}

/** What a form says about its connector's scopes. */
export interface ToolSetupSpec {
  options: readonly ScopeOption[];
  groups: readonly ScopeGroup[];
  /** Asked on every connection, never a choice, so never listed as a scope to add. */
  alwaysScopes: readonly string[];
  /**
   * A scope as grants name it, where the catalog names it differently
   * (Power BI's carry the resource in front when requested).
   */
  short?: (scope: string) => string;
  /** Where the scopes are added, for the count line: "in Entra, under Power BI Service". */
  where?: string;
  /** What an admin should know about a scope before adding it, by its short name. */
  notes?: Readonly<Record<string, string>>;
  /** The group a tool is listed under, where the catalog's own groups are not the ones wanted. */
  groupOf?: (toolName: string) => string | undefined;
  /** Said beside a group's name: "Returns rows of data". */
  flags?: Readonly<Record<string, string>>;
  /**
   * The ceiling is kept per instance (each Salesforce org has its own), so
   * a tool is on exactly when its boxes are ticked there: none is switched
   * off singly, and nothing is saved beside the form.
   */
  boxesOnly?: boolean;
}

export interface SetupTool {
  name: string;
  description: string;
  kind: 'read' | 'act';
  /** The heading it is listed under. */
  group: string;
  /** The capability boxes it stands on; none for a tool that needs no scope of its own. */
  optionIds: string[];
  /** Those boxes' scopes, by their short names: what is asked of the provider for it. */
  scopes: string[];
}

const GENERAL = 'General';

/**
 * The fewest capability boxes that cover the scopes a tool's gate checks:
 * at each step the box covering most of what is left, the smaller one on
 * a tie, the earlier one after that. A scope no box carries is left out —
 * nothing here could ask for it.
 */
function boxesFor(needed: readonly string[], options: readonly SimpleOption[]): string[] {
  const left = new Set(needed);
  const chosen: string[] = [];
  while (left.size > 0) {
    let best: SimpleOption | null = null;
    let bestCovers = 0;
    for (const option of options) {
      const covers = option.scopes.filter((scope) => left.has(scope)).length;
      if (
        covers > bestCovers ||
        (covers === bestCovers && covers > 0 && best && option.scopes.length < best.scopes.length)
      ) {
        best = option;
        bestCovers = covers;
      }
    }
    if (!best) break;
    chosen.push(best.id);
    best.scopes.forEach((scope) => left.delete(scope));
  }
  return chosen;
}

interface SimpleOption {
  id: string;
  group: string;
  scopes: string[];
}

/** The tools as the page lists them: each with its group and the boxes it stands on. */
export function setupTools(listed: readonly ListedTool[], spec: ToolSetupSpec): SetupTool[] {
  const short = spec.short ?? ((scope: string) => scope);
  const always = new Set(spec.alwaysScopes.map(short));
  const options: SimpleOption[] = spec.options.map((option) => ({
    id: option.id,
    group: option.group,
    scopes: option.scopes.map(short).filter((scope) => !always.has(scope)),
  }));
  const groupLabels = new Map(spec.groups.map((group) => [group.id, group.label]));
  // A registration that provisions several products lists its tools by product.
  const byProduct = new Set(listed.map((tool) => tool.product)).size > 1;
  return listed.map((tool) => {
    const optionIds = boxesFor(
      tool.scopes.map(short).filter((scope) => !always.has(scope)),
      options
    );
    const boxes = options.filter((option) => optionIds.includes(option.id));
    return {
      name: tool.name,
      description: tool.description,
      kind: tool.kind,
      group:
        spec.groupOf?.(tool.name) ??
        (byProduct ? tool.product : ((boxes[0] && groupLabels.get(boxes[0].group)) ?? GENERAL)),
      optionIds,
      scopes: [...new Set(boxes.flatMap((option) => option.scopes))],
    };
  });
}

/** The boxes no tool stands on: still the form's to tick, under "Other permissions". */
export function otherOptions(
  tools: readonly SetupTool[],
  options: readonly ScopeOption[]
): ScopeOption[] {
  const stoodOn = new Set(tools.flatMap((tool) => tool.optionIds));
  return options.filter((option) => !stoodOn.has(option.id));
}

/**
 * Whether a tool is on: not switched off, and every box it stands on is
 * ticked (a ceiling narrowed before tools could be picked shows as the
 * tools it left out being off).
 */
export function isOn(
  tool: SetupTool,
  off: ReadonlySet<string>,
  checked: ReadonlySet<string>
): boolean {
  return !off.has(tool.name) && tool.optionIds.every((id) => checked.has(id));
}

export interface Picked {
  /** The tools switched off, by name. */
  off: ReadonlySet<string>;
  /** The form's ticked boxes. */
  checked: ReadonlySet<string>;
}

/**
 * Turn tools on or off. On ticks the boxes they stand on — and any other
 * tool those boxes would bring along is kept off, so one tick turns on
 * one tool. Off unticks the boxes no tool left on stands on.
 */
export function toggled(
  tools: readonly SetupTool[],
  picked: Picked,
  names: readonly string[],
  on: boolean,
  boxesOnly = false
): Picked {
  const named = new Set(names);
  const off = new Set(picked.off);
  const checked = new Set(picked.checked);
  if (boxesOnly) {
    // A box is the smallest thing there is: its tools come and go together.
    for (const tool of tools) {
      if (!named.has(tool.name)) continue;
      for (const id of tool.optionIds) {
        if (on) checked.add(id);
        else checked.delete(id);
      }
    }
    return { off, checked };
  }
  if (on) {
    const wasOn = new Set(tools.filter((tool) => isOn(tool, off, checked)).map((t) => t.name));
    for (const tool of tools) {
      if (!named.has(tool.name)) continue;
      off.delete(tool.name);
      tool.optionIds.forEach((id) => checked.add(id));
    }
    for (const tool of tools) {
      if (!named.has(tool.name) && !wasOn.has(tool.name)) off.add(tool.name);
    }
    return { off, checked };
  }
  names.forEach((name) => off.add(name));
  const stillNeeded = new Set(
    tools.filter((tool) => isOn(tool, off, checked)).flatMap((tool) => tool.optionIds)
  );
  for (const tool of tools) {
    if (!named.has(tool.name)) continue;
    for (const id of tool.optionIds) if (!stillNeeded.has(id)) checked.delete(id);
  }
  return { off, checked };
}

/** What Save sends beside the form: every tool that is not on. */
export function disabledToSave(tools: readonly SetupTool[], picked: Picked): string[] {
  return tools.filter((tool) => !isOn(tool, picked.off, picked.checked)).map((tool) => tool.name);
}

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

/** "9 of 13 on". */
export function toolCount(tools: readonly SetupTool[], picked: Picked): string {
  const on = tools.filter((tool) => isOn(tool, picked.off, picked.checked)).length;
  return `${on} of ${tools.length} on`;
}

/** A description's first sentence: the list says what a tool is for, the dialog the rest. */
export function firstSentence(description: string): string {
  const end = description.search(/\.(\s|$)/);
  return end === -1 ? description : `${description.slice(0, end)}.`;
}

export interface GroupRow {
  label: string;
  flag: string | null;
  /** Every tool of the group is on. */
  all: boolean;
  /** Some are and some are not: the group's box shows neither. */
  some: boolean;
  tools: { name: string; summary: string; on: boolean; acts: boolean }[];
}

/** The groups in the order their first tool is listed, each with its tools. */
export function groupRows(
  tools: readonly SetupTool[],
  picked: Picked,
  flags: Readonly<Record<string, string>> = {}
): GroupRow[] {
  const labels = [...new Set(tools.map((tool) => tool.group))];
  return labels.map((label) => {
    const rows = tools
      .filter((tool) => tool.group === label)
      .map((tool) => ({
        name: tool.name,
        summary: firstSentence(tool.description),
        on: isOn(tool, picked.off, picked.checked),
        acts: tool.kind === 'act',
      }));
    const count = rows.filter((row) => row.on).length;
    return {
      label,
      flag: flags[label] ?? null,
      all: count === rows.length,
      some: count > 0 && count < rows.length,
      tools: rows,
    };
  });
}

export interface ScopeRow {
  name: string;
  /** "used by 3 tools", or that only a box under Other permissions asks for it. */
  usedBy: string;
  note: string | null;
}

/**
 * The scopes to add at the provider: the ticked boxes' scopes — what the
 * form saves as the ceiling, less the ones always asked — each with how
 * many tools that are on stand on it.
 */
export function scopesNeeded(
  tools: readonly SetupTool[],
  picked: Picked,
  spec: ToolSetupSpec
): ScopeRow[] {
  const short = spec.short ?? ((scope: string) => scope);
  const always = new Set(spec.alwaysScopes.map(short));
  const users = new Map<string, number>();
  for (const option of spec.options) {
    if (!picked.checked.has(option.id)) continue;
    for (const scope of option.scopes.map(short)) {
      if (!always.has(scope) && !users.has(scope)) users.set(scope, 0);
    }
  }
  for (const tool of tools) {
    if (!isOn(tool, picked.off, picked.checked)) continue;
    for (const scope of tool.scopes) {
      if (users.has(scope)) users.set(scope, (users.get(scope) ?? 0) + 1);
    }
  }
  return [...users].map(([name, count]) => ({
    name,
    usedBy:
      count === 0
        ? 'no tool that is on stands on it'
        : `used by ${count} ${plural(count, 'tool', 'tools')}`,
    note: spec.notes?.[name] ?? null,
  }));
}

/** "5 to add in Entra, under Power BI Service". */
export function scopeCount(rows: readonly ScopeRow[], where?: string): string {
  return `${rows.length} to add${where ? ` ${where}` : ''}`;
}

/** What Copy puts on the clipboard: the scopes to add, one a line. */
export function scopesToCopy(rows: readonly ScopeRow[]): string {
  return rows.map((row) => row.name).join('\n');
}

/** Scopes the stored ceiling asks for that nothing ticked needs any more. */
export function droppedScopes(
  rows: readonly ScopeRow[],
  storedCeiling: string | null | undefined,
  spec: ToolSetupSpec
): string[] {
  const short = spec.short ?? ((scope: string) => scope);
  const always = new Set(spec.alwaysScopes.map(short));
  const needed = new Set(rows.map((row) => row.name));
  return [
    ...new Set(
      (storedCeiling ?? '')
        .split(/\s+/)
        .filter(Boolean)
        .map(short)
        .filter((scope) => !always.has(scope) && !needed.has(scope))
    ),
  ];
}

export interface ToolDetail {
  name: string;
  description: string;
  on: boolean;
  acts: boolean;
  scopes: { name: string; sharing: string }[];
}

/** A tool's dialog: what it does, and each scope with who else stands on it. */
export function toolDetail(
  tools: readonly SetupTool[],
  picked: Picked,
  name: string | null
): ToolDetail | null {
  const tool = tools.find((candidate) => candidate.name === name);
  if (!tool) return null;
  return {
    name: tool.name,
    description: tool.description,
    on: isOn(tool, picked.off, picked.checked),
    acts: tool.kind === 'act',
    scopes: tool.scopes.map((scope) => {
      const others = tools.filter(
        (other) =>
          other.name !== tool.name &&
          isOn(other, picked.off, picked.checked) &&
          other.scopes.includes(scope)
      ).length;
      return {
        name: scope,
        sharing:
          others === 0
            ? 'only this tool needs it'
            : `also needed by ${others} other ${plural(others, 'tool', 'tools')}`,
      };
    }),
  };
}

// ——— what the page keeps beside the form ———

export interface ToolSetupState {
  /** Null until the tools are read. */
  tools: SetupTool[] | null;
  off: ReadonlySet<string>;
  /** The tool whose dialog is open. */
  open: string | null;
  /** Why the tools could not be read, or the last save of them did not go through. */
  error: string | null;
}

export type ToolSetupAction =
  | { type: 'loaded'; tools: SetupTool[]; disabledTools: readonly string[] }
  | { type: 'failed'; error: string }
  | { type: 'picked'; off: ReadonlySet<string> }
  | { type: 'toolOpened'; name: string }
  | { type: 'toolClosed' }
  | { type: 'saved'; disabledTools: readonly string[] };

export const INITIAL_TOOL_SETUP: ToolSetupState = {
  tools: null,
  off: new Set(),
  open: null,
  error: null,
};

export function toolSetupReducer(state: ToolSetupState, action: ToolSetupAction): ToolSetupState {
  switch (action.type) {
    case 'loaded':
      return { ...state, tools: action.tools, off: new Set(action.disabledTools), error: null };
    case 'failed':
      return { ...state, error: action.error };
    case 'picked':
      return { ...state, off: action.off, error: null };
    case 'toolOpened':
      return { ...state, open: action.name };
    case 'toolClosed':
      return { ...state, open: null };
    case 'saved':
      return { ...state, off: new Set(action.disabledTools), error: null };
  }
}
