import {
  canConfirm,
  canSendCode,
  canVerify,
  confirmBody,
  init,
  reducer,
  sendBody,
  type EmailAction,
  type EmailStatus,
} from './email-card.model';

const status = (over: Partial<EmailStatus> = {}): EmailStatus => ({
  email: 'ann@gmail.test',
  verified: false,
  canSend: true,
  ...over,
});
const after = (start: EmailStatus, ...actions: EmailAction[]) =>
  actions.reduce(reducer, init(start));

describe('your email, in Preferences', () => {
  it('offers Verify for an unverified address, where a code can be mailed', () => {
    expect(canVerify(init(status()))).toBe(true);
    expect(canVerify(init(status({ verified: true })))).toBe(false);
    expect(canVerify(init(status({ canSend: false })))).toBe(false);
  });

  it('starts with the account’s address, which is theirs to change', () => {
    const opened = after(status(), { type: 'opened' });
    expect(opened.step).toEqual({ kind: 'address', email: 'ann@gmail.test' });
    expect(canSendCode(opened)).toBe(true);
    const other = reducer(opened, { type: 'emailTyped', email: ' ann@work.test ' });
    expect(sendBody(other)).toEqual({ email: 'ann@work.test' });
    expect(canSendCode(reducer(opened, { type: 'emailTyped', email: 'not an address' }))).toBe(
      false
    );
  });

  it('asks for the six digits once a code is mailed, and sends them without spaces', () => {
    const sent = after(status(), { type: 'opened' }, { type: 'sending' }, { type: 'sent' });
    expect(sent).toMatchObject({
      busy: false,
      step: { kind: 'code', email: 'ann@gmail.test', code: '' },
    });
    expect(canConfirm(sent)).toBe(false);
    const typed = reducer(sent, { type: 'codeTyped', code: '123 456' });
    expect(canConfirm(typed)).toBe(true);
    expect(confirmBody(typed)).toEqual({ code: '123456' });
  });

  it('shows the address as verified once the code is right, and closes', () => {
    const verified = after(
      status(),
      { type: 'opened' },
      { type: 'sent' },
      { type: 'verified', status: status({ email: 'ann@work.test', verified: true }) }
    );
    expect(verified).toEqual({
      status: { email: 'ann@work.test', verified: true, canSend: true },
      step: null,
      busy: false,
      error: null,
    });
  });

  it('keeps the step open on a refusal, with why, until something is typed', () => {
    const refused = after(
      status(),
      { type: 'opened' },
      { type: 'sent' },
      { type: 'codeTyped', code: '000000' },
      { type: 'sending' },
      { type: 'refused', error: 'That code is not right.' }
    );
    expect(refused).toMatchObject({
      busy: false,
      error: 'That code is not right.',
      step: { kind: 'code' },
    });
    expect(reducer(refused, { type: 'codeTyped', code: '1' }).error).toBeNull();
  });

  it('goes back to the address to mail a code somewhere else', () => {
    const back = after(status(), { type: 'opened' }, { type: 'sent' }, { type: 'backToAddress' });
    expect(back.step).toEqual({ kind: 'address', email: 'ann@gmail.test' });
  });

  it('does not close while a request is on the way', () => {
    const busy = after(status(), { type: 'opened' }, { type: 'sending' });
    expect(reducer(busy, { type: 'closed' })).toBe(busy);
    expect(after(status(), { type: 'opened' }, { type: 'closed' }).step).toBeNull();
  });
});
