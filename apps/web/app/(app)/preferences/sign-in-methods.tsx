'use client';

/**
 * Preferences › Security, how you sign in: your logins with a button to
 * link another, your password, and the second step beside it. The rules
 * are sign-in-methods.model.ts's.
 */

import { useReducer } from 'react';
import {
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
} from '@simplewebauthn/browser';
import { Badge, Button, cardClass, Input, insetClass, labelClass, Notice } from '@renkei/ui';
import { Icon, ICONS } from '@/components/icons';
import Modal from '@/components/modal';
import QrCode from '@/components/qr-code';
import SignInProviderIcon from '@/components/sign-in-provider-icon';
import { sendJsonFull } from '@/lib/fetch-json';
import { isSignInProvider, PROVIDER_LABELS } from '@/lib/sign-in/providers';
import {
  canAddPassword,
  canChangePassword,
  canSaveNewPassword,
  newPasswordBody,
  showsSecondStep,
  canConfirmTotp,
  canRemoveLogin,
  canRemoveSecondStep,
  inFours,
  init,
  linkNotice,
  newPasswordProblem,
  passwordBody,
  reducer,
  removalUrl,
  totpBody,
  type Methods,
  type Removal,
} from './sign-in-methods.model';

const BASE = '/api/preferences/sign-in';
const HEADING = 'mb-3 text-sm font-semibold';
const ROW = `${insetClass()} flex items-center gap-3 p-3`;

interface Answer {
  methods?: Methods;
  recoveryCodes?: string[];
  secret?: string;
  uri?: string;
  options?: PublicKeyCredentialCreationOptionsJSON;
}

const labelOf = (provider: string): string =>
  isSignInProvider(provider) ? PROVIDER_LABELS[provider] : 'Password';

