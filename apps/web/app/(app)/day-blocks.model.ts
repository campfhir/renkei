/**
 * "Your day" on Home (day-blocks.tsx): the day's meetings as blocks on a
 * strip of the person's working hours, so how full the day is, and where
 * the gaps are, reads without reading a time. Where each block sits is
 * decided here, and tested in day-blocks.model.test.ts:
 *
 *  - the strip runs the person's active hours, stretched to whole hours
 *    around any meeting that falls outside them;
 *  - a block's top and height are its start and length (a meeting of
 *    unknown length is taken as half an hour);
 *  - meetings that overlap stand side by side, at most MAX_SIDE_BY_SIDE
 *    across: any beyond that are counted on the group, not drawn;
 *  - what takes the whole day (a holiday, a day out of office) is not on
 *    the strip: each is a row of its own over it, one under another, at
 *    most MAX_WHOLE_DAYS of them, the rest counted.
 *
 * Positions are fractions of the strip (0 to 1), so the component is free
 * to draw it at any height.
 */

export interface DayEvent {
  /** `HH:MM`, 24-hour, in the person's zone. */
  start: string;
  title: string;
  minutes: number | null;
  /** It takes the whole day: it has no place on the strip. */
  allDay: boolean;
  /** It was canceled: still drawn, struck through. */
  canceled?: boolean;
}

/** The most meetings drawn beside one another. */
export const MAX_SIDE_BY_SIDE = 3;
/** The most whole days given a row over the strip. */
export const MAX_WHOLE_DAYS = 3;
/** How long a meeting of unknown length is drawn. */
const UNKNOWN_MINUTES = 30;
/**
 * The shortest a block is laid out as: room for one line of its title on
 * the strip, so a quick stand-up still says what it is, and the meeting
 * right after it stands beside it instead of on it.
 */
const SHORTEST_MINUTES = 25;

export interface DayBlock {
  title: string;
  /** "11:00 AM to 11:30 AM", for the popup and for a reader that cannot see the strip. */
  when: string;
  canceled: boolean;
  /** Where it starts and how tall it is, as fractions of the strip. */
  top: number;
  height: number;
  /** Which column of its group it stands in (0 first), and how many columns the group has. */
  column: number;
  columns: number;
}

export interface DayLayout {
  /** The strip's ends, as minutes after midnight, on whole hours. */
  from: number;
  to: number;
  /** The hour lines to draw: each hour's label and where it sits. */
  hours: { label: string; top: number }[];
  /** What takes the whole day, a row each over the strip, and how many more were left out. */
  wholeDays: { title: string; canceled: boolean }[];
  moreWholeDays: number;
  blocks: DayBlock[];
  /**
   * Meetings not drawn because their group was already MAX_SIDE_BY_SIDE
   * across: how many, and where the group starts, for a "+2 more" mark.
   */
  more: { count: number; top: number }[];
  /** Every meeting in order, drawn or not, for the popup's list. */
  all: { title: string; when: string; canceled: boolean }[];
}

