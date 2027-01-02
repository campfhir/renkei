import {
  init,
  reducer,
  standingLabel,
  standingOffered,
  standingUrl,
  stopWebhooksOffered,
  stoppedText,
  stopWebhooksUrl,
} from './standing-buttons.model';

describe('deactivating and reactivating a person', () => {
  it('is not offered on yourself', () => {
    expect(standingOffered('ada', 'ada')).toBe(false);
    expect(standingOffered('bo', 'ada')).toBe(true);
  });

  it('goes to deactivate for someone active and reactivate for someone deactivated', () => {
    expect(standingUrl('a b', false)).toBe('/api/admin/access/a%20b/deactivate');
    expect(standingUrl('a b', true)).toBe('/api/admin/access/a%20b/reactivate');
    expect(standingLabel(false, false)).toBe('Deactivate');
    expect(standingLabel(true, false)).toBe('Reactivate');
    expect(standingLabel(false, true)).toBe('Deactivating…');
  });

  it('a refused press says why and can be pressed again', () => {
    const state = reducer(reducer(init(), { type: 'sent' }), {
      type: 'refused',
      error: 'You cannot deactivate yourself.',
    });
    expect(state).toEqual({ busy: false, done: null, error: 'You cannot deactivate yourself.' });
  });
});

describe('stopping a person’s webhooks', () => {
  it('is offered only while they can sign in and their webhooks are kept', () => {
    expect(stopWebhooksOffered({ deactivated: false, webhooksStopped: false })).toBe(true);
    expect(stopWebhooksOffered({ deactivated: false, webhooksStopped: true })).toBe(false);
    expect(stopWebhooksOffered({ deactivated: true, webhooksStopped: true })).toBe(false);
  });

  it('says what was dropped', () => {
    expect(stopWebhooksUrl('bo')).toBe('/api/admin/access/bo/stop-webhooks');
    expect(stoppedText({ subscriptions: 0 })).toBe('Webhooks stopped');
    expect(stoppedText({ subscriptions: 1 })).toBe('Webhooks stopped: 1 subscription dropped');
    expect(stoppedText({ subscriptions: 3 })).toBe('Webhooks stopped: 3 subscriptions dropped');
    expect(stoppedText({ subscriptions: 1, webex: 1 })).toBe(
      'Webhooks stopped: 1 subscription dropped, WebEx webhook deleted'
    );
    // WebEx could not be reached for theirs: it is stopped at the door instead.
    expect(stoppedText({ subscriptions: 0, leftAtWebex: true })).toBe(
      'Webhooks stopped: WebEx deliveries refused'
    );
  });

  it('a press that worked says so until the page is read again', () => {
    const state = reducer(reducer(init(), { type: 'sent' }), {
      type: 'done',
      text: 'Webhooks stopped',
    });
    expect(state).toEqual({ busy: false, done: 'Webhooks stopped', error: null });
  });
});
