/**
 * A connector's setup by tool, as a person meets it: tick tools, read
 * off the scopes to add, and save which tools are off.
 */

import type { ScopeOption } from '@/lib/scope-catalog';
import {
  INITIAL_TOOL_SETUP,
  disabledToSave,
  droppedScopes,
  firstSentence,
  groupRows,
  isOn,
  otherOptions,
  scopeCount,
  scopesNeeded,
  scopesToCopy,
  setupTools,
  toggled,
  toolCount,
  toolDetail,
  toolSetupReducer,
  type ListedTool,
  type Picked,
  type ToolSetupSpec,
} from './tool-setup.model';

const option = (id: string, scopes: string[], group = 'mail'): ScopeOption => ({
  id,
  scopes,
  label: id,
  hint: '',
  group,
  defaultChecked: true,
});

const SPEC: ToolSetupSpec = {
  options: [
    option('read', ['Mail.Read']),
    option('write', ['Mail.Read', 'Mail.Send']),
    option('files', ['Files.Read'], 'files'),
    option('shared', ['Files.Read', 'Files.Read.All'], 'files'),
  ],
  groups: [
    { id: 'mail', label: 'Mail' },
    { id: 'files', label: 'Files' },
  ],
  alwaysScopes: ['openid'],
  where: 'in Entra',
  notes: { 'Mail.Send': 'Sends as the person.' },
};

const tool = (name: string, scopes: string[], kind: 'read' | 'act' = 'read'): ListedTool => ({
  name,
  description: `Does ${name}. And more: detail.`,
  product: 'Outlook',
  kind,
  scopes,
});

const LISTED = [
  tool('whoami', ['openid']),
  tool('list_mail', ['Mail.Read']),
  tool('read_mail', ['Mail.Read']),
  tool('send_mail', ['Mail.Send'], 'act'),
  tool('list_files', ['Files.Read']),
];
const TOOLS = setupTools(LISTED, SPEC);
const picked = (checked: string[], off: string[] = []): Picked => ({
  checked: new Set(checked),
  off: new Set(off),
});
const names = (rows: { name: string }[]) => rows.map((row) => row.name);
const onNames = (p: Picked) => names(TOOLS.filter((t) => isOn(t, p.off, p.checked)));

describe('which boxes a tool stands on', () => {
  it('is the smallest box that carries what its gate checks', () => {
    const byName = new Map(TOOLS.map((t) => [t.name, t]));
    expect(byName.get('list_mail')?.optionIds).toEqual(['read']);
    expect(byName.get('send_mail')).toMatchObject({
      optionIds: ['write'],
      // The box's whole bundle is what the provider is asked for.
      scopes: ['Mail.Read', 'Mail.Send'],
    });
    expect(byName.get('list_files')?.optionIds).toEqual(['files']);
  });

  it('is none for a tool that needs only what every connection carries', () => {
    expect(TOOLS[0]).toMatchObject({ name: 'whoami', optionIds: [], scopes: [], group: 'General' });
  });

  it('takes several boxes when no one box carries everything', () => {
    const [both] = setupTools([tool('mail_to_file', ['Mail.Send', 'Files.Read'])], SPEC);
    expect(both.optionIds).toEqual(['files', 'write']);
  });

  it('reads scopes by their short names where the catalog carries a resource in front', () => {
    const spec: ToolSetupSpec = {
      ...SPEC,
      options: [option('r', ['https://api/Report.Read'])],
      short: (scope) => scope.replace('https://api/', ''),
    };
    expect(setupTools([tool('reports', ['Report.Read'])], spec)[0]).toMatchObject({
      optionIds: ['r'],
      scopes: ['Report.Read'],
    });
  });

  it('lists tools under their capability group, or by product when a registration has several', () => {
    expect(TOOLS.map((t) => t.group)).toEqual(['General', 'Mail', 'Mail', 'Mail', 'Files']);
    const two = setupTools([LISTED[1], { ...LISTED[4], product: 'OneDrive' }], SPEC);
    expect(two.map((t) => t.group)).toEqual(['Outlook', 'OneDrive']);
    const own = setupTools(LISTED, { ...SPEC, groupOf: () => 'Everything' });
    expect(new Set(own.map((t) => t.group))).toEqual(new Set(['Everything']));
  });

  it('leaves a box no tool stands on to be ticked by hand', () => {
    expect(otherOptions(TOOLS, SPEC.options).map((o) => o.id)).toEqual(['shared']);
  });
});

