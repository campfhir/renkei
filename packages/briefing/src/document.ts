/**
 * The briefing a person reads on Home: one document, written by a model
 * from what each of their connectors had to say, and drawn by the page
 * section by section. The model answers through `write_briefing`, and
 * what it sends is read here before anything is stored: a field that is
 * missing or the wrong shape is left out, a list is cut to its limit, and
 * a link that is not a web address is dropped. The page never draws
 * anything this module did not let through.
 *
 * Organised by what matters to the person, not by where it came from: no
 * section names a connector, and the model is told not to either.
 */

import { isRecord, isString } from '@renkei/guards';
import { isTimeZone } from '@renkei/settings/zone-time';

/** One thing in a list: what it is, and a line of when or why. */
export interface BriefingItem {
  title: string;
  detail: string | null;
  /** Where it lives, when a tool gave a link. */
  url: string | null;
  /** What their assistant could do about it, in their own voice: "Draft a reply to Grace". */
  actions: string[];
}

/** The single most important thing for the person to do today. */
export interface BriefingLead {
  title: string;
  why: string;
  url: string | null;
  actions: string[];
}

/** One meeting of the day, in the person's own time. */
export interface BriefingEvent {
  /** When it starts: `HH:MM`, 24-hour, in the person's time zone. `00:00` for one that takes the whole day. */
  start: string;
  title: string;
  /** How long it runs, when known. Never set on one that takes the whole day. */
  minutes: number | null;
  /** It takes the whole day (a holiday, a day out of office): it has no hours of its own. */
  allDay: boolean;
  /** The meeting was canceled. Left out when it was not. */
  canceled?: boolean;
}

/** A count worth showing as a figure: "12 new emails, 3 want a reply". */
export interface BriefingFigure {
  /** What is counted: "New email". */
  label: string;
  total: number;
  /** The part of the total that needs the person, and what to call it. */
  part: number | null;
  partLabel: string | null;
}

export interface BriefingDocument {
  lead: BriefingLead | null;
  waitingOnYou: BriefingItem[];
  waitingOnOthers: BriefingItem[];
  day: BriefingEvent[];
  figures: BriefingFigure[];
  goodToKnow: BriefingItem[];
  /** Things the person might ask next, in their own voice. */
  prompts: string[];
  /**
   * The zone every time and day in it is told in, set by the writer and
   * never the model. Null on a briefing from before it was kept.
   */
  timeZone: string | null;
  /**
   * The things marked done that it was written knowing (done.ts), by id,
   * set by the writer. Where they are not the ones now marked, it is due
   * a redraft.
   */
  doneIds: string[];
  /**
   * The briefing as a voice reads it (spoken.ts), never drawn. Null for
   * someone who does not have theirs read aloud.
   */
  spoken: string | null;
}

export const BRIEFING_LIMITS = {
  titleChars: 140,
  detailChars: 280,
  listItems: 5,
  goodToKnow: 8,
  events: 12,
  figures: 2,
  prompts: 3,
  /** Whole words for the chat box: a page short of room clips what it shows, never this. */
  promptChars: 280,
  actions: 3,
  spokenChars: 2_600,
} as const;

export const EMPTY_BRIEFING: BriefingDocument = {
  lead: null,
  waitingOnYou: [],
  waitingOnOthers: [],
  day: [],
  figures: [],
  goodToKnow: [],
  prompts: [],
  timeZone: null,
  doneIds: [],
  spoken: null,
};

