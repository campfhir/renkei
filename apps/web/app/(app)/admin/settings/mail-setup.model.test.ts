import type { MailSetup } from '@/lib/message-service/rules';
import {
  canRemoveKey,
  canSave,
  canSendTest,
  canTest,
  changed,
  init,
  keyNote,
  problem,
  reducer,
  removeKeyUrl,
  saveBody,
  testBody,
  type MailSetupAction,
} from './mail-setup.model';

const NONE: MailSetup = {
  settings: { url: '', clientId: '', from: '' },
  keySetUrl: 'https://renkei.example.test/api/auth/jwks',
  keys: [],
};
const SET: MailSetup = {
  settings: { url: 'https://mail.example.test', clientId: 'client_abc', from: '' },
  keySetUrl: NONE.keySetUrl,
  keys: [
    {
      kid: 'new',
      createdAt: '2026-02-01T00:00:00.000Z',
      signsFrom: '2026-02-01T00:00:00.000Z',
      expiresAt: '2026-05-02T00:00:00.000Z',
      signs: true,
    },
    {
      kid: 'old',
      createdAt: '2026-01-01T00:00:00.000Z',
      signsFrom: '2026-01-01T00:00:00.000Z',
      expiresAt: '2026-04-01T00:00:00.000Z',
      signs: false,
    },
  ],
};

const after = (setup: MailSetup, ...actions: MailSetupAction[]) =>
  actions.reduce(reducer, init(setup));
const typed = (field: 'url' | 'clientId' | 'from', value: string): MailSetupAction => ({
  type: 'typed',
  field,
  value,
});

describe('the mail setup', () => {
  it('Save is off until something is typed, and on once the address and client are both there', () => {
    expect(canSave(init(NONE))).toBe(false);
    const half = after(NONE, typed('url', 'https://mail.example.test'));
    expect(canSave(half)).toBe(false);
    expect(problem(half)).toBe('Enter the client ID.');
    const both = reducer(half, typed('clientId', 'client_abc'));
    expect(problem(both)).toBeNull();
    expect(canSave(both)).toBe(true);
  });

  it('says nothing is wrong before anything is typed', () => {
    expect(problem(init(NONE))).toBeNull();
    expect(problem(init(SET))).toBeNull();
  });

  it('an address that is not a web address is refused', () => {
    const state = after(NONE, typed('url', 'mail.example.test'), typed('clientId', 'c'));
    expect(problem(state)).toBe('The service address is not a URL.');
    expect(canSave(state)).toBe(false);
  });

  it('saves what was typed, trimmed, the address with no slash at its end', () => {
    const state = after(
      NONE,
      typed('url', ' https://mail.example.test/ '),
      typed('clientId', ' client_abc '),
      typed('from', ' Renkei <no-reply@example.test> ')
    );
    expect(saveBody(state)).toEqual({
      url: 'https://mail.example.test',
      clientId: 'client_abc',
      from: 'Renkei <no-reply@example.test>',
    });
  });

  it('a space or a slash more is not a change', () => {
    expect(changed(after(SET, typed('url', 'https://mail.example.test/ ')))).toBe(false);
  });

  it('clearing both the address and the client saves as no service', () => {
    const state = after(SET, typed('url', ''), typed('clientId', ''));
    expect(canSave(state)).toBe(true);
    expect(saveBody(state)).toEqual({ url: '', clientId: '', from: '' });
  });

  it('a save that is answered shows what was saved, and Save is off again', () => {
    const state = after(NONE, typed('url', 'https://mail.example.test'), typed('clientId', 'c'), {
      type: 'sent',
    });
    expect(canSave(state)).toBe(false);
    const saved = reducer(state, { type: 'loaded', setup: SET });
    expect(saved.draft).toEqual(SET.settings);
    expect(saved.keys).toHaveLength(2);
    expect(canSave(saved)).toBe(false);
  });

  it('a refused save keeps what was typed and says why', () => {
    const state = after(NONE, typed('url', 'https://mail.example.test'), typed('clientId', 'c'), {
      type: 'sent',
    });
    const refused = reducer(state, { type: 'failed', error: 'Could not save' });
    expect(refused.draft.clientId).toBe('c');
    expect(refused.error).toBe('Could not save');
    expect(canSave(refused)).toBe(true);
  });
});

describe('a test message', () => {
  it('needs a saved setup', () => {
    expect(canTest(init(NONE))).toBe(false);
    expect(after(NONE, { type: 'testOpened', to: 'ada@example.test' }).test).toBeNull();
    expect(canTest(init(SET))).toBe(true);
  });

  it('waits for a change to be saved, since it goes by what is saved', () => {
    expect(canTest(after(SET, typed('clientId', 'other')))).toBe(false);
  });

  it('opens with the address it was given, and sends it trimmed', () => {
    const state = after(SET, { type: 'testOpened', to: 'ada@example.test' });
    expect(state.test).toEqual({ to: 'ada@example.test', busy: false, result: null });
    const other = reducer(state, { type: 'testTyped', to: ' bo@example.test ' });
    expect(other.test && testBody(other.test)).toEqual({ to: 'bo@example.test' });
  });

  it('Send is off with no address and while one is on its way', () => {
    const open = after(SET, { type: 'testOpened', to: '' });
    expect(open.test && canSendTest(open.test)).toBe(false);
    const sending = after(SET, { type: 'testOpened', to: 'a@b.test' }, { type: 'testSent' });
    expect(sending.test && canSendTest(sending.test)).toBe(false);
  });

  it('shows why the service refused, and forgets it when the address changes', () => {
    const refused = after(
      SET,
      { type: 'testOpened', to: 'a@b.test' },
      { type: 'testSent' },
      { type: 'testAnswered', result: { sent: false, reason: 'invalid_client' } }
    );
    expect(refused.test?.result).toEqual({ sent: false, reason: 'invalid_client' });
    expect(reducer(refused, { type: 'testTyped', to: 'c@d.test' }).test?.result).toBeNull();
  });

  it('closing it forgets the address and the answer', () => {
    const closed = after(
      SET,
      { type: 'testOpened', to: 'a@b.test' },
      { type: 'testAnswered', result: { sent: true } },
      { type: 'testClosed' }
    );
    expect(closed.test).toBeNull();
  });
});

describe('the keys', () => {
  it('an older key can be removed; the one that signs cannot', () => {
    expect(canRemoveKey(init(SET), 'old')).toBe(true);
    expect(canRemoveKey(init(SET), 'new')).toBe(false);
    expect(removeKeyUrl('a/b')).toBe('/api/admin/message-service/keys?kid=a%2Fb');
  });

  it('a key says when it ends, or from when it signs while it is only published', () => {
    const [signing, old] = SET.keys;
    const now = new Date('2026-03-01T00:00:00Z');
    expect(keyNote(signing, now)).toEqual({ says: 'Expires', at: signing.expiresAt });
    expect(keyNote(old, now)).toEqual({ says: 'Expires', at: old.expiresAt });
    const waiting = { ...old, signsFrom: '2026-03-02T00:00:00.000Z' };
    expect(keyNote(waiting, now)).toEqual({ says: 'Signs from', at: waiting.signsFrom });
  });

  it('a new key leaves what is being typed alone', () => {
    const typing = after(SET, typed('from', 'Renkei'), { type: 'sent' });
    const made = reducer(typing, { type: 'loaded', setup: SET, keepDraft: true });
    expect(made.draft.from).toBe('Renkei');
    expect(made.busy).toBe(false);
  });
});
