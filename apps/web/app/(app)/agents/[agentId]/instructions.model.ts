/**
 * invariant: instructions are Markdown with a `## Heading` over each part
 * (Goal, Steps, …). Instructions with no headings are one part.
 *
 * why: the headings stay as they are while the parts are edited, so the
 * shape the bot is written to keeps.
 */

import { savePayloadOf, type AgentSaveBody } from '@/lib/agents/save-payload';
import type { StoredAgent } from '@/lib/agents/store';

export interface Section {
  /** invariant: the words after `## `; null for what comes before the first heading. */
  heading: string | null;
  body: string;
}

export function sectionsOf(instructions: string): Section[] {
  const sections: { heading: string | null; body: string[] }[] = [{ heading: null, body: [] }];
  for (const line of instructions.split('\n')) {
    const match = /^##\s+(.+)$/.exec(line.trim());
    if (match?.[1]) sections.push({ heading: match[1].trim(), body: [] });
    else sections[sections.length - 1]?.body.push(line);
  }
  return sections
    .map((section) => ({ heading: section.heading, body: section.body.join('\n').trim() }))
    .filter((section) => section.heading !== null || section.body.length > 0);
}

export function instructionsOf(sections: readonly Section[]): string {
  return sections
    .map((section) =>
      section.heading === null
        ? section.body.trim()
        : `## ${section.heading}\n\n${section.body.trim()}`.trim()
    )
    .filter((part) => part.length > 0)
    .join('\n\n');
}

export interface InstructionsState {
  /** invariant: null while only reading. */
  editing: Section[] | null;
  saving: boolean;

  error: string | null;
}

export type InstructionsAction =
  | { type: 'editStarted'; instructions: string }
  | { type: 'typed'; index: number; body: string }
  | { type: 'cancelled' }
  | { type: 'saveStarted' }
  | { type: 'saved' }
  | { type: 'saveFailed'; message: string };

export const INITIAL: InstructionsState = { editing: null, saving: false, error: null };

export function reducer(state: InstructionsState, action: InstructionsAction): InstructionsState {
  switch (action.type) {
    case 'editStarted': {
      if (state.saving) return state;
      const sections = sectionsOf(action.instructions);
      // why: a bot with no instructions yet still gets a box to write some in.
      return {
        ...INITIAL,
        editing: sections.length > 0 ? sections : [{ heading: null, body: '' }],
      };
    }
    case 'typed':
      if (!state.editing || state.saving) return state;
      return {
        ...state,
        error: null,
        editing: state.editing.map((section, index) =>
          index === action.index ? { ...section, body: action.body } : section
        ),
      };
    case 'cancelled':
      return state.saving ? state : INITIAL;
    case 'saveStarted':
      return state.editing && !state.saving ? { ...state, saving: true, error: null } : state;
    case 'saved':
      return INITIAL;
    case 'saveFailed':
      // why: the boxes stay as typed, so nothing written is lost.
      return { ...state, saving: false, error: action.message };
  }
}

export function canSave(state: InstructionsState, stored: string): boolean {
  if (!state.editing || state.saving) return false;
  const typed = instructionsOf(state.editing);
  return typed.length > 0 && typed !== instructionsOf(sectionsOf(stored));
}

/** invariant: a save of new instructions also has the bot's summary written again. */
export function requestBody(agent: StoredAgent, state: InstructionsState): AgentSaveBody | null {
  if (!state.editing) return null;
  return savePayloadOf(agent, {
    instructions: instructionsOf(state.editing),
    refreshDescription: true,
  });
}

export function errorLine(state: InstructionsState): string | null {
  return state.error ? `${state.error} Nothing was changed.` : null;
}
