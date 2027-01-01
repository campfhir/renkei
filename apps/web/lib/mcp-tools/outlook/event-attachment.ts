/**
 * A calendar event as an email attachment.
 *
 * Graph attaches an Outlook item to a message as an `itemAttachment` whose
 * `item` is the item itself, written out again: there is no "attach event
 * <id>" call. So the event is read and its writable fields are copied into a
 * new event resource. The recipient opens it as a calendar item and can add
 * it to their own calendar; Exchange hands it to other mail systems as an
 * .ics file.
 *
 * Only what describes the event is copied. Its id, its links, the
 * organizer's responses and the online-meeting record belong to the
 * calendar it came from and Graph refuses or ignores them on a new item.
 */

import { isRecord, isString, recordOrNull } from '@renkei/guards';

/** How many events one email may carry. */
export const MAX_ATTACHED_EVENTS = 10;

/** The `$select` an event is read with before it is attached. */
export const EVENT_ATTACHMENT_SELECT =
  'id,subject,body,start,end,isAllDay,location,attendees,recurrence,type';

const text = (value: unknown): string => (isString(value) ? value : '');

function dateTimeOf(value: unknown): { dateTime: string; timeZone: string } | null {
  const moment = recordOrNull(value);
  const dateTime = text(moment?.dateTime);
  if (!dateTime) return null;
  return { dateTime, timeZone: text(moment?.timeZone) || 'UTC' };
}

function attendeesOf(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord).flatMap((attendee) => {
    const emailAddress = recordOrNull(attendee.emailAddress);
    const address = text(emailAddress?.address);
    if (!address) return [];
    const name = text(emailAddress?.name);
    return [
      {
        emailAddress: { address, ...(name ? { name } : {}) },
        type: text(attendee.type) || 'required',
      },
    ];
  });
}

/** The name the attachment goes by: the event's subject. */
export function eventAttachmentName(event: Record<string, unknown>): string {
  return text(event.subject) || '(no subject)';
}

/**
 * The attachment Graph is sent for an event it answered with, or null for
 * an answer with no start or end to copy.
 */
export function eventItemAttachment(
  event: Record<string, unknown>
): Record<string, unknown> | null {
  const start = dateTimeOf(event.start);
  const end = dateTimeOf(event.end);
  if (!start || !end) return null;
  const body = recordOrNull(event.body);
  const location = text(recordOrNull(event.location)?.displayName);
  const attendees = attendeesOf(event.attendees);
  // An occurrence's answer can name its series' pattern; only the series
  // itself is attached as a repeating event.
  const recurrence = event.type === 'seriesMaster' ? recordOrNull(event.recurrence) : null;
  return {
    '@odata.type': '#microsoft.graph.itemAttachment',
    name: eventAttachmentName(event),
    item: {
      '@odata.type': 'microsoft.graph.event',
      subject: text(event.subject),
      ...(text(body?.content)
        ? {
            body: {
              contentType: text(body?.contentType).toLowerCase() === 'html' ? 'HTML' : 'Text',
              content: text(body?.content),
            },
          }
        : {}),
      start,
      end,
      ...(event.isAllDay === true ? { isAllDay: true } : {}),
      ...(location ? { location: { displayName: location } } : {}),
      ...(attendees.length > 0 ? { attendees } : {}),
      ...(recurrence ? { recurrence } : {}),
    },
  };
}