describe('turning tools on and off', () => {
  it('has a tool on when its boxes are ticked and it is not switched off', () => {
    expect(onNames(picked(['read']))).toEqual(['whoami', 'list_mail', 'read_mail']);
    expect(onNames(picked(['read'], ['read_mail', 'whoami']))).toEqual(['list_mail']);
  });

  it('turns on one tool with one tick: the others its box would bring stay off', () => {
    const next = toggled(TOOLS, picked([]), ['list_mail'], true);
    expect(onNames(next)).toEqual(['whoami', 'list_mail']);
    expect([...next.checked]).toEqual(['read']);
    expect(disabledToSave(TOOLS, next)).toEqual(['read_mail', 'send_mail', 'list_files']);
  });

  it('keeps on what was on when another tool is turned on', () => {
    const one = toggled(TOOLS, picked([]), ['list_mail'], true);
    const two = toggled(TOOLS, one, ['send_mail'], true);
    expect(onNames(two)).toEqual(['whoami', 'list_mail', 'send_mail']);
  });

  it('unticks a box when the last tool standing on it goes off, and not before', () => {
    const all = picked(['read', 'write', 'files']);
    const one = toggled(TOOLS, all, ['list_mail'], false);
    expect([...one.checked]).toEqual(['read', 'write', 'files']);
    const both = toggled(TOOLS, one, ['read_mail'], false);
    expect([...both.checked]).toEqual(['write', 'files']);
    expect(onNames(both)).toEqual(['whoami', 'send_mail', 'list_files']);
  });

  it('turns a whole group on or off at once', () => {
    const mail = ['list_mail', 'read_mail', 'send_mail'];
    const on = toggled(TOOLS, picked([]), mail, true);
    expect(onNames(on)).toEqual(['whoami', ...mail]);
    expect(onNames(toggled(TOOLS, on, mail, false))).toEqual(['whoami']);
  });

  it('switches off a tool that stands on no box', () => {
    const next = toggled(TOOLS, picked(['read']), ['whoami'], false);
    expect(disabledToSave(TOOLS, next)).toContain('whoami');
    expect(onNames(toggled(TOOLS, next, ['whoami'], true))).toContain('whoami');
  });

  it('where the ceiling is per instance, a box’s tools come and go together and none is switched off', () => {
    const on = toggled(TOOLS, picked([]), ['list_mail'], true, true);
    expect(onNames(on)).toEqual(['whoami', 'list_mail', 'read_mail']);
    expect([...on.off]).toEqual([]);
    expect(onNames(toggled(TOOLS, on, ['read_mail'], false, true))).toEqual(['whoami']);
  });
});

