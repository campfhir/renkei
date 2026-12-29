/**
 * Who is told of what people report: a problem at once, to the
 * administrators who have not switched that off; ratings never one each,
 * only as an hourly count, and only to those who asked.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { NOTIFICATIONS_KEY } from '@renkei/user-prefs';
import { issueHeadline, notifyAdminsOfIssue, ratingsHeadline, sendRatingsDigest } from './reports';

const NOW = new Date('2026-06-01T12:00:00.000Z');
const LATER = new Date('2030-01-01T00:00:00.000Z');
const CHAT = '00000000-0000-4000-8000-00000000c001';
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000);

async function signedIn(subject: string, roles: string[]): Promise<void> {
  await getDataStore().sessions.create({ id: randomUUID(), subject, roles, expiresAt: LATER });
}

async function wants(subject: string, prefs: Record<string, boolean>): Promise<void> {
  await getDataStore().userPreferences.set(subject, NOTIFICATIONS_KEY, prefs);
}

async function headlines(subject: string): Promise<string[]> {
  const rows = await getDataStore().notifications.list(subject, { limit: 20 });
  return rows.map((row) => row.headline);
}

async function rate(subject: string, turnKey: string, rating: 'up' | 'down', now: Date) {
  await getDataStore().reports.rate({
    subject,
    chatId: CHAT,
    turnKey,
    rating,
    comment: null,
    model: null,
    details: {},
    now,
  });
}

describe('what the headlines say', () => {
  it('names who reported a problem', () => {
    expect(issueHeadline('Ada Lovelace')).toBe('Ada Lovelace reported a problem');
  });

  it('counts the ratings, down first, and says nothing of none', () => {
    expect(ratingsHeadline({ up: 2, down: 5 })).toBe('7 chat replies were rated: 5 down, 2 up');
    expect(ratingsHeadline({ up: 1, down: 0 })).toBe('1 chat reply was rated: 1 up');
    expect(ratingsHeadline({ up: 0, down: 0 })).toBeNull();
  });
});

describe('telling administrators', () => {
  useTestDataStore();

  beforeEach(async () => {
    await signedIn('admin-a', ['renkei-user', 'renkei-operator']);
    await signedIn('admin-b', ['renkei-operator']);
    await signedIn('member', ['renkei-user']);
  });

  it('a reported problem reaches every administrator who has not switched it off, and nobody else', async () => {
    await wants('admin-b', { reportIssues: false });
    const told = await notifyAdminsOfIssue({
      reportId: 'r-1',
      reporterSubject: 'member',
      reporterName: 'Ada',
      now: NOW,
    });
    expect(told).toEqual(['admin-a']);
    expect(await headlines('admin-a')).toEqual(['Ada reported a problem']);
    expect(await headlines('admin-b')).toEqual([]);
    expect(await headlines('member')).toEqual([]);
  });

  it('an administrator is not told of their own report', async () => {
    const told = await notifyAdminsOfIssue({
      reportId: 'r-2',
      reporterSubject: 'admin-a',
      reporterName: 'Admin A',
      now: NOW,
    });
    expect(told).toEqual(['admin-b']);
  });

  it('ratings are off until asked for', async () => {
    await rate('member', 't-1', 'down', NOW);
    const digest = await sendRatingsDigest(minutes(1));
    expect(digest).toEqual({ up: 0, down: 1, told: [] });
    expect(await headlines('admin-a')).toEqual([]);
  });

  it('ratings arrive as one count, and not again within the hour', async () => {
    await wants('admin-a', { reportRatings: true });
    await rate('member', 't-1', 'down', NOW);
    await rate('member', 't-2', 'down', NOW);
    await rate('admin-b', 't-1', 'up', NOW);
    expect((await sendRatingsDigest(minutes(1))).told).toEqual(['admin-a']);
    expect(await headlines('admin-a')).toEqual(['3 chat replies were rated: 2 down, 1 up']);

    // More gather inside the hour: nothing is sent until it is up.
    await rate('member', 't-3', 'down', minutes(10));
    expect(await sendRatingsDigest(minutes(30))).toEqual({ up: 0, down: 0, told: [] });
    expect(await headlines('admin-a')).toHaveLength(1);

    expect((await sendRatingsDigest(minutes(62))).told).toEqual(['admin-a']);
    expect(await headlines('admin-a')).toContain('1 chat reply was rated: 1 down');
  });

  it('nothing rated, nothing sent', async () => {
    await wants('admin-a', { reportRatings: true });
    expect(await sendRatingsDigest(NOW)).toEqual({ up: 0, down: 0, told: [] });
    expect(await headlines('admin-a')).toEqual([]);
  });
});