export default function SignInMethods({
  initial,
  linkable,
  passwordOffered,
  username,
  suggested,
  linked,
}: {
  initial: Methods;
  /** The providers an account of which can be linked. */
  linkable: string[];
  /** Whether the organization lets people sign in with a password. */
  passwordOffered: boolean;
  /** The username the person's password is typed with; empty when they have no password. */
  username: string;
  /** What a first password's username starts as: the account's address. */
  suggested: string;
  /** What came of a link just made, from the page's address. */
  linked: string | undefined;
}) {
  const [state, dispatch] = useReducer(reducer, initial, init);
  const { methods, dialog } = state;
  const notice = linkNotice(linked);

  /** Send a change; the answer's methods replace what is shown. */
  async function change(url: string, method: 'POST' | 'PUT' | 'DELETE', body?: unknown) {
    dispatch({ type: 'sent' });
    const sent = await sendJsonFull<Answer>(url, method, body);
    if (sent.error || !sent.data?.methods) {
      dispatch({ type: 'refused', error: sent.error ?? 'Could not save' });
      return;
    }
    dispatch({
      type: 'changed',
      methods: sent.data.methods,
      recoveryCodes: sent.data.recoveryCodes,
    });
  }

  async function startApp() {
    dispatch({ type: 'sent' });
    const sent = await sendJsonFull<Answer>(`${BASE}/totp`, 'POST', { start: true });
    if (sent.error || !sent.data?.secret || !sent.data.uri) {
      dispatch({ type: 'refused', error: sent.error ?? 'Could not start' });
      return;
    }
    dispatch({ type: 'totpStarted', secret: sent.data.secret, uri: sent.data.uri });
  }

  async function addPasskey(device: 'here' | 'phone') {
    dispatch({ type: 'sent' });
    const asked = await sendJsonFull<Answer>(`${BASE}/passkeys`, 'POST', {
      options: true,
      ...(device === 'phone' ? { device } : {}),
    });
    if (asked.error || !asked.data?.options) {
      dispatch({ type: 'refused', error: asked.error ?? 'Could not start' });
      return;
    }
    let passkey;
    try {
      passkey = await startRegistration({ optionsJSON: asked.data.options });
    } catch {
      dispatch({ type: 'refused', error: 'No passkey was made.' });
      return;
    }
    await change(`${BASE}/passkeys`, 'POST', {
      passkey,
      name: device === 'phone' ? 'Phone' : 'Passkey',
    });
  }

  const remove = (removal: Removal) => dispatch({ type: 'removalAsked', removal });
  const dialogError = state.error && dialog && (
    <p role="alert" className="text-sm text-red-700 dark:text-red-400">
      {state.error}
    </p>
  );
  const close = () => dispatch({ type: 'closed' });

  return (
    <>
      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
      {state.error && !dialog && <Notice tone="error">{state.error}</Notice>}

      <section className={cardClass()} aria-labelledby="sign-in-methods">
        <h3 id="sign-in-methods" className={HEADING}>
          Sign-in methods
        </h3>
        <ul className="space-y-2">
          {methods.logins.map((login) => (
            <li key={login.id} className={ROW} data-testid={`login-${login.provider}`}>
              {isSignInProvider(login.provider) ? (
                <SignInProviderIcon provider={login.provider} />
              ) : (
                <Icon path={ICONS.lock} className="h-5 w-5" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{labelOf(login.provider)}</span>
                {login.name && (
                  <span className="block truncate text-sm text-gray-500">{login.name}</span>
                )}
              </span>
              {login.provider === 'password' && (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={state.busy}
                  onClick={() => dispatch({ type: 'passwordOpened' })}
                >
                  Change
                </Button>
              )}
              <Button
                variant="danger"
                size="sm"
                disabled={state.busy || !canRemoveLogin(state)}
                onClick={() =>
                  remove({ what: 'login', id: login.id, label: labelOf(login.provider) })
                }
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
        {(linkable.length > 0 || canAddPassword(state, passwordOffered)) && (
          <div className="mt-3 flex flex-wrap gap-2">
            {canAddPassword(state, passwordOffered) && (
              <Button
                variant="secondary"
                size="sm"
                disabled={state.busy}
                onClick={() => dispatch({ type: 'newPasswordOpened', username: suggested })}
              >
                Add password
              </Button>
            )}
            {linkable.map((provider) => (
              <form key={provider} method="post" action="/api/auth/link">
                <input type="hidden" name="provider" value={provider} />
                <Button
                  type="submit"
                  variant="secondary"
                  size="sm"
                  className="flex items-center gap-2"
                >
                  {isSignInProvider(provider) && (
                    <SignInProviderIcon provider={provider} className="h-4 w-4" />
                  )}
                  Link {labelOf(provider)}
                </Button>
              </form>
            ))}
          </div>
        )}
      </section>

      {showsSecondStep(state, passwordOffered) && (
        <section className={cardClass()} aria-labelledby="second-step">
          <h3 id="second-step" className={HEADING}>
            Second step
          </h3>
          <ul className="space-y-2">
            <li className={ROW} data-testid="second-step-totp">
              <span className="flex-1 font-medium">Authenticator app</span>
              {methods.totp ? (
                <>
                  <Badge tone="green">On</Badge>
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={state.busy || !canRemoveSecondStep(state)}
                    onClick={() => remove({ what: 'totp', id: '', label: 'Authenticator app' })}
                  >
                    Remove
                  </Button>
                </>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={state.busy}
                  onClick={() => void startApp()}
                >
                  Set up
                </Button>
              )}
            </li>
            {methods.passkeys.map((passkey) => (
              <li key={passkey.id} className={ROW} data-testid="second-step-passkey">
                <span className="flex-1 font-medium">{passkey.name}</span>
                <Badge tone="neutral">Passkey</Badge>
                <Button
                  variant="danger"
                  size="sm"
                  disabled={state.busy || !canRemoveSecondStep(state)}
                  onClick={() => remove({ what: 'passkey', id: passkey.id, label: passkey.name })}
                >
                  Remove
                </Button>
              </li>
            ))}
            <li className={ROW} data-testid="second-step-codes">
              <span className="flex-1 font-medium">Recovery codes</span>
              <span className="text-sm text-gray-500">{methods.recoveryCodesLeft} left</span>
              <Button
                variant="secondary"
                size="sm"
                disabled={state.busy}
                onClick={() => void change(`${BASE}/recovery-codes`, 'POST')}
              >
                New codes
              </Button>
            </li>
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={state.busy}
              onClick={() => void addPasskey('here')}
            >
              Add passkey
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={state.busy}
              onClick={() => void addPasskey('phone')}
            >
              Add passkey on a phone
            </Button>
          </div>
        </section>
      )}

      {dialog?.kind === 'remove' && (
        <Modal title={`Remove ${dialog.label}?`} size="sm" onClose={close}>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" disabled={state.busy} onClick={close}>
              Cancel
            </Button>
            <Button
              variant="dangerSolid"
              disabled={state.busy}
              onClick={() => void change(removalUrl(dialog), 'DELETE')}
            >
              Remove
            </Button>
          </div>
        </Modal>
      )}

      {dialog?.kind === 'password' && (
        <Modal title="Change password" size="sm" onClose={close}>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (canChangePassword(state, username)) {
                void change(`${BASE}/password`, 'POST', passwordBody(state));
              }
            }}
          >
            <input type="text" autoComplete="username" value={username} readOnly hidden />
            {(
              [
                ['current', 'Current password', 'current-password'],
                ['next', 'New password', 'new-password'],
                ['again', 'New password again', 'new-password'],
              ] as const
            ).map(([field, label, autoComplete]) => (
              <div key={field}>
                <label className={labelClass} htmlFor={`password-${field}`}>
                  {label}
                </label>
                <Input
                  id={`password-${field}`}
                  type="password"
                  className="w-full"
                  autoComplete={autoComplete}
                  value={dialog[field]}
                  onChange={(event) =>
                    dispatch({ type: 'passwordTyped', field, value: event.target.value })
                  }
                />
              </div>
            ))}
            {dialogError || (
              <p role="alert" className="text-sm text-red-700 empty:hidden dark:text-red-400">
                {newPasswordProblem(state, username)}
              </p>
            )}
            <div className="flex justify-end">
              <Button type="submit" disabled={!canChangePassword(state, username)}>
                Change
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {dialog?.kind === 'newPassword' && (
        <Modal title="Add password" size="sm" onClose={close}>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (canSaveNewPassword(state)) {
                void change(`${BASE}/password`, 'PUT', newPasswordBody(state));
              }
            }}
          >
            <div>
              <label className={labelClass} htmlFor="new-password-username">
                Username
              </label>
              <Input
                id="new-password-username"
                className="w-full"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                value={dialog.username}
                onChange={(event) =>
                  dispatch({ type: 'usernameTyped', username: event.target.value })
                }
              />
            </div>
            {(
              [
                ['next', 'Password'],
                ['again', 'Password again'],
              ] as const
            ).map(([field, label]) => (
              <div key={field}>
                <label className={labelClass} htmlFor={`new-password-${field}`}>
                  {label}
                </label>
                <Input
                  id={`new-password-${field}`}
                  type="password"
                  className="w-full"
                  autoComplete="new-password"
                  value={dialog[field]}
                  onChange={(event) =>
                    dispatch({ type: 'passwordTyped', field, value: event.target.value })
                  }
                />
              </div>
            ))}
            {dialogError || (
              <p role="alert" className="text-sm text-red-700 empty:hidden dark:text-red-400">
                {newPasswordProblem(state, username)}
              </p>
            )}
            <div className="flex justify-end">
              <Button type="submit" disabled={!canSaveNewPassword(state)}>
                Add
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {dialog?.kind === 'totp' && (
        <Modal title="Authenticator app" size="sm" onClose={close}>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (canConfirmTotp(state)) void change(`${BASE}/totp`, 'POST', totpBody(state));
            }}
          >
            <QrCode
              text={dialog.uri}
              label="Scan with your authenticator app"
              className="mx-auto h-44 w-44"
            />
            <div>
              <span className={labelClass}>Setup key</span>
              <div className={`${insetClass()} flex items-center gap-3 p-3`}>
                <code
                  className="min-w-0 flex-1 break-all font-mono text-sm"
                  data-testid="totp-secret"
                >
                  {inFours(dialog.secret)}
                </code>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    void navigator.clipboard.writeText(dialog.secret);
                    dispatch({ type: 'secretCopied' });
                  }}
                >
                  {dialog.copied ? 'Copied' : 'Copy'}
                </Button>
              </div>
            </div>
            <div>
              <label className={labelClass} htmlFor="methods-totp-code">
                Code
              </label>
              <Input
                id="methods-totp-code"
                className="w-full font-mono"
                autoComplete="one-time-code"
                inputMode="numeric"
                value={dialog.code}
                onChange={(event) => dispatch({ type: 'codeTyped', code: event.target.value })}
              />
            </div>
            {dialogError}
            <div className="flex justify-end">
              <Button type="submit" disabled={!canConfirmTotp(state)}>
                Confirm
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {dialog?.kind === 'codes' && (
        <Modal title="Recovery codes" size="sm" onClose={close}>
          <ul
            className={`${insetClass()} grid grid-cols-2 gap-x-4 gap-y-1 p-3 font-mono text-sm`}
            data-testid="recovery-codes"
          >
            {dialog.codes.map((code) => (
              <li key={code}>{code}</li>
            ))}
          </ul>
          <div className="mt-4 flex justify-between gap-2">
            <Button
              variant="secondary"
              onClick={() => void navigator.clipboard.writeText(dialog.codes.join('\n'))}
            >
              Copy
            </Button>
            <Button onClick={close}>Done</Button>
          </div>
        </Modal>
      )}
    </>
  );
}
