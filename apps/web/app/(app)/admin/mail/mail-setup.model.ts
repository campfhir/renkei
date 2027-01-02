/**
 * The mail setup on Organization › Mail: where the organization's message
 * service is and who the app is to it, the keys the app signs with, and
 * a test message. Save is for what was typed; a key and a test act at
 * once. A test goes by what is saved, so it waits for a change to be
 * saved first.
 */

import {
  configured,
  settingsProblem,
  tidied,
  type MailSetup,
  type MessageServiceSettings,
} from '@/lib/message-service/rules';

export type Field = keyof MessageServiceSettings;

export type TestResult = { sent: true } | { sent: false; reason: string };

export interface TestDialog {
  to: string;
  busy: boolean;
  result: TestResult | null;
}

export interface MailSetupState {
  saved: MessageServiceSettings;
  draft: MessageServiceSettings;
  keySetUrl: string;
  keys: MailSetup['keys'];
  busy: boolean;
  error: string | null;
  copied: boolean;
  test: TestDialog | null;
}

export type MailSetupAction =
  | { type: 'typed'; field: Field; value: string }
  | { type: 'sent' }
  | { type: 'failed'; error: string }
  /** The server's answer to a save or to a key made or removed: the setup as it now is. */
  | { type: 'loaded'; setup: MailSetup; keepDraft?: boolean }
  | { type: 'copied' }
  | { type: 'testOpened'; to: string }
  | { type: 'testTyped'; to: string }
  | { type: 'testSent' }
  | { type: 'testAnswered'; result: TestResult }
  | { type: 'testClosed' };

export const init = (setup: MailSetup): MailSetupState => ({
  saved: setup.settings,
  draft: setup.settings,
  keySetUrl: setup.keySetUrl,
  keys: setup.keys,
  busy: false,
  error: null,
  copied: false,
  test: null,
});

export function reducer(state: MailSetupState, action: MailSetupAction): MailSetupState {
  switch (action.type) {
    case 'typed':
      return { ...state, draft: { ...state.draft, [action.field]: action.value }, error: null };
    case 'sent':
      return { ...state, busy: true, error: null };
    case 'failed':
      return { ...state, busy: false, error: action.error };
    case 'loaded':
      return {
        ...state,
        saved: action.setup.settings,
        // A key made or removed leaves what is being typed alone.
        draft: action.keepDraft ? state.draft : action.setup.settings,
        keySetUrl: action.setup.keySetUrl,
        keys: action.setup.keys,
        busy: false,
        error: null,
      };
    case 'copied':
      return { ...state, copied: true };
    case 'testOpened':
      return canTest(state)
        ? { ...state, test: { to: action.to, busy: false, result: null } }
        : state;
    case 'testTyped':
      return state.test
        ? { ...state, test: { ...state.test, to: action.to, result: null } }
        : state;
    case 'testSent':
      return state.test ? { ...state, test: { ...state.test, busy: true, result: null } } : state;
    case 'testAnswered':
      return state.test
        ? { ...state, test: { ...state.test, busy: false, result: action.result } }
        : state;
    case 'testClosed':
      return { ...state, test: null };
  }
}

export function changed(state: MailSetupState): boolean {
  const [draft, saved] = [tidied(state.draft), tidied(state.saved)];
  return draft.url !== saved.url || draft.clientId !== saved.clientId || draft.from !== saved.from;
}

/** What is wrong with what was typed, said only once something was. */
export const problem = (state: MailSetupState): string | null =>
  changed(state) ? settingsProblem(state.draft) : null;

export const canSave = (state: MailSetupState): boolean =>
  !state.busy && changed(state) && settingsProblem(state.draft) === null;

export const saveBody = (state: MailSetupState): MessageServiceSettings => tidied(state.draft);

/** A test goes through the saved setup: there must be one, with nothing typed over it. */
export const canTest = (state: MailSetupState): boolean =>
  !state.busy && configured(state.saved) && !changed(state);

export const canSendTest = (test: TestDialog): boolean => !test.busy && test.to.trim() !== '';

export const testBody = (test: TestDialog) => ({ to: test.to.trim() });

/** Any key but the one that signs can go; that one stays until a newer one is made. */
export const canRemoveKey = (state: MailSetupState, kid: string): boolean =>
  !state.busy && state.keys.some((key) => key.kid === kid && !key.signs);

export const removeKeyUrl = (kid: string): string =>
  `/api/admin/message-service/keys?kid=${encodeURIComponent(kid)}`;

/**
 * What a key's row says beside it: when it ends, or, for one made to
 * follow another and still only published, from when it signs.
 */
export function keyNote(
  key: MailSetup['keys'][number],
  now: Date
): { says: 'Expires' | 'Signs from'; at: string } {
  return new Date(key.signsFrom).getTime() > now.getTime()
    ? { says: 'Signs from', at: key.signsFrom }
    : { says: 'Expires', at: key.expiresAt };
}
