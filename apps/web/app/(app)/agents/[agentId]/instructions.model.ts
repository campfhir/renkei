/**
 * A bot's instructions on "What it knows" (instructions-editor.tsx), read
 * and changed in place.
 *
 * Instructions are Markdown with a `## Heading` over each part (Goal,
 * Approach, Rules, …). The page shows each part under its heading with an
 * Edit of its own, which turns that part into a box with Save and Cancel
 * under it; the headings stay as they are, so the shape the bot is
 * written to keeps. Save stores exactly what was typed: the part goes
 * back among the others as they are stored and the bot is sent with them
 * (PUT /api/agents/{id}), with nothing to confirm. Several parts can be
 * open at once, each saved by itself. Instructions with no headings are
 * one part, and a bot with none yet has one to write in.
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
  /** The parts open as boxes, by their place among the parts, each as typed. */
  open: Record<number, string>;
  /** The part whose save is on its way; null when none is. */
  saving: number | null;
  /** Why the last save was refused and of which part, until that part changes. */
  error: { index: number; message: string } | null;
}

export type InstructionsAction =
  | { type: 'editStarted'; index: number; body: string }
  | { type: 'typed'; index: number; body: string }
  | { type: 'cancelled'; index: number }
  | { type: 'saveStarted'; index: number }
  | { type: 'saved' }
  | { type: 'saveFailed'; message: string };

export const INITIAL: InstructionsState = { open: {}, saving: null, error: null };

/** The parts the page shows: the instructions' own, or one to write in when there are none. */
export function partsOf(instructions: string): Section[] {
  const sections = sectionsOf(instructions);
  return sections.length > 0 ? sections : [{ heading: null, body: '' }];
}

function without(open: Record<number, string>, index: number): Record<number, string> {
  return Object.fromEntries(Object.entries(open).filter(([key]) => Number(key) !== index));
}

export function reducer(state: InstructionsState, action: InstructionsAction): InstructionsState {
  switch (action.type) {
    case 'editStarted':
      return action.index in state.open
        ? state
        : { ...state, open: { ...state.open, [action.index]: action.body } };
    case 'typed':
      if (!(action.index in state.open) || state.saving === action.index) return state;
      return {
        ...state,
        open: { ...state.open, [action.index]: action.body },
        error: state.error?.index === action.index ? null : state.error,
      };
    case 'cancelled':
      if (state.saving === action.index) return state;
      return {
        ...state,
        open: without(state.open, action.index),
        error: state.error?.index === action.index ? null : state.error,
      };
    case 'saveStarted':
      // One save at a time: each replaces the whole bot.
      return state.saving === null && action.index in state.open
        ? { ...state, saving: action.index, error: null }
        : state;
    case 'saved':
      return state.saving === null
        ? state
        : { ...state, open: without(state.open, state.saving), saving: null };
    case 'saveFailed':
      // The box stays as typed, so nothing written is lost.
      return state.saving === null
        ? state
        : { ...state, saving: null, error: { index: state.saving, message: action.message } };
  }
}

/** The stored instructions with one part's box in place of what is stored. */
function withPart(stored: string, index: number, body: string): string {
  return instructionsOf(
    partsOf(stored).map((part, place) => (place === index ? { ...part, body } : part))
  );
}

/** A part's Save is there to press when its box says something other than what is stored. */
export function canSave(state: InstructionsState, stored: string, index: number): boolean {
  const typed = state.open[index];
  if (typed === undefined || state.saving !== null) return false;
  const next = withPart(stored, index, typed);
  return next.length > 0 && next !== instructionsOf(sectionsOf(stored));
}

/** What a part's Save sends: the bot as it stands with that part replaced, and its summary to be written again. */
export function requestBody(
  agent: StoredAgent,
  state: InstructionsState,
  index: number
): AgentSaveBody | null {
  const typed = state.open[index];
  if (typed === undefined) return null;
  return savePayloadOf(agent, {
    instructions: withPart(agent.instructions, index, typed),
    refreshDescription: true,
  });
}

/** The line under a part's box when its save was refused. */
export function errorLine(state: InstructionsState, index: number): string | null {
  return state.error?.index === index ? `${state.error.message} Nothing was changed.` : null;
}