/** Trimmed, on one line, cut at `max` with an ellipsis; null when nothing is left. */
function text(value: unknown, max: number): string | null {
  if (!isString(value)) return null;
  const line = value.replace(/\s+/g, ' ').trim();
  if (line.length === 0) return null;
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

/** A web address, or nothing: the page makes a link of it. */
function link(value: unknown): string | null {
  if (!isString(value)) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

function listOf<T>(value: unknown, max: number, read: (entry: unknown) => T | null): T[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => read(entry) ?? []).slice(0, max);
}

function actions(value: unknown): string[] {
  return listOf(value, BRIEFING_LIMITS.actions, (entry) =>
    text(entry, BRIEFING_LIMITS.promptChars)
  );
}

function item(value: unknown): BriefingItem | null {
  if (!isRecord(value)) return null;
  const title = text(value.title, BRIEFING_LIMITS.titleChars);
  if (!title) return null;
  return {
    title,
    detail: text(value.detail, BRIEFING_LIMITS.detailChars),
    url: link(value.url),
    actions: actions(value.actions),
  };
}

function lead(value: unknown): BriefingLead | null {
  if (!isRecord(value)) return null;
  const title = text(value.title, BRIEFING_LIMITS.titleChars);
  const why = text(value.why, BRIEFING_LIMITS.detailChars);
  return title && why
    ? { title, why, url: link(value.url), actions: actions(value.actions) }
    : null;
}

const START = /^([01]\d|2[0-3]):[0-5]\d$/;

function event(value: unknown): BriefingEvent | null {
  if (!isRecord(value)) return null;
  const title = text(value.title, BRIEFING_LIMITS.titleChars);
  if (!title) return null;
  // A whole day needs no start, and whatever start or length came with it means nothing.
  const canceled = value.canceled === true ? { canceled: true } : {};
  if (value.allDay === true)
    return { start: '00:00', title, minutes: null, allDay: true, ...canceled };
  if (!isString(value.start) || !START.test(value.start)) return null;
  const minutes = value.minutes;
  const known = typeof minutes === 'number' && Number.isInteger(minutes) && minutes > 0;
  return { start: value.start, title, minutes: known ? minutes : null, allDay: false, ...canceled };
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

function figure(value: unknown): BriefingFigure | null {
  if (!isRecord(value)) return null;
  const label = text(value.label, 40);
  const total = count(value.total);
  if (!label || total === null) return null;
  const part = count(value.part);
  const partLabel = text(value.partLabel, 40);
  // A part needs its name and cannot outnumber the whole.
  const split = part !== null && partLabel !== null && part <= total;
  return { label, total, part: split ? part : null, partLabel: split ? partLabel : null };
}

/**
 * What a model sent (or what was stored), as a briefing the page can
 * draw. Null when it is not an object at all; otherwise whatever of it
 * holds up, the day in the order it happens.
 */
export function parseBriefingDocument(value: unknown): BriefingDocument | null {
  if (!isRecord(value)) return null;
  const limits = BRIEFING_LIMITS;
  return {
    lead: lead(value.lead),
    waitingOnYou: listOf(value.waitingOnYou, limits.listItems, item),
    waitingOnOthers: listOf(value.waitingOnOthers, limits.listItems, item),
    // Whole days first, then the day in the order it happens.
    day: listOf(value.day, limits.events, event).sort(
      (a, b) => Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start)
    ),
    figures: listOf(value.figures, limits.figures, figure),
    goodToKnow: listOf(value.goodToKnow, limits.goodToKnow, item),
    prompts: listOf(value.prompts, limits.prompts, (entry) => text(entry, limits.promptChars)),
    timeZone: isTimeZone(value.timeZone) ? value.timeZone : null,
    doneIds: Array.isArray(value.doneIds) ? value.doneIds.filter(isString) : [],
    spoken: text(value.spoken, limits.spokenChars),
  };
}

/** Whether a briefing has anything to say: an empty one reads "nothing needs you". */
export function isQuietBriefing(briefing: BriefingDocument): boolean {
  return (
    briefing.lead === null &&
    briefing.waitingOnYou.length === 0 &&
    briefing.waitingOnOthers.length === 0 &&
    briefing.day.length === 0 &&
    briefing.figures.length === 0 &&
    briefing.goodToKnow.length === 0
  );
}

const ACTIONS_SCHEMA = {
  type: 'array',
  description: `Up to ${BRIEFING_LIMITS.actions} different things their assistant could do about it, most useful first, each as they would ask for it ("Draft a reply to Priya saying yes"), in under 80 characters. Leave out what they can only do themselves.`,
  items: { type: 'string' },
};

const ITEM_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'What it is, in a few plain words.' },
    detail: { type: 'string', description: 'One line: by when, since when, or why it matters.' },
    url: { type: 'string', description: 'A link to it, only if the notes gave one.' },
    actions: ACTIONS_SCHEMA,
  },
  required: ['title'],
};

