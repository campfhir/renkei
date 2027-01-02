import {
  canSave,
  init,
  reducer,
  saveBody,
  type ListedProvider,
  type ProvidersAction,
} from './sign-in-providers.model';

const listed = (over: Partial<ListedProvider> = {}): ListedProvider => ({
  provider: 'google',
  label: 'Google',
  callbackUrl: 'https://renkei.example.test/api/auth/sign-in/google/callback',
  registered: false,
  clientId: '',
  enabled: false,
  ...over,
});

const after = (rows: ListedProvider[], ...actions: ProvidersAction[]) =>
  actions.reduce(reducer, init(rows));
const google = (state: ReturnType<typeof init>) => state.find((row) => row.provider === 'google')!;

describe('Organization › Sign-in: the sign-in providers beside the organization’s own', () => {
  it('a provider not yet registered cannot be saved until it has a client id and a secret', () => {
    expect(canSave(google(after([listed()])))).toBe(false);
    const withId = after([listed()], {
      type: 'clientIdChanged',
      provider: 'google',
      clientId: 'g-client',
    });
    expect(canSave(google(withId))).toBe(false);
    const withBoth = reducer(withId, {
      type: 'clientSecretChanged',
      provider: 'google',
      clientSecret: 's3cret',
    });
    expect(canSave(google(withBoth))).toBe(true);
  });

  it('Save sends the secret that was typed, and the switch as it stands', () => {
    const state = after(
      [listed()],
      { type: 'clientIdChanged', provider: 'google', clientId: ' g-client ' },
      { type: 'clientSecretChanged', provider: 'google', clientSecret: 's3cret' },
      { type: 'switched', provider: 'google', enabled: true }
    );
    expect(saveBody(google(state))).toEqual({
      provider: 'google',
      clientId: 'g-client',
      clientSecret: 's3cret',
      enabled: true,
    });
  });

  it('a registered provider is switched off without its secret being typed again', () => {
    const state = after([listed({ registered: true, clientId: 'g-client', enabled: true })], {
      type: 'switched',
      provider: 'google',
      enabled: false,
    });
    expect(canSave(google(state))).toBe(true);
    expect(saveBody(google(state))).toEqual({
      provider: 'google',
      clientId: 'g-client',
      enabled: false,
    });
  });

  it('a row nobody changed has nothing to save', () => {
    expect(canSave(google(after([listed({ registered: true, clientId: 'g-client' })])))).toBe(
      false
    );
  });

  it('a save clears the secret from the page and leaves the row registered', () => {
    const state = after(
      [listed()],
      { type: 'clientIdChanged', provider: 'google', clientId: 'g-client' },
      { type: 'clientSecretChanged', provider: 'google', clientSecret: 's3cret' },
      { type: 'sent', provider: 'google' },
      { type: 'saved', provider: 'google' }
    );
    expect(google(state)).toMatchObject({
      registered: true,
      clientSecret: '',
      busy: false,
      saved: true,
    });
    expect(canSave(google(state))).toBe(false);
  });

  it('a refused save keeps what was typed and says why', () => {
    const state = after(
      [listed()],
      { type: 'clientIdChanged', provider: 'google', clientId: 'g-client' },
      { type: 'clientSecretChanged', provider: 'google', clientSecret: 's3cret' },
      { type: 'sent', provider: 'google' },
      {
        type: 'failed',
        provider: 'google',
        error: 'Changing a sign-in provider needs a recent sign-in.',
      }
    );
    expect(google(state)).toMatchObject({
      clientId: 'g-client',
      clientSecret: 's3cret',
      busy: false,
      error: 'Changing a sign-in provider needs a recent sign-in.',
    });
    expect(canSave(google(state))).toBe(true);
  });

  it('nothing can be pressed twice while a save is on its way', () => {
    const state = after(
      [listed({ registered: true, clientId: 'g-client' })],
      { type: 'switched', provider: 'google', enabled: true },
      { type: 'sent', provider: 'google' }
    );
    expect(canSave(google(state))).toBe(false);
  });

  it('a removed provider is an empty row again, switched off', () => {
    const state = after([listed({ registered: true, clientId: 'g-client', enabled: true })], {
      type: 'removed',
      provider: 'google',
    });
    expect(google(state)).toMatchObject({ registered: false, clientId: '', enabled: false });
  });

  it('one row’s changes leave the others alone', () => {
    const state = after(
      [listed(), listed({ provider: 'github', label: 'GitHub', registered: true, clientId: 'gh' })],
      { type: 'clientIdChanged', provider: 'google', clientId: 'g-client' }
    );
    expect(state.find((row) => row.provider === 'github')).toMatchObject({
      clientId: 'gh',
      saved: true,
    });
  });
});
