/**
 * A bot's instructions on "What it knows" (instructions-editor.tsx), read
 * and changed in place.
 *
 * Instructions are Markdown with a `## Heading` over each part (Goal,
 * Steps, …). The page shows each part under its heading, and Edit turns
 * each into a box to type in; the headings stay as they are, so the
 * shape the bot is written to keeps. Save puts the parts back together
 * and sends the bot with them (PUT /api/agents/{id}). Instructions with
 * no headings are one box.
 *
 * Tested in instructions.model.test.ts.
 */

import { savePayloadOf, type AgentSaveBody } from '@/lib/agents/save-payload';
import type { StoredAgent } from '@/lib/agents/store';

export interface Section {
  /** The words after `## `; null for what comes before the first heading. */
  heading: string | null;
  body: string;
}

/** The instructions split at their `## ` headings; text before the first is a part of its own. */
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

/** The parts put back together as the instructions they came from. */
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
  /** The parts as typed while editing; null while only reading. */
  editing: Section[] | null;
  saving: boolean;
  /** Why the last save was refused, until the next change. */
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
      // A bot with no instructions yet still gets a box to write some in.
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
      // The boxes stay as typed, so nothing written is lost.
      return { ...state, saving: false, error: action.message };
  }
}

/** Save is there to press when the parts say something other than what is stored. */
export function canSave(state: InstructionsState, stored: string): boolean {
  if (!state.editing || state.saving) return false;
  const typed = instructionsOf(state.editing);
  return typed.length > 0 && typed !== instructionsOf(sectionsOf(stored));
}

/** What Save sends: the bot as it stands with its instructions replaced, and its summary to be written again. */
export function requestBody(agent: StoredAgent, state: InstructionsState): AgentSaveBody | null {
  if (!state.editing) return null;
  return savePayloadOf(agent, {
    instructions: instructionsOf(state.editing),
    refreshDescription: true,
  });
}

/** The line under the boxes when a save was refused. */
export function errorLine(state: InstructionsState): string | null {
  return state.error ? `${state.error} Nothing was changed.` : null;
}
