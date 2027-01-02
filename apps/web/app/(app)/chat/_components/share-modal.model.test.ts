/**
 * The sharing dialog (share-modal.model.ts), as the person sharing would
 * describe it. artifacts.spec.ts walked an artifact's share by pressing
 * ("they get use, never edit"); it keeps the dialog drawn at phone width,
 * and the rules are here.
 */

import type { GrantView } from '@/lib/chat/access';
import {
  ASKED,
  canShare,
  grantAbility,
  granteeName,
  grantRequest,
  hasRoles,
  initialShare,
  personName,
  shareIntro,
  shareReducer,
  type Person,
  type ShareAction,
  type ShareState,
} from './share-modal.model';

const priya: Person = {
  subject: 'priya',
  email: 'priya@example.test',
  displayName: 'Priya Friend',
};
const sam: Person = { subject: 'sam', email: 'sam@example.test', displayName: null };
const people = [priya, sam];

const grant = (more: Partial<GrantView> = {}): GrantView => ({
  id: 'g1',
  granteeSubject: 'priya',
  granteeName: 'Priya Friend',
  granteeEmail: 'priya@example.test',
  role: 'viewer',
  expiresAt: null,
  expired: false,
  createdAt: '2026-11-01T00:00:00.000Z',
  ...more,
});

const run = (actions: ShareAction[], from: ShareState = { ...initialShare, people }) =>
  actions.reduce(shareReducer, from);

describe('finding a person', () => {
  it('names a person by their display name, else their email', () => {
    expect(personName(priya)).toBe('Priya Friend');
    expect(personName(sam)).toBe('sam@example.test');
  });

  it('is choosing them from the directory; another choice takes its place', () => {
    const chosen = run([{ type: 'chosen', subject: 'priya' }]);
    expect(chosen.chosen).toBe(priya);
    expect(run([{ type: 'chosen', subject: 'sam' }], chosen).chosen).toBe(sam);
  });
});

describe('Share', () => {
  it('is off until someone is chosen, and while a share is in flight', () => {
    expect(canShare(initialShare)).toBe(false);
    const chosen = run([{ type: 'chosen', subject: 'priya' }]);
    expect(canShare(chosen)).toBe(true);
    expect(canShare(run([{ type: 'sent', clearsError: true }], chosen))).toBe(false);
  });

  it('an artifact or a chat is shared to use or read, never to edit, whatever the role says', () => {
    const editor = run([
      { type: 'chosen', subject: 'priya' },
      { type: 'roleChanged', role: 'editor' },
    ]);
    expect(hasRoles('artifact')).toBe(false);
    expect(hasRoles('chat')).toBe(false);
    expect(grantRequest('artifact', editor)?.role).toBe('viewer');
    expect(grantRequest('chat', editor)?.role).toBe('viewer');
    expect(hasRoles('space')).toBe(true);
    expect(grantRequest('space', editor)?.role).toBe('editor');
  });

  it('sends the person and no expiry, or the expiry as an instant', () => {
    const chosen = run([{ type: 'chosen', subject: 'priya' }]);
    expect(grantRequest('artifact', chosen)).toEqual({
      granteeSubject: 'priya',
      role: 'viewer',
      expiresAt: null,
    });
    const day = run([{ type: 'expiryDayChanged', expiresOn: '2026-12-01' }], chosen);
    expect(grantRequest('artifact', day)?.expiresAt).toBe(
      new Date('2026-12-01T23:59').toISOString()
    );
    const timed = run([{ type: 'expiryTimeChanged', expiresTime: '09:30' }], day);
    expect(grantRequest('artifact', timed)?.expiresAt).toBe(
      new Date('2026-12-01T09:30').toISOString()
    );
    expect(grantRequest('artifact', initialShare)).toBeNull();
  });

  it('clearing the day of an expiry clears its time, and the share does not end', () => {
    const cleared = run([
      { type: 'chosen', subject: 'priya' },
      { type: 'expiryDayChanged', expiresOn: '2026-12-01' },
      { type: 'expiryTimeChanged', expiresTime: '09:30' },
      { type: 'expiryDayChanged', expiresOn: '' },
    ]);
    expect(cleared.expiresTime).toBe('');
    expect(grantRequest('artifact', cleared)?.expiresAt).toBeNull();
  });

  it('a share that lands clears the form for the next person', () => {
    const shared = run([
      { type: 'chosen', subject: 'priya' },
      { type: 'expiryDayChanged', expiresOn: '2026-12-01' },
      { type: 'expiryTimeChanged', expiresTime: '09:30' },
      { type: 'sent', clearsError: true },
      { type: 'shared' },
    ]);
    expect(shared).toMatchObject({
      chosen: null,
      expiresOn: '',
      expiresTime: '',
      busy: false,
    });
  });

  it('a refused share keeps the person chosen and says why', () => {
    const refused = run([
      { type: 'chosen', subject: 'priya' },
      { type: 'sent', clearsError: true },
      { type: 'failed', error: 'You cannot share with yourself.' },
    ]);
    expect(refused.chosen).toBe(priya);
    expect(refused.error).toBe('You cannot share with yourself.');
    expect(canShare(refused)).toBe(true);
  });
});

