/**
 * Twenty colours for telling the phases of a plan apart: a project's
 * milestones on its timeline, each with its deliverables. More than a
 * chart's eight series, since a plan may have twenty phases, and none of
 * them red, which on a plan says blocked or late. With this many, colour
 * alone cannot tell two apart for every reader: a phase's name is always
 * beside its colour. The order is the order they are given out in, and a
 * stored choice is a place in it: add at the end, never reorder.
 */

export interface PhaseColour {
  name: string;
  bg: string;
}

export const PHASE_COLOURS: readonly PhaseColour[] = [
  { name: 'Blue', bg: 'bg-[#257de0] dark:bg-[#338ced]' },
  { name: 'Orange', bg: 'bg-[#f47230] dark:bg-[#e76624]' },
  { name: 'Teal', bg: 'bg-[#00b894] dark:bg-[#00a888]' },
  { name: 'Amber', bg: 'bg-[#f2a600] dark:bg-[#d28e05]' },
  { name: 'Pink', bg: 'bg-[#ee7fac] dark:bg-[#e24d8b]' },
  { name: 'Green', bg: 'bg-[#008a17] dark:bg-[#0aac23]' },
  { name: 'Purple', bg: 'bg-[#6a4ce2] dark:bg-[#9887ef]' },
  { name: 'Cyan', bg: 'bg-[#06a6c9] dark:bg-[#22b8da]' },
  { name: 'Lime', bg: 'bg-[#84b816] dark:bg-[#8fc31f]' },
  { name: 'Indigo', bg: 'bg-[#3f4fc4] dark:bg-[#6f7fe8]' },
  { name: 'Brown', bg: 'bg-[#9a6a3a] dark:bg-[#b98654]' },
  { name: 'Magenta', bg: 'bg-[#c13fb8] dark:bg-[#d65fce]' },
  { name: 'Olive', bg: 'bg-[#7d8420] dark:bg-[#9aa23a]' },
  { name: 'Sky', bg: 'bg-[#5aaef2] dark:bg-[#6dbcf7]' },
  { name: 'Plum', bg: 'bg-[#8a3f7d] dark:bg-[#b064a3]' },
  { name: 'Mustard', bg: 'bg-[#b89b1e] dark:bg-[#cdb23a]' },
  { name: 'Slate', bg: 'bg-[#5d7389] dark:bg-[#8298ae]' },
  { name: 'Mint', bg: 'bg-[#5fd0a8] dark:bg-[#58c49c]' },
  { name: 'Navy', bg: 'bg-[#1f4a8f] dark:bg-[#4a78c4]' },
  { name: 'Forest', bg: 'bg-[#2f6b3f] dark:bg-[#4c9160]' },
];

/** A phase colour as a background; round again after the last. */
export function phaseBgClass(phase: number): string {
  return PHASE_COLOURS[phase % PHASE_COLOURS.length].bg;
}
