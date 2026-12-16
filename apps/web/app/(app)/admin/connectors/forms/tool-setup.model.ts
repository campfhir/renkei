/**
 * invariant: the admin picks tools, and the scopes to add at the provider
 * follow from them. Ticking a tool ticks the capability boxes it stands on
 * (the same bundles a person is offered when they connect), so the ceiling
 * always matches a box on the person's side. A tool switched off registers
 * for nobody.
 */

import type { ScopeGroup, ScopeOption } from '@/lib/scope-catalog';

/** invariant: a tool as GET /api/admin/connector-tools/<registration> lists it. */
export interface ListedTool {
  name: string;
  description: string;
  /** invariant: the product by its label; a registration can provision several. */
  product: string;
  kind: 'read' | 'act';
  /** invariant: the scopes its registration gate checks, as a grant names them. */
  scopes: string[];
}

export interface ToolSetupSpec {
  options: readonly ScopeOption[];
  groups: readonly ScopeGroup[];
  /** invariant: asked on every connection, never a choice, so never listed as a scope to add. */
  alwaysScopes: readonly string[];
  /**
   * invariant: a scope as grants name it, where the catalog names it
   * differently (Power BI's carry the resource in front when requested).
   */
  short?: (scope: string) => string;
  /** example: "in Entra, under Power BI Service", for the count line. */
  where?: string;
  /** invariant: keyed by a scope's short name. */
  notes?: Readonly<Record<string, string>>;
  /** why: the catalog's own groups are not always the ones wanted. */
  groupOf?: (toolName: string) => string | undefined;
  /** example: "Returns rows of data", said beside a group's name. */
  flags?: Readonly<Record<string, string>>;
}

export interface SetupTool {
  name: string;
  description: string;
  kind: 'read' | 'act';
  /** invariant: the heading it is listed under. */
  group: string;
  /** invariant: empty for a tool that needs no scope of its own. */
  optionIds: string[];
  /** invariant: short names: what is asked of the provider for the tool. */
  scopes: string[];
}

const GENERAL = 'General';

/**
 * invariant: the fewest capability boxes that cover the scopes a tool's gate
 * checks: at each step the box covering most of what is left, the smaller
 * one on a tie, the earlier one after that.
 *
 * why: a scope no box carries is left out, because nothing here could ask
 * for it.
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

export function setupTools(listed: readonly ListedTool[], spec: ToolSetupSpec): SetupTool[] {
  const short = spec.short ?? ((scope: string) => scope);
  const always = new Set(spec.alwaysScopes.map(short));
  const options: SimpleOption[] = spec.options.map((option) => ({
    id: option.id,
    group: option.group,
    scopes: option.scopes.map(short).filter((scope) => !always.has(scope)),
  }));
  const groupLabels = new Map(spec.groups.map((group) => [group.id, group.label]));
  // why: a registration that provisions several products lists its tools by product.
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

export function otherOptions(
  tools: readonly SetupTool[],
  options: readonly ScopeOption[]
): ScopeOption[] {
  const stoodOn = new Set(tools.flatMap((tool) => tool.optionIds));
  return options.filter((option) => !stoodOn.has(option.id));
}

/**
 * why: every box a tool stands on must be ticked too, so a ceiling narrowed
 * before tools could be picked shows as the tools it left out being off.
 */
export function isOn(
  tool: SetupTool,
  off: ReadonlySet<string>,
  checked: ReadonlySet<string>
): boolean {
  return !off.has(tool.name) && tool.optionIds.every((id) => checked.has(id));
}

export interface Picked {
  off: ReadonlySet<string>;
  /** invariant: the form's ticked boxes. */
  checked: ReadonlySet<string>;
}

/**
 * invariant: one tick turns on one tool: any other tool the ticked boxes
 * would bring along is kept off. Off unticks only the boxes no tool left on
 * stands on.
 */
export function toggled(
  tools: readonly SetupTool[],
  picked: Picked,
  names: readonly string[],
  on: boolean
): Picked {
  const named = new Set(names);
  const off = new Set(picked.off);
  const checked = new Set(picked.checked);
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

/** invariant: every tool that is not on. */
export function disabledToSave(tools: readonly SetupTool[], picked: Picked): string[] {
  return tools.filter((tool) => !isOn(tool, picked.off, picked.checked)).map((tool) => tool.name);
}

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

/** example: "9 of 13 on". */
export function toolCount(tools: readonly SetupTool[], picked: Picked): string {
  const on = tools.filter((tool) => isOn(tool, picked.off, picked.checked)).length;
  return `${on} of ${tools.length} on`;
}

/** why: the list says what a tool is for, the dialog the rest. */
export function firstSentence(description: string): string {
  const end = description.search(/\.(\s|$)/);
  return end === -1 ? description : `${description.slice(0, end)}.`;
}

export interface GroupRow {
  label: string;
  flag: string | null;
  /** invariant: every tool of the group is on. */
  all: boolean;
  /** invariant: some are on and some are not: the group's box shows neither. */
  some: boolean;
  tools: { name: string; summary: string; on: boolean; acts: boolean }[];
}

/** invariant: the groups are in the order their first tool is listed. */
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
  /** example: "used by 3 tools", or that only a box under Other permissions asks for it. */
  usedBy: string;
  note: string | null;
}

/**
 * invariant: the ticked boxes' scopes, which is what the form saves as the
 * ceiling, less the ones always asked.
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

/** example: "5 to add in Entra, under Power BI Service". */
export function scopeCount(rows: readonly ScopeRow[], where?: string): string {
  return `${rows.length} to add${where ? ` ${where}` : ''}`;
}

export function scopesToCopy(rows: readonly ScopeRow[]): string {
  return rows.map((row) => row.name).join('\n');
}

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

export interface ToolSetupState {
  /** invariant: null until the tools are read. */
  tools: SetupTool[] | null;
  off: ReadonlySet<string>;
  /** invariant: the tool whose dialog is open. */
  open: string | null;
  /** invariant: why the tools could not be read, or the last save of them did not go through. */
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