describe('who has access', () => {
  it('is loading until the first answer, then lists the shares', () => {
    expect(initialShare.grants).toBeNull();
    expect(run([{ type: 'grantsLoaded', grants: [grant()] }]).grants).toHaveLength(1);
    expect(run([{ type: 'loadFailed', error: 'Not yours' }]).error).toBe('Not yours');
  });

  it('says a share on an artifact lets its person use it', () => {
    expect(grantAbility('artifact', grant())).toBe('use');
    expect(grantAbility('chat', grant())).toBe('view');
    expect(grantAbility('space', grant({ role: 'editor' }))).toBe('edit');
  });

  it('names the person by name, then email, then subject', () => {
    expect(granteeName(grant())).toBe('Priya Friend');
    expect(granteeName(grant({ granteeName: null }))).toBe('priya@example.test');
    expect(granteeName(grant({ granteeName: null, granteeEmail: null }))).toBe('priya');
  });

  it('a removal keeps an earlier error unless it fails itself', () => {
    const earlier = run([{ type: 'failed', error: 'Earlier' }]);
    const removing = run([{ type: 'sent', clearsError: false }], earlier);
    expect(removing.error).toBe('Earlier');
    expect(run([{ type: 'revoked', error: null }], removing)).toMatchObject({
      busy: false,
      error: 'Earlier',
    });
    expect(run([{ type: 'revoked', error: 'Gone' }], removing).error).toBe('Gone');
  });
});

describe('what sharing means', () => {
  it('an artifact says sharing lets a person use it, never change it', () => {
    expect(shareIntro('artifact')).toMatch(/Sharing lets a person use it/);
    expect(shareIntro('chat')).toMatch(/Only you can continue it/);
    expect(shareIntro('space')).toMatch(/keyed to them/);
  });
});

describe('a share the person may not hold', () => {
  const refused = () =>
    run([
      { type: 'chosen', subject: 'priya' },
      { type: 'roleChanged', role: 'editor' },
      { type: 'sent', clearsError: true },
      { type: 'failed', error: 'Their roles do not allow editing a space.', ceiling: true },
    ]);

  it('can be asked of an administrator, for that person and role', () => {
    expect(refused().askable).toEqual({ subject: 'priya', role: 'editor' });
    expect(refused().error).toBe('Their roles do not allow editing a space.');
  });

  it('is no longer on offer once someone or something else is chosen', () => {
    expect(shareReducer(refused(), { type: 'roleChanged', role: 'viewer' }).askable).toBeNull();
    expect(shareReducer(refused(), { type: 'chosen', subject: 'sam' }).askable).toBeNull();
  });

  it('any other refusal offers nothing to ask', () => {
    const state = run([
      { type: 'chosen', subject: 'priya' },
      { type: 'failed', error: 'Could not reach the server' },
    ]);
    expect(state.askable).toBeNull();
  });

  it('once asked, says so and is ready for the next person', () => {
    const asked = shareReducer(refused(), { type: 'asked' });
    expect(asked).toMatchObject({ notice: ASKED, askable: null, error: null, chosen: null });
    expect(shareReducer(asked, { type: 'sent', clearsError: true }).notice).toBeNull();
  });
});
