import { createMemoryDataStore, registerDataStore, resetDataStore, getDataStore } from '@renkei/db';
import { badgeCount, badgeLabel, badgeText, readyLine } from './needs-you';
import { waitingTitles } from './waiting';

describe('the bell', () => {
  it('counts what is unread and what is waiting together', () => {
    expect(badgeCount(2, 3)).toBe(5);
    expect(badgeCount(0, 0)).toBe(0);
  });

  it('stops at 9+', () => {
    expect(badgeText(9)).toBe('9');
    expect(badgeText(10)).toBe('9+');
  });

  it('reads out what is waiting first, then what is unread', () => {
    expect(badgeLabel(1, 0)).toBe('1 unread notification');
    expect(badgeLabel(4, 2)).toBe('2 waiting for your OK, 4 unread notifications');
    expect(badgeLabel(0, 1)).toBe('1 waiting for your OK');
  });
});

describe('Home’s line for what is waiting', () => {
  it('says how many, in words a person would use', () => {
    expect(readyLine(1)).toBe('1 thing is ready for your OK');
    expect(readyLine(3)).toBe('3 things are ready for your OK');
    expect(readyLine(10)).toBe('Several things are ready for your OK');
  });
});

describe('what is waiting on a person', () => {
  beforeEach(() => registerDataStore(createMemoryDataStore()));
  afterEach(() => resetDataStore());

  it('is their undecided cards, and not one they dismissed', async () => {
    const subject = `needs-you-${Date.now()}`;
    const items = getDataStore().actionableItems;
    const card = (id: string, title: string) => ({
      id,
      source: 'test',
      kind: 'suggestion',
      title,
      summary: '',
      evidence: {},
      suggestedAction: null,
      ownerSubject: subject,
      createdBy: subject,
      createdByAgentId: null,
    });
    await items.create(card('00000000-0000-4000-8000-000000000001', 'Send the reminder'));
    await items.create(card('00000000-0000-4000-8000-000000000002', 'File the ticket'));
    await items.dismissOwn(subject, '00000000-0000-4000-8000-000000000002');
    expect(await waitingTitles(subject)).toEqual(['Send the reminder']);
    expect(await waitingTitles('somebody-else')).toEqual([]);
  });
});
