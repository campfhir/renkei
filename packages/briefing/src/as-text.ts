/**
 * A briefing as plain text, for a model to read: what a chat started from
 * Home is handed beside the person's first message, so "draft my reply to
 * her" has something to stand on. Section by section, in the order Home
 * draws them, empty sections left out.
 */

import type { BriefingDocument, BriefingItem } from './document';

function itemLine(item: BriefingItem): string {
  return `- ${item.title}${item.detail ? ` (${item.detail})` : ''}${item.url ? ` ${item.url}` : ''}`;
}

function section(heading: string, lines: string[]): string[] {
  return lines.length > 0 ? [`${heading}:\n${lines.join('\n')}`] : [];
}

export function briefingAsText(briefing: BriefingDocument): string {
  const { lead } = briefing;
  const sections = [
    ...(lead
      ? [`The one thing to do first: ${lead.title}. ${lead.why}${lead.url ? ` ${lead.url}` : ''}`]
      : []),
    ...section('Waiting on them', briefing.waitingOnYou.map(itemLine)),
    ...section('They are waiting on others for', briefing.waitingOnOthers.map(itemLine)),
    ...section(
      'Their day',
      briefing.day.map((event) =>
        event.allDay
          ? `- All day: ${event.title}`
          : `- ${event.start} ${event.title}${event.minutes ? ` (${event.minutes} min)` : ''}`
      )
    ),
    ...section(
      'Counts',
      briefing.figures.map(
        (figure) =>
          `- ${figure.label}: ${figure.total}${
            figure.part !== null && figure.partLabel ? `, ${figure.part} ${figure.partLabel}` : ''
          }`
      )
    ),
    ...section('Good to know', briefing.goodToKnow.map(itemLine)),
  ];
  // Said only of something: an empty briefing has no times to place.
  if (sections.length > 0 && briefing.timeZone) {
    sections.unshift(`Times and days in it are in ${briefing.timeZone}.`);
  }
  return sections.join('\n\n');
}
