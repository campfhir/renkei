/**
 * why: server-safe on purpose. The agents list (badges) and the agent
 * overview page (trigger rows) share these, and the overview page is a server
 * component, so the builder's client-side summaries cannot be imported there.
 */

import { describeSchedule, triggerEventById, type TriggerDraft } from '@renkei/agents';

export function triggerBadge(kind: string): string {
  switch (kind) {
    case 'event':
      return 'On an event';
    case 'schedule':
      return 'Scheduled';
    case 'agent':
      return 'After a bot';
    case 'api':
      return 'Another system';
    default:
      return kind;
  }
}

export function triggerSummary(draft: TriggerDraft): string {
  switch (draft.kind) {
    case 'event':
      return triggerEventById(draft.eventId)?.label ?? draft.eventId;
    case 'schedule':
      return describeSchedule(draft);
    case 'agent':
      return 'After another bot finishes';
    case 'api':
      return 'When another system sends it something';
  }
}
