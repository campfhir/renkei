import {
  canAddPassword,
  canChangePassword,
  canSaveNewPassword,
  newPasswordBody,
  showsSecondStep,
  canConfirmTotp,
  canRemoveLogin,
  canRemoveSecondStep,
  init,
  inFours,
  linkNotice,
  newPasswordProblem,
  passwordBody,
  reducer,
  removalUrl,
  totpBody,
  type Methods,
  type MethodsAction,
} from './sign-in-methods.model';

const EMAIL = 'ann@partner.test';
const login = (id: string, provider: string) => ({ id, provider, name: EMAIL, lastUsedAt: null });
const passkey = (id: string) => ({
  id,
  name: 'Passkey',
  createdAt: '2030-01-01',
  lastUsedAt: null,
});
const methods = (over: Partial<Methods> = {}): Methods => ({
  logins: [login('l1', 'password')],
  password: true,
  totp: true,
  passkeys: [],
  recoveryCodesLeft: 10,
  ...over,
});
const after = (start: Methods, ...actions: MethodsAction[]) => actions.reduce(reducer, init(start));

describe('how you sign in, in Preferences', () => {
  it('keeps your only login, and lets one of several go', () => {
    expect(canRemoveLogin(init(methods()))).toBe(false);
    expect(
      canRemoveLogin(init(methods({ logins: [login('l1', 'password'), login('l2', 'google')] })))
    ).toBe(true);
  });

  it('keeps the last second step while you have a password', () => {
    expect(canRemoveSecondStep(init(methods()))).toBe(false);
    expect(canRemoveSecondStep(init(methods({ totp: false, passkeys: [passkey('p1')] })))).toBe(
      false
    );
    expect(canRemoveSecondStep(init(methods({ passkeys: [passkey('p1')] })))).toBe(true);
    expect(
      canRemoveSecondStep(init(methods({ totp: false, passkeys: [passkey('p1'), passkey('p2')] })))
    ).toBe(true);
  });

  it('lets a second step go from someone with no password', () => {
    const google = methods({ logins: [login('l2', 'google')], password: false });
    expect(canRemoveSecondStep(init(google))).toBe(true);
  });

  it('sends a removal to the thing’s own address', () => {
    expect(removalUrl({ what: 'login', id: 'l2', label: 'Google' })).toBe(
      '/api/preferences/sign-in/logins/l2'
    );
    expect(removalUrl({ what: 'passkey', id: 'p1', label: 'Passkey' })).toBe(
      '/api/preferences/sign-in/passkeys/p1'
    );
    expect(removalUrl({ what: 'totp', id: '', label: 'Authenticator app' })).toBe(
      '/api/preferences/sign-in/totp'
    );
  });

  it('asks before removing, and shows what is left afterwards', () => {
    const two = methods({ passkeys: [passkey('p1')] });
    const asked = after(two, {
      type: 'removalAsked',
      removal: { what: 'passkey', id: 'p1', label: 'Passkey' },
    });
    expect(asked.dialog).toEqual({ kind: 'remove', what: 'passkey', id: 'p1', label: 'Passkey' });
    const gone = reducer(reducer(asked, { type: 'sent' }), { type: 'changed', methods: methods() });
    expect(gone).toMatchObject({ dialog: null, busy: false, methods: { passkeys: [] } });
  });

  it('closes a refused removal and says why above the cards', () => {
    const state = after(
      methods(),
      { type: 'removalAsked', removal: { what: 'totp', id: '', label: 'Authenticator app' } },
      { type: 'sent' },
      { type: 'refused', error: 'A password needs a second step. Add another one first.' }
    );
    expect(state).toMatchObject({
      dialog: null,
      busy: false,
      error: 'A password needs a second step. Add another one first.',
      methods: { totp: true },
    });
  });

  it('changes the password with the current one and a good new one typed twice', () => {
    const typed = (next: string, again: string, current = 'the old password') =>
      after(
        methods(),
        { type: 'passwordOpened' },
        { type: 'passwordTyped', field: 'current', value: current },
        { type: 'passwordTyped', field: 'next', value: next },
        { type: 'passwordTyped', field: 'again', value: again }
      );
    expect(canChangePassword(after(methods(), { type: 'passwordOpened' }), EMAIL)).toBe(false);
    expect(newPasswordProblem(typed('short', ''), EMAIL)).toBe('Use at least 12 characters.');
    expect(newPasswordProblem(typed('correct horse battery', 'correct'), EMAIL)).toBe(
      'The two passwords differ.'
    );
    expect(
      canChangePassword(typed('correct horse battery', 'correct horse battery', ''), EMAIL)
    ).toBe(false);
    const good = typed('correct horse battery', 'correct horse battery');
    expect(newPasswordProblem(good, EMAIL)).toBeNull();
    expect(canChangePassword(good, EMAIL)).toBe(true);
    expect(passwordBody(good)).toEqual({
      current: 'the old password',
      next: 'correct horse battery',
    });
  });

  it('keeps the password form open after a refusal, with why, until something is typed', () => {
    const refused = after(
      methods(),
      { type: 'passwordOpened' },
      { type: 'passwordTyped', field: 'current', value: 'wrong' },
      { type: 'sent' },
      { type: 'refused', error: 'Your current password is not right.' }
    );
    expect(refused.dialog).toMatchObject({ kind: 'password', current: 'wrong' });
    expect(refused.error).toBe('Your current password is not right.');
    expect(
      reducer(refused, { type: 'passwordTyped', field: 'current', value: 'right' }).error
    ).toBeNull();
  });

  it('offers a first password to someone who signs in another way, once they have a second step', () => {
    const google = methods({ logins: [login('l2', 'google')], password: false, totp: false });
    expect(showsSecondStep(init(google), true)).toBe(true);
    expect(showsSecondStep(init(google), false)).toBe(false);
    expect(canAddPassword(init(google), true)).toBe(false);
    const ready = init({ ...google, passkeys: [passkey('p1')] });
    expect(canAddPassword(ready, true)).toBe(true);
    expect(canAddPassword(ready, false)).toBe(false);
    expect(canAddPassword(init(methods()), true)).toBe(false);
  });

  it('a first password has a username, the account’s address to start and theirs to change', () => {
    const google = methods({ logins: [login('l2', 'google')], password: false });
    const typed = (next: string, again: string) =>
      after(
        google,
        { type: 'newPasswordOpened', username: 'ann@gmail.test' },
        { type: 'passwordTyped', field: 'next', value: next },
        { type: 'passwordTyped', field: 'again', value: again }
      );
    expect(typed('', '').dialog).toMatchObject({ kind: 'newPassword', username: 'ann@gmail.test' });
    expect(canSaveNewPassword(typed('short', 'short'))).toBe(false);
    expect(newPasswordProblem(typed('correct horse battery', 'nope'), '')).toBe(
      'The two passwords differ.'
    );
    const good = typed('correct horse battery', 'correct horse battery');
    expect(canSaveNewPassword(good)).toBe(true);
    expect(newPasswordBody(good)).toEqual({
      username: 'ann@gmail.test',
      password: 'correct horse battery',
    });
    expect(passwordBody(good)).toBeNull();

    const other = reducer(good, { type: 'usernameTyped', username: ' Ann.Lee ' });
    expect(canSaveNewPassword(other)).toBe(true);
    expect(newPasswordBody(other)).toEqual({
      username: 'Ann.Lee',
      password: 'correct horse battery',
    });

    const spaced = reducer(good, { type: 'usernameTyped', username: 'ann lee' });
    expect(canSaveNewPassword(spaced)).toBe(false);
    expect(newPasswordProblem(spaced, '')).toBe('A username has no spaces.');
    const short = reducer(good, { type: 'usernameTyped', username: 'a' });
    expect(newPasswordProblem(short, '')).toBe('Use at least 3 characters.');
    expect(canSaveNewPassword(short)).toBe(false);
  });

  it('sets an app up: the key to read or copy, then its first code', () => {
    const none = methods({ totp: false, passkeys: [passkey('p1')] });
    const started = after(
      none,
      { type: 'sent' },
      { type: 'totpStarted', secret: 'ABCDEFGH', uri: 'otpauth://x' }
    );
    expect(started.dialog).toEqual({
      kind: 'totp',
      secret: 'ABCDEFGH',
      uri: 'otpauth://x',
      code: '',
      copied: false,
    });
    expect(inFours('ABCDEFGHIJ')).toBe('ABCD EFGH IJ');
    expect(reducer(started, { type: 'secretCopied' }).dialog).toMatchObject({ copied: true });
    expect(canConfirmTotp(started)).toBe(false);
    const typed = reducer(started, { type: 'codeTyped', code: '123 456' });
    expect(canConfirmTotp(typed)).toBe(true);
    expect(totpBody(typed)).toEqual({ totp: '123456' });
  });

  it('shows new recovery codes once, in place of whatever was open', () => {
    const state = after(
      methods(),
      { type: 'sent' },
      {
        type: 'changed',
        methods: methods(),
        recoveryCodes: ['aaaaa-bbbbb'],
      }
    );
    expect(state.dialog).toEqual({ kind: 'codes', codes: ['aaaaa-bbbbb'] });
    expect(reducer(state, { type: 'closed' }).dialog).toBeNull();
  });

  it('does not close a dialog while its change is on the way', () => {
    const state = after(methods(), { type: 'passwordOpened' }, { type: 'sent' });
    expect(reducer(state, { type: 'closed' })).toBe(state);
  });

  it('says what came of linking an account', () => {
    expect(linkNotice(undefined)).toBeNull();
    expect(linkNotice('linked')).toEqual({ tone: 'success', text: 'Account linked.' });
    expect(linkNotice('taken')?.text).toBe('That account already belongs to someone else.');
    expect(linkNotice('cancelled')?.text).toBe('Nothing was linked.');
    expect(linkNotice('stale')?.tone).toBe('error');
    expect(linkNotice('anything else')?.text).toBe('The account could not be linked.');
  });
});
