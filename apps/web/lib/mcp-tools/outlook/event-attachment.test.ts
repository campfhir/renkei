/**
 * A calendar event written out as an email attachment
 * (event-attachment.ts): what is copied from the event Graph answered
 * with, and what is left behind.
 */

import { eventAttachmentName, eventItemAttachment } from './event-attachment';

const EVENT = {
  id: 'evt-1',
  webLink: 'https://outlook.example/evt-1',
  subject: 'Budget review',
  body: { contentType: 'html', content: '<p>Bring the Q3 numbers.</p>' },
  start: { dateTime: '2026-09-16T11:00:00.0000000', timeZone: 'America/Chicago' },
  end: { dateTime: '2026-09-16T11:30:00.0000000', timeZone: 'America/Chicago' },
  isAllDay: false,
  location: { displayName: 'Room 4', uniqueId: 'abc' },
  attendees: [
    {
      type: 'optional',
      status: { response: 'accepted' },
      emailAddress: { address: 'dana@example.com', name: 'Dana' },
    },
    { type: 'required', emailAddress: { name: 'No address' } },
  ],
  type: 'singleInstance',
};

describe('eventItemAttachment', () => {
  it('is an item attachment named for the event, holding the event written out again', () => {
    expect(eventItemAttachment(EVENT)).toEqual({
      '@odata.type': '#microsoft.graph.itemAttachment',
      name: 'Budget review',
      item: {
        '@odata.type': 'microsoft.graph.event',
        subject: 'Budget review',
        body: { contentType: 'HTML', content: '<p>Bring the Q3 numbers.</p>' },
        start: { dateTime: '2026-09-16T11:00:00.0000000', timeZone: 'America/Chicago' },
        end: { dateTime: '2026-09-16T11:30:00.0000000', timeZone: 'America/Chicago' },
        location: { displayName: 'Room 4' },
        attendees: [
          { type: 'optional', emailAddress: { address: 'dana@example.com', name: 'Dana' } },
        ],
      },
    });
  });

  it('leaves out what the event does not have', () => {
    const bare = eventItemAttachment({ start: EVENT.start, end: EVENT.end });
    expect(bare).toMatchObject({ name: '(no subject)' });
    expect(Object.keys(bare?.item ?? {})).toEqual(['@odata.type', 'subject', 'start', 'end']);
  });

  it('keeps an all-day event all day', () => {
    expect(eventItemAttachment({ ...EVENT, isAllDay: true })).toMatchObject({
      item: { isAllDay: true },
    });
  });

  it('repeats only when the event is the series itself', () => {
    const recurrence = { pattern: { type: 'weekly', interval: 1 }, range: { type: 'noEnd' } };
    expect(eventItemAttachment({ ...EVENT, type: 'seriesMaster', recurrence })).toMatchObject({
      item: { recurrence },
    });
    expect(
      eventItemAttachment({ ...EVENT, type: 'occurrence', recurrence })?.item
    ).not.toHaveProperty('recurrence');
  });

  it('is nothing for an answer with no start or end', () => {
    expect(eventItemAttachment({ subject: 'Broken' })).toBeNull();
  });
});

describe('eventAttachmentName', () => {
  it('is the subject, or says there is none', () => {
    expect(eventAttachmentName(EVENT)).toBe('Budget review');
    expect(eventAttachmentName({})).toBe('(no subject)');
  });
});
