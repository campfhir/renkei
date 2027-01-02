/** The notification centre, as a person meets it: the badge, the toasts, and opening a chat. */
import {
  bringsUnreadFrom,
  centerReducer,
  chatOfPath,
  chatReadRequest,
  initialCenter,
  localNotice,
  storedIds,
  type AppNotification,
  type CenterAction,
  type CenterState,
} from './notification-center.model';

const CHAT = '00000000-0000-4000-8000-0000000000c1';
const OTHER = '00000000-0000-4000-8000-0000000000c2';

function row(id: string, over: Partial<AppNotification> = {}): AppNotification {
  return {
    id,
    kind: 'chat_reply',
    category: null,
    connector: null,
    tool: null,
    entity: null,
    headline: id,
    refUrl: `/chat/${CHAT}`,
    agentId: null,
    agentName: null,
    runId: null,
    meta: null,
    readAt: null,
    createdAt: '2026-12-23T10:00:00.000Z',
    ...over,
  };
}

const polled = (fresh: AppNotification[], pathname = '/', backlog = false): CenterAction => ({
  type: 'polled',
  unread: fresh.length,
  needsYou: 0,
  fresh,
  backlog,
  pathname,
});
const run = (actions: CenterAction[], from: CenterState = initialCenter) =>
  actions.reduce(centerReducer, from);
const toasts = (state: CenterState) => state.arrivals.map((entry) => entry.id);

it('what was there before the tab opened is the badge’s, never a toast', () => {
  const first: CenterAction = polled([row('old')], '/', true);
  // Asked twice before either answered: still backlog.
  const state = run([first, first]);
  expect(state.unread).toBe(1);
  expect(toasts(state)).toEqual([]);
});

it('what arrives afterwards is a toast, once, until dismissed', () => {
  const state = run([polled([row('a')]), polled([row('b'), row('a')])]);
  expect(toasts(state)).toEqual(['b', 'a']);
  expect(toasts(run([{ type: 'dismissed', id: 'a' }], state))).toEqual(['b']);
});

it('what the page says itself is a toast of this tab: on top, dismissed like any, never marked read', () => {
  const said = localNotice(1, 'Skipped 1 person', '2027-01-02T00:00:00.000Z');
  const state = run([polled([row('a')]), { type: 'said', notice: said }]);
  expect(toasts(state)).toEqual(['local:1', 'a']);
  expect(state.unread).toBe(run([polled([row('a')])]).unread);
  expect(storedIds(['local:1', 'a'])).toEqual(['a']);
  expect(toasts(run([{ type: 'dismissed', id: 'local:1' }], state))).toEqual(['a']);
});

it('opening a chat takes away every toast it raised, and no other chat’s', () => {
  const state = run([
    polled([
      row('reply'),
      row('merged', { kind: 'pr_merged' }),
      row('elsewhere', { refUrl: `/chat/${OTHER}` }),
      row('act', { kind: 'act', refUrl: 'https://jira.test/browse/A-1' }),
    ]),
    { type: 'pageShown', pathname: `/chat/${CHAT}` },
  ]);
  expect(toasts(state)).toEqual(['elsewhere', 'act']);
});

it('a page that is not a chat clears nothing', () => {
  const state = run([
    polled([row('deploy', { kind: 'deployment_failed', refUrl: '/code/s1' })]),
    { type: 'pageShown', pathname: '/code/s1' },
  ]);
  expect(toasts(state)).toEqual(['deploy']);
});

it('what the open chat raises is no toast, and is to be marked read', () => {
  const fresh = [row('merged', { kind: 'pr_merged' })];
  expect(toasts(run([polled(fresh, `/chat/${CHAT}`)]))).toEqual([]);
  expect(bringsUnreadFrom(fresh, `/chat/${CHAT}`)).toBe(true);
  expect(bringsUnreadFrom(fresh, `/chat/${OTHER}`)).toBe(false);
  expect(bringsUnreadFrom([row('seen', { readAt: 'now' })], `/chat/${CHAT}`)).toBe(false);
});

it('a question is no toast on the page of the run that asks it', () => {
  const asks = row('q', { kind: 'question', refUrl: null, agentId: 'a1', runId: 'r1' });
  expect(toasts(run([polled([asks], '/agents/a1/runs/r1')]))).toEqual([]);
  expect(toasts(run([polled([asks], '/agents')]))).toEqual(['q']);
});

it('knows a chat’s page from the pages beside it, and names the chat to mark read', () => {
  expect(chatOfPath(`/chat/${CHAT}`)).toBe(CHAT);
  expect(chatOfPath('/chat/artifacts')).toBeNull();
  expect(chatOfPath('/notifications')).toBeNull();
  expect(chatReadRequest(CHAT)).toEqual({ chatId: CHAT });
});
