/**
 * The composer's folded tools button on a phone (composer-tools-menu.model.ts).
 * composer-tools-menu.spec.ts keeps that it is the one button at phone width
 * and the separate buttons at desktop width, that the row fits, Escape, and
 * one walk through the real menu.
 */

import {
  foldsTools,
  initialToolsMenu,
  menuItems,
  pressable,
  shownLevel,
  toolsMenuReducer,
  type ToolsMenuAction,
} from './composer-tools-menu.model';

const run = (actions: ToolsMenuAction[]) => actions.reduce(toolsMenuReducer, initialToolsMenu);

describe('the tools button', () => {
  it('opens on the first level and closes on a second press', () => {
    expect(shownLevel(run([{ type: 'toggled' }]), true)).toBe('tools');
    expect(shownLevel(run([{ type: 'toggled' }, { type: 'toggled' }]), true)).toBe('none');
  });

  it('Voice opens the voice panel as the second level, with a way back', () => {
    const voice = run([{ type: 'toggled' }, { type: 'voiceOpened' }]);
    expect(shownLevel(voice, true)).toBe('voice');
    expect(shownLevel(toolsMenuReducer(voice, { type: 'backToTools' }), true)).toBe('tools');
  });

  it('closing from the voice level and opening again starts on the first level', () => {
    const reopened = run([
      { type: 'toggled' },
      { type: 'voiceOpened' },
      { type: 'closed' },
      { type: 'toggled' },
    ]);
    expect(shownLevel(reopened, true)).toBe('tools');
  });

  it('Attach a file and Prompt libraries act at once and close the menu', () => {
    expect(shownLevel(run([{ type: 'toggled' }, { type: 'closed' }]), true)).toBe('none');
  });

  it('lists Attach only where files are taken and Voice only with a speaker menu', () => {
    expect(menuItems({ canAttach: true, hasTools: false, hasVoice: true })).toEqual([
      'attach',
      'prompts',
      'voice',
    ]);
    expect(menuItems({ canAttach: false, hasTools: false, hasVoice: true })).toEqual([
      'prompts',
      'voice',
    ]);
    expect(menuItems({ canAttach: true, hasTools: false, hasVoice: false })).toEqual([
      'attach',
      'prompts',
    ]);
  });

  it('lists the switch for where uploads go first, and only in a space chat', () => {
    expect(menuItems({ canAttach: true, hasTools: false, hasVoice: false, inSpace: true })).toEqual(
      ['drop', 'attach', 'prompts']
    );
    expect(
      menuItems({ canAttach: true, hasTools: false, hasVoice: false, inSpace: false })
    ).not.toContain('drop');
  });

  it('lists Tools after Attach, only where the tools can be chosen', () => {
    expect(menuItems({ canAttach: true, hasTools: true, hasVoice: true })).toEqual([
      'attach',
      'tools',
      'prompts',
      'voice',
    ]);
    expect(foldsTools({ canAttach: false, hasTools: true, hasVoice: false })).toBe(true);
  });

  it('keeps Tools within reach while the message box is off, and nothing else', () => {
    const items = menuItems({ canAttach: true, hasTools: true, hasVoice: true, inSpace: true });
    expect(items.filter((item) => pressable(item, true))).toEqual(['tools']);
    expect(items.filter((item) => pressable(item, false))).toEqual(items);
  });

  it('does not fold when the prompt picker is all there is to hold', () => {
    expect(foldsTools({ canAttach: false, hasTools: false, hasVoice: false })).toBe(false);
    expect(foldsTools({ canAttach: true, hasTools: false, hasVoice: false })).toBe(true);
    expect(foldsTools({ canAttach: false, hasTools: false, hasVoice: true })).toBe(true);
  });

  it('shows no voice level when there is no voice panel to show', () => {
    expect(shownLevel(run([{ type: 'toggled' }, { type: 'voiceOpened' }]), false)).toBe('none');
  });
});