describe('what the page says', () => {
  const some = picked(['read', 'write'], ['read_mail']);

  it('counts the tools on', () => {
    expect(toolCount(TOOLS, some)).toBe('3 of 5 on');
  });

  it('shows a description’s first sentence in the list', () => {
    expect(firstSentence('Lists reports: one a row. Then more.')).toBe('Lists reports: one a row.');
    expect(firstSentence('No full stop')).toBe('No full stop');
  });

  it('groups the tools, each group all on, partly on or off', () => {
    const rows = groupRows(TOOLS, some, { Mail: 'Sends mail' });
    expect(rows.map((row) => [row.label, row.all, row.some, row.flag])).toEqual([
      ['General', true, false, null],
      ['Mail', false, true, 'Sends mail'],
      ['Files', false, false, null],
    ]);
    expect(rows[1].tools).toEqual([
      { name: 'list_mail', summary: 'Does list_mail.', on: true, acts: false },
      { name: 'read_mail', summary: 'Does read_mail.', on: false, acts: false },
      { name: 'send_mail', summary: 'Does send_mail.', on: true, acts: true },
    ]);
  });

  it('lists the scopes to add — the ceiling the form saves, less the ones always asked', () => {
    const rows = scopesNeeded(TOOLS, some, SPEC);
    expect(rows).toEqual([
      { name: 'Mail.Read', usedBy: 'used by 2 tools', note: null },
      { name: 'Mail.Send', usedBy: 'used by 1 tool', note: 'Sends as the person.' },
    ]);
    expect(scopeCount(rows, SPEC.where)).toBe('2 to add in Entra');
    expect(scopeCount(rows)).toBe('2 to add');
    expect(scopesToCopy(rows)).toBe('Mail.Read\nMail.Send');
  });

  it('lists a scope only a hand-ticked box asks for, and says no tool stands on it', () => {
    const rows = scopesNeeded(TOOLS, picked(['files', 'shared']), SPEC);
    expect(rows).toEqual([
      { name: 'Files.Read', usedBy: 'used by 1 tool', note: null },
      { name: 'Files.Read.All', usedBy: 'no tool that is on stands on it', note: null },
    ]);
  });

  it('names the scopes the stored ceiling asks for that nothing needs any more', () => {
    const rows = scopesNeeded(TOOLS, picked(['read']), SPEC);
    expect(droppedScopes(rows, 'openid Mail.Read Mail.Send Files.Read', SPEC)).toEqual([
      'Mail.Send',
      'Files.Read',
    ]);
    expect(droppedScopes(rows, null, SPEC)).toEqual([]);
  });

  it('opens a tool on what it does and who else stands on its scopes', () => {
    expect(toolDetail(TOOLS, some, 'send_mail')).toEqual({
      name: 'send_mail',
      description: 'Does send_mail. And more: detail.',
      on: true,
      acts: true,
      scopes: [
        { name: 'Mail.Read', sharing: 'also needed by 1 other tool' },
        { name: 'Mail.Send', sharing: 'only this tool needs it' },
      ],
    });
    expect(toolDetail(TOOLS, some, null)).toBeNull();
  });
});

describe('what the page keeps', () => {
  it('starts with no tools until they are read, then with the ones switched off', () => {
    expect(INITIAL_TOOL_SETUP.tools).toBeNull();
    const loaded = toolSetupReducer(INITIAL_TOOL_SETUP, {
      type: 'loaded',
      tools: TOOLS,
      disabledTools: ['read_mail'],
    });
    expect(loaded.tools).toBe(TOOLS);
    expect([...loaded.off]).toEqual(['read_mail']);
  });

  it('shows why the tools could not be read or saved, until the next pick or save', () => {
    const failed = toolSetupReducer(INITIAL_TOOL_SETUP, { type: 'failed', error: 'No' });
    expect(failed.error).toBe('No');
    expect(toolSetupReducer(failed, { type: 'picked', off: new Set(['a']) })).toMatchObject({
      error: null,
      off: new Set(['a']),
    });
  });

  it('opens and closes a tool’s dialog', () => {
    const open = toolSetupReducer(INITIAL_TOOL_SETUP, { type: 'toolOpened', name: 'send_mail' });
    expect(open.open).toBe('send_mail');
    expect(toolSetupReducer(open, { type: 'toolClosed' }).open).toBeNull();
  });

  it('after a save, holds exactly what was saved as off', () => {
    const saved = toolSetupReducer(
      { ...INITIAL_TOOL_SETUP, off: new Set(['stale']) },
      { type: 'saved', disabledTools: ['read_mail'] }
    );
    expect([...saved.off]).toEqual(['read_mail']);
  });
});
