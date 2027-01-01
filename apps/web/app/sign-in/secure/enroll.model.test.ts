import {
  canChoose,
  canConfirm,
  canFinish,
  codesText,
  confirmBody,
  init,
  passkeyAsk,
  reducer,
  secretToRead,
  type EnrollAction,
} from './enroll.model';

const after = (...actions: EnrollAction[]) => actions.reduce(reducer, init());
const started = { type: 'totpStarted', secret: 'ABCD', uri: 'otpauth://totp/x' } as const;
const setUp: EnrollAction = { type: 'setUp', recoveryCodes: ['aaaaa-bbbbb', 'ccccc-ddddd'] };

describe('setting a second step up', () => {
  it('starts with the choice, and takes one press at a time', () => {
    expect(init().step).toBe('choose');
    expect(canChoose(init())).toBe(true);
    expect(canChoose(after({ type: 'sent' }))).toBe(false);
  });

  it('shows the app’s secret, and confirms once six digits are typed', () => {
    const state = after({ type: 'sent' }, started);
    expect(state).toMatchObject({
      step: 'totp',
      secret: 'ABCD',
      uri: 'otpauth://totp/x',
      busy: false,
    });
    expect(secretToRead(reducer(state, { ...started, secret: 'ABCDEFGHIJ' }))).toBe('ABCD EFGH IJ');
    expect(canConfirm(state)).toBe(false);
    const typed = reducer(state, { type: 'codeChanged', code: '123 456' });
    expect(canConfirm(typed)).toBe(true);
    expect(confirmBody(typed)).toEqual({ totp: '123456' });
  });

  it('copies the setup key as an app takes it, and says it was copied', () => {
    const state = after({ ...started, secret: 'ABCDEFGH' });
    expect(state.copied).toBe(false);
    expect(state.secret).toBe('ABCDEFGH');
    expect(reducer(state, { type: 'secretCopied' }).copied).toBe(true);
    expect(after(started, { type: 'secretCopied' }, { type: 'back' }, started).copied).toBe(false);
  });

  it('keeps the secret on screen after a wrong first code, and takes another', () => {
    const state = after(
      started,
      { type: 'codeChanged', code: '123456' },
      { type: 'sent' },
      {
        type: 'refused',
        error: 'That code is not right.',
        over: false,
      }
    );
    expect(state).toMatchObject({
      step: 'totp',
      secret: 'ABCD',
      code: '',
      error: 'That code is not right.',
    });
  });

  it('goes back from the app to the choice, forgetting the secret', () => {
    expect(after(started, { type: 'back' })).toEqual(init());
  });

  it('shows the recovery codes once the step is set up, and no secret any more', () => {
    const state = after(started, { type: 'sent' }, setUp);
    expect(state).toMatchObject({ step: 'codes', secret: '', uri: '', busy: false });
    expect(codesText(state)).toBe('aaaaa-bbbbb\nccccc-ddddd');
    expect(reducer(state, { type: 'back' })).toBe(state);
  });

  it('goes on only after the person says the codes are kept', () => {
    expect(canFinish(after(setUp))).toBe(false);
    const kept = after(setUp, { type: 'keptChanged', kept: true });
    expect(canFinish(kept)).toBe(true);
    expect(canFinish(reducer(kept, { type: 'sent' }))).toBe(false);
    expect(canFinish(after({ type: 'keptChanged', kept: true }))).toBe(false);
  });

  it('asks for a passkey on this device, or on a phone that scans', () => {
    expect(passkeyAsk('here')).toEqual({});
    expect(passkeyAsk('phone')).toEqual({ device: 'phone' });
  });

  it('only goes on when a second step was set up on an earlier visit', () => {
    expect(init(true).step).toBe('ready');
    expect(canFinish(init(true))).toBe(true);
  });

  it('takes nothing more once the attempt is over', () => {
    const state = after({ type: 'sent' }, { type: 'refused', error: 'Sign in again.', over: true });
    expect(state.over).toBe(true);
    expect(canChoose(state)).toBe(false);
  });
});