/** The one tool the merging model is given, and must call: its input is the briefing. */
export const WRITE_BRIEFING_TOOL = 'write_briefing';

export const WRITE_BRIEFING_DEF = {
  name: WRITE_BRIEFING_TOOL,
  description: 'Hand over the finished briefing. Call it exactly once.',
  inputSchema: {
    type: 'object',
    properties: {
      lead: {
        type: 'object',
        description:
          'The single most important thing for them to do today. Leave it out when nothing stands out.',
        properties: {
          title: { type: 'string', description: 'What to do, as a short instruction.' },
          why: { type: 'string', description: 'One or two sentences on why it comes first.' },
          url: { type: 'string', description: 'A link to it, only if the notes gave one.' },
          actions: ACTIONS_SCHEMA,
        },
        required: ['title', 'why'],
      },
      waitingOnYou: {
        type: 'array',
        description: `What other people are waiting on them for. At most ${BRIEFING_LIMITS.listItems}, most pressing first.`,
        items: ITEM_SCHEMA,
      },
      waitingOnOthers: {
        type: 'array',
        description: `What they are waiting on other people for. At most ${BRIEFING_LIMITS.listItems}.`,
        items: ITEM_SCHEMA,
      },
      day: {
        type: 'array',
        description: "Today's meetings, only if the notes list them.",
        items: {
          type: 'object',
          properties: {
            start: {
              type: 'string',
              description: 'Start time as HH:MM, 24-hour, their time. Not needed for a whole day.',
            },
            title: { type: 'string' },
            minutes: { type: 'integer', description: 'Length in minutes, if known.' },
            allDay: {
              type: 'boolean',
              description: 'True for one that takes the whole day: a holiday, a day out of office.',
            },
            canceled: {
              type: 'boolean',
              description: 'True when the notes say the meeting was canceled. Still list it.',
            },
          },
          required: ['title'],
        },
      },
      figures: {
        type: 'array',
        description: `At most ${BRIEFING_LIMITS.figures} counts the notes state outright, such as new email and how many want a reply. Never estimate one.`,
        items: {
          type: 'object',
          properties: {
            label: { type: 'string', description: 'What is counted, e.g. "New email".' },
            total: { type: 'integer' },
            part: { type: 'integer', description: 'How many of the total need them.' },
            partLabel: { type: 'string', description: 'What to call that part: "want a reply".' },
          },
          required: ['label', 'total'],
        },
      },
      goodToKnow: {
        type: 'array',
        description: `What can wait. At most ${BRIEFING_LIMITS.goodToKnow}.`,
        items: ITEM_SCHEMA,
      },
      prompts: {
        type: 'array',
        description: `${BRIEFING_LIMITS.prompts} short things they might ask their assistant next, written as they would say them ("Draft a reply to Priya"), each under 80 characters.`,
        items: { type: 'string' },
      },
    },
    required: ['waitingOnYou', 'waitingOnOthers', 'goodToKnow', 'prompts'],
  },
};

/** The same tool for someone who has their briefing read to them: it asks for the script too. */
export const WRITE_SPOKEN_BRIEFING_DEF = {
  ...WRITE_BRIEFING_DEF,
  inputSchema: {
    ...WRITE_BRIEFING_DEF.inputSchema,
    properties: {
      ...WRITE_BRIEFING_DEF.inputSchema.properties,
      spoken: {
        type: 'string',
        description: 'The briefing as it is read aloud: 120 to 180 words, about a minute.',
      },
    },
    required: [...WRITE_BRIEFING_DEF.inputSchema.required, 'spoken'],
  },
};