function minutesOf(start: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(start);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** A time as a person says it: "8:00 AM", "12:30 PM". */
function clock(minutes: number): string {
  const hour = Math.floor(minutes / 60) % 24;
  const minute = String(minutes % 60).padStart(2, '0');
  return `${hour % 12 === 0 ? 12 : hour % 12}:${minute} ${hour < 12 ? 'AM' : 'PM'}`;
}

/** An hour as the strip's margin says it: "8 AM", "12 PM". */
function hourLabel(minutes: number): string {
  const hour = Math.floor(minutes / 60) % 24;
  return `${hour % 12 === 0 ? 12 : hour % 12} ${hour < 12 ? 'AM' : 'PM'}`;
}

interface Placed {
  title: string;
  canceled: boolean;
  start: number;
  end: number;
  when: string;
}

export function layoutDay(
  events: readonly DayEvent[],
  active: { from: number; to: number }
): DayLayout {
  const wholeDays = events
    .filter((event) => event.allDay)
    .map((event) => ({ title: event.title, canceled: event.canceled === true }));
  const placed: Placed[] = events
    .filter((event) => !event.allDay)
    .flatMap((event) => {
      const start = minutesOf(event.start);
      if (start === null) return [];
      const length = event.minutes && event.minutes > 0 ? event.minutes : UNKNOWN_MINUTES;
      const end = Math.min(start + length, 24 * 60);
      return [
        {
          title: event.title,
          canceled: event.canceled === true,
          start,
          end,
          when: event.minutes ? `${clock(start)} to ${clock(end)}` : clock(start),
        },
      ];
    })
    .sort((a, b) => a.start - b.start || b.end - a.end || a.title.localeCompare(b.title));

  // The working hours, stretched to whole hours around whatever falls outside them.
  const usable = active.from < active.to ? active : { from: 8 * 60, to: 20 * 60 };
  const earliest = Math.min(usable.from, ...placed.map((event) => event.start));
  const latest = Math.max(usable.to, ...placed.map((event) => event.end));
  const from = Math.floor(earliest / 60) * 60;
  const to = Math.ceil(latest / 60) * 60;
  const span = to - from;
  const at = (minutes: number) => (minutes - from) / span;

  const hours: DayLayout['hours'] = [];
  for (let hour = from; hour < to; hour += 60)
    hours.push({ label: hourLabel(hour), top: at(hour) });

  // A group is a run of meetings each overlapping one before it; inside
  // it every meeting takes the first column that is free when it starts.
  const blocks: DayBlock[] = [];
  const more: DayLayout['more'] = [];
  const laidOutEnd = (event: Placed) => Math.max(event.end, event.start + SHORTEST_MINUTES);
  let index = 0;
  while (index < placed.length) {
    const group: Placed[] = [placed[index]];
    let groupEnd = laidOutEnd(placed[index]);
    index += 1;
    while (index < placed.length && placed[index].start < groupEnd) {
      group.push(placed[index]);
      groupEnd = Math.max(groupEnd, laidOutEnd(placed[index]));
      index += 1;
    }
    const columnEnds: number[] = [];
    const drawn: { event: Placed; column: number }[] = [];
    let left = 0;
    for (const event of group) {
      let column = columnEnds.findIndex((end) => end <= event.start);
      if (column === -1) column = columnEnds.length;
      if (column >= MAX_SIDE_BY_SIDE) {
        left += 1;
        continue;
      }
      columnEnds[column] = laidOutEnd(event);
      drawn.push({ event, column });
    }
    for (const { event, column } of drawn) {
      blocks.push({
        title: event.title,
        canceled: event.canceled,
        when: event.when,
        top: at(event.start),
        height: at(laidOutEnd(event)) - at(event.start),
        column,
        columns: columnEnds.length,
      });
    }
    if (left > 0) more.push({ count: left, top: at(group[0].start) });
  }

  return {
    from,
    to,
    hours,
    wholeDays: wholeDays.slice(0, MAX_WHOLE_DAYS),
    moreWholeDays: Math.max(0, wholeDays.length - MAX_WHOLE_DAYS),
    blocks,
    more,
    all: [
      ...wholeDays.map(({ title, canceled }) => ({ title, when: 'All day', canceled })),
      ...placed.map(({ title, when, canceled }) => ({ title, when, canceled })),
    ],
  };
}

/** Where "now" sits on the strip, or null when it is outside it. */
export function nowOnStrip(layout: DayLayout, nowMinutes: number): number | null {
  if (nowMinutes < layout.from || nowMinutes > layout.to) return null;
  return (nowMinutes - layout.from) / (layout.to - layout.from);
}

/** What the strip says to a reader that cannot see it. */
export function dayInWords(layout: DayLayout): string {
  const whole = layout.wholeDays.length + layout.moreWholeDays;
  const count = layout.all.length - whole;
  const timed = `${count} meeting${count === 1 ? '' : 's'} between ${clock(layout.from)} and ${clock(layout.to)}`;
  return whole === 0 ? timed : `${whole} all day, ${timed}`;
}

/** A line of a block's words is this tall, and a block keeps this much clear of its edges. */
const LINE_PX = 16;
const BLOCK_PADDING_PX = 4;

/**
 * How many lines of its title a block of this height has room for: the
 * title wraps onto them and ends in an ellipsis where it runs out. Never
 * none: the shortest block still says one line.
 */
export function linesThatFit(heightPx: number): number {
  return Math.max(1, Math.floor((heightPx - BLOCK_PADDING_PX) / LINE_PX));
}
