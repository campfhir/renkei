import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';

const id = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const LOGIN = { ann: id(1), bob: id(2), spare: id(3) };
const at = (minute: number) => new Date(Date.UTC(2030, 0, 1, 12, minute));

const login = (loginId: string, subject: string) => ({
  id: loginId,
  subject,
  provider: 'password',
  issuer: 'renkei',
  external_id: loginId,
  email: `${subject}@partner.test`,
  created_at: at(0),
});

const fixture = {
  logins: [login(LOGIN.ann, 'ann'), login(LOGIN.bob, 'bob'), login(LOGIN.spare, 'cy')],
  password_credentials: [
    {
      login_id: LOGIN.ann,
      username: 'ann@partner.test',
      password_hash: 'hash-ann',
      changed_at: at(0),
    },
    {
      login_id: LOGIN.bob,
      username: 'bob@partner.test',
      password_hash: 'hash-bob',
      changed_at: at(0),
      failed_count: 4,
    },
  ],
  totp_secrets: [
    {
      subject: 'ann',
      secret: 'sealed-ann',
      confirmed_at: at(1),
      last_step: '100',
      created_at: at(0),
    },
    { subject: 'bob', secret: 'sealed-bob', created_at: at(0) },
  ],
  passkeys: [
    {
      id: id(21),
      subject: 'ann',
      credential_id: 'cred-laptop',
      public_key: 'pk-laptop',
      counter: '3',
      transports: ['internal'],
      name: 'Laptop',
      created_at: at(1),
    },
    {
      id: id(22),
      subject: 'ann',
      credential_id: 'cred-phone',
      public_key: 'pk-phone',
      name: 'Phone',
      created_at: at(2),
    },
  ],
  recovery_codes: [
    { subject: 'ann', code_hash: 'h1' },
    { subject: 'ann', code_hash: 'h2' },
    { subject: 'ann', code_hash: 'h3', used_at: at(3) },
    { subject: 'bob', code_hash: 'h1' },
  ],
  sign_in_attempts: [
    {
      id: id(31),
      token_hash: 'token-ann',
      subject: 'ann',
      login_id: LOGIN.ann,
      stage: 'second-step',
      return_path: '/projects',
      expires_at: at(20),
    },
    {
      id: id(32),
      token_hash: 'token-old',
      subject: 'bob',
      login_id: LOGIN.bob,
      stage: 'enroll',
      expires_at: at(5),
    },
  ],
};

const checkFixture = {
  ...fixture,
  email_checks: [
    {
      subject: 'ann',
      email: 'ann@other.test',
      code_hash: 'code-1',
      failed_count: 2,
      created_at: at(1),
      expires_at: at(16),
    },
  ],
};

const resetFixture = {
  ...fixture,
  password_resets: [
    {
      id: id(41),
      token_hash: 'reset-ann',
      login_id: LOGIN.ann,
      created_by: 'admin',
      expires_at: at(60),
    },
    {
      id: id(42),
      token_hash: 'reset-bob',
      login_id: LOGIN.bob,
      created_by: 'admin',
      expires_at: at(60),
      used_at: at(2),
    },
  ],
};

export const passwordLoginScenarios: Scenario<DataStore>[] = [
  {
    method: 'passwordLogins.credentialByUsername',
    name: 'the credential an address is typed for, with whose it is, and an address with none',
    fixture,
    run: async (store) => [
      await store.passwordLogins.credentialByUsername('bob@partner.test'),
      await store.passwordLogins.credentialByUsername('nobody@partner.test'),
    ],
  },
  {
    method: 'passwordLogins.credentialOf',
    name: 'a person’s password, and a person who has none',
    fixture,
    run: async (store) => [
      await store.passwordLogins.credentialOf('ann'),
      await store.passwordLogins.credentialOf('cy'),
    ],
  },
  {
    method: 'passwordLogins.startEmailCheck',
    name: 'a new check takes the place of the person’s earlier one, its wrong tries forgotten',
    fixture: checkFixture,
    run: async (store) => {
      await store.passwordLogins.startEmailCheck({
        subject: 'ann',
        email: 'ann@work.test',
        codeHash: 'code-2',
        at: at(5),
        expiresAt: at(20),
      });
      await store.passwordLogins.startEmailCheck({
        subject: 'cy',
        email: 'cy@work.test',
        codeHash: 'code-3',
        at: at(5),
        expiresAt: at(20),
      });
      return [
        await store.passwordLogins.emailCheck('ann'),
        await store.passwordLogins.emailCheck('cy'),
      ];
    },
  },
  {
    method: 'passwordLogins.emailCheck',
    name: 'the check a person has waiting, and a person with none',
    fixture: checkFixture,
    run: async (store) => [
      await store.passwordLogins.emailCheck('ann'),
      await store.passwordLogins.emailCheck('bob'),
    ],
  },
  {
    method: 'passwordLogins.noteEmailCheckFailure',
    name: 'a wrong code is counted, and there is nothing to count for a person with no check',
    fixture: checkFixture,
    run: async (store) => [
      await store.passwordLogins.noteEmailCheckFailure('ann'),
      await store.passwordLogins.noteEmailCheckFailure('ann'),
      await store.passwordLogins.noteEmailCheckFailure('bob'),
    ],
  },
  {
    method: 'passwordLogins.endEmailCheck',
    name: 'a person’s check is gone',
    fixture: checkFixture,
    run: async (store) => {
      await store.passwordLogins.endEmailCheck('ann');
      return store.passwordLogins.emailCheck('ann');
    },
  },
  {
    method: 'passwordLogins.createReset',
    name: 'a new link takes the place of the login’s earlier one, and nobody else’s',
    fixture: resetFixture,
    run: async (store) => {
      await store.passwordLogins.createReset({
        id: id(43),
        tokenHash: 'reset-ann-2',
        loginId: LOGIN.ann,
        createdBy: 'admin',
        expiresAt: at(90),
      });
      return {
        old: await store.passwordLogins.reset('reset-ann'),
        fresh: await store.passwordLogins.reset('reset-ann-2'),
        bobs: (await store.passwordLogins.reset('reset-bob'))?.id,
      };
    },
  },
  {
    method: 'passwordLogins.reset',
    name: 'a link’s record with whose password it is, and no record for a token nobody made',
    fixture: resetFixture,
    run: async (store) => [
      await store.passwordLogins.reset('reset-ann'),
      await store.passwordLogins.reset('reset-bob'),
      await store.passwordLogins.reset('nobody'),
    ],
  },
  {
    method: 'passwordLogins.spendReset',
    name: 'a link is used up once',
    fixture: resetFixture,
    run: async (store) => ({
      first: await store.passwordLogins.spendReset(id(41), at(5)),
      again: await store.passwordLogins.spendReset(id(41), at(6)),
      alreadyUsed: await store.passwordLogins.spendReset(id(42), at(6)),
      row: await store.passwordLogins.reset('reset-ann'),
    }),
  },
  {
    method: 'passwordLogins.subjectsWithPassword',
    name: 'everyone who has a password, in order',
    fixture,
    run: (store) => store.passwordLogins.subjectsWithPassword(),
  },
  {
    method: 'passwordLogins.setPasswordHash',
    name: 'a new hash takes the old one’s place, and says when',
    fixture,
    run: async (store) => ({
      changed: await store.passwordLogins.setPasswordHash(LOGIN.ann, 'hash-ann-2', at(50)),
      nobody: await store.passwordLogins.setPasswordHash(LOGIN.spare, 'hash-x', at(50)),
      ann: await store.passwordLogins.credentialOf('ann'),
      bob: (await store.passwordLogins.credentialOf('bob'))?.passwordHash,
    }),
  },
  {
    method: 'passwordLogins.removeTotp',
    name: 'a person’s app is taken away, confirmed or not, and nobody else’s',
    fixture,
    run: async (store) => ({
      ann: await store.passwordLogins.removeTotp('ann'),
      again: await store.passwordLogins.removeTotp('ann'),
      annNow: await store.passwordLogins.totp('ann'),
      bobStill: (await store.passwordLogins.totp('bob'))?.secret,
    }),
  },
  {
    method: 'passwordLogins.removePasskey',
    name: 'a passkey goes only for the person whose it is',
    fixture,
    run: async (store) => ({
      notTheirs: await store.passwordLogins.removePasskey('bob', id(21)),
      theirs: await store.passwordLogins.removePasskey('ann', id(21)),
      left: (await store.passwordLogins.passkeys('ann')).map((passkey) => passkey.name),
    }),
  },
  {
    method: 'passwordLogins.clearSecondSteps',
    name: 'a person’s app, passkeys and recovery codes all go, and nobody else’s',
    fixture,
    run: async (store) => {
      await store.passwordLogins.clearSecondSteps('ann');
      return {
        app: await store.passwordLogins.totp('ann'),
        passkeys: await store.passwordLogins.passkeys('ann'),
        codes: await store.passwordLogins.recoveryCodesLeft('ann'),
        password: (await store.passwordLogins.credentialOf('ann'))?.username,
        bobsApp: (await store.passwordLogins.totp('bob'))?.secret,
        bobsCodes: await store.passwordLogins.recoveryCodesLeft('bob'),
      };
    },
  },
  {
    method: 'passwordLogins.createCredential',
    name: 'a login gets its password under a username, which is one credential’s whatever its case',
    fixture,
    run: async (store) => ({
      made: await store.passwordLogins.createCredential({
        loginId: LOGIN.spare,
        username: 'Cy@Partner.test',
        passwordHash: 'hash-cy',
      }),
      taken: await store.passwordLogins.createCredential({
        loginId: LOGIN.spare,
        username: 'ANN@partner.test',
        passwordHash: 'hash-x',
      }),
      subject: (await store.passwordLogins.credentialByUsername('CY@partner.TEST'))?.subject,
    }),
  },
  {
    method: 'passwordLogins.noteFailure',
    name: 'a wrong try is counted, and the fifth in a row locks the credential',
    fixture,
    run: async (store) => ({
      ann: await store.passwordLogins.noteFailure(LOGIN.ann, 5, at(30)),
      annLocked: (await store.passwordLogins.credentialByUsername('ann@partner.test'))?.lockedUntil,
      bob: await store.passwordLogins.noteFailure(LOGIN.bob, 5, at(30)),
      bobLocked: (await store.passwordLogins.credentialByUsername('bob@partner.test'))?.lockedUntil,
    }),
  },
  {
    method: 'passwordLogins.noteSuccess',
    name: 'a right sign-in starts the count again and ends a lock',
    fixture,
    run: async (store) => {
      await store.passwordLogins.noteFailure(LOGIN.bob, 5, at(30));
      await store.passwordLogins.noteSuccess(LOGIN.bob);
      const bob = await store.passwordLogins.credentialByUsername('bob@partner.test');
      return { failedCount: bob?.failedCount, lockedUntil: bob?.lockedUntil };
    },
  },
  {
    method: 'passwordLogins.totp',
    name: 'a confirmed app, one still being set up, and a person with none',
    fixture,
    run: async (store) => [
      await store.passwordLogins.totp('ann'),
      await store.passwordLogins.totp('bob'),
      await store.passwordLogins.totp('cy'),
    ],
  },
  {
    method: 'passwordLogins.startTotp',
    name: 'a new secret for someone with none or an unconfirmed one; a confirmed one stays',
    fixture,
    run: async (store) => ({
      cy: await store.passwordLogins.startTotp('cy', 'sealed-cy'),
      bob: await store.passwordLogins.startTotp('bob', 'sealed-bob-2'),
      ann: await store.passwordLogins.startTotp('ann', 'sealed-other'),
      secrets: [
        (await store.passwordLogins.totp('cy'))?.secret,
        (await store.passwordLogins.totp('bob'))?.secret,
        (await store.passwordLogins.totp('ann'))?.secret,
      ],
    }),
  },
  {
    method: 'passwordLogins.confirmTotp',
    name: 'an app being set up is confirmed once, at the step its code was for',
    fixture,
    run: async (store) => ({
      bob: await store.passwordLogins.confirmTotp('bob', 200, at(9)),
      again: await store.passwordLogins.confirmTotp('bob', 201, at(9)),
      nobody: await store.passwordLogins.confirmTotp('cy', 200, at(9)),
      row: await store.passwordLogins.totp('bob'),
    }),
  },
  {
    method: 'passwordLogins.spendTotpStep',
    name: 'a time step is spent once, and none before it after that; never for an unconfirmed app',
    fixture,
    run: async (store) => ({
      later: await store.passwordLogins.spendTotpStep('ann', 101),
      same: await store.passwordLogins.spendTotpStep('ann', 101),
      earlier: await store.passwordLogins.spendTotpStep('ann', 100),
      unconfirmed: await store.passwordLogins.spendTotpStep('bob', 500),
    }),
  },
  {
    method: 'passwordLogins.passkeys',
    name: 'a person’s passkeys, oldest first, and nobody’s',
    fixture,
    run: async (store) => [
      await store.passwordLogins.passkeys('ann'),
      await store.passwordLogins.passkeys('bob'),
    ],
  },
  {
    method: 'passwordLogins.addPasskey',
    name: 'a new passkey joins the person’s',
    fixture,
    run: async (store) => {
      await store.passwordLogins.addPasskey({
        id: id(23),
        subject: 'bob',
        credentialId: 'cred-key',
        publicKey: 'pk-key',
        counter: 0,
        transports: ['usb'],
        name: 'Security key',
      });
      return (await store.passwordLogins.passkeys('bob')).map((passkey) => ({
        ...passkey,
        createdAt: passkey.createdAt instanceof Date,
      }));
    },
  },
  {
    method: 'passwordLogins.touchPasskey',
    name: 'a use is noted: the counter and when',
    fixture,
    run: async (store) => {
      await store.passwordLogins.touchPasskey('cred-laptop', 4, at(40));
      return (await store.passwordLogins.passkeys('ann')).map((passkey) => [
        passkey.name,
        passkey.counter,
        passkey.lastUsedAt,
      ]);
    },
  },
  {
    method: 'passwordLogins.setRecoveryCodes',
    name: 'new codes replace a person’s old ones, and nobody else’s',
    fixture,
    run: async (store) => {
      await store.passwordLogins.setRecoveryCodes('ann', ['n1', 'n2', 'n2']);
      return {
        ann: await store.passwordLogins.recoveryCodesLeft('ann'),
        old: await store.passwordLogins.spendRecoveryCode('ann', 'h1', at(9)),
        fresh: await store.passwordLogins.spendRecoveryCode('ann', 'n1', at(9)),
        bob: await store.passwordLogins.recoveryCodesLeft('bob'),
      };
    },
  },
  {
    method: 'passwordLogins.spendRecoveryCode',
    name: 'a code is good once, for its own person',
    fixture,
    run: async (store) => ({
      first: await store.passwordLogins.spendRecoveryCode('ann', 'h2', at(9)),
      again: await store.passwordLogins.spendRecoveryCode('ann', 'h2', at(9)),
      spent: await store.passwordLogins.spendRecoveryCode('ann', 'h3', at(9)),
      someoneElses: await store.passwordLogins.spendRecoveryCode('bob', 'h2', at(9)),
    }),
  },
  {
    method: 'passwordLogins.recoveryCodesLeft',
    name: 'the unspent ones',
    fixture,
    run: async (store) => [
      await store.passwordLogins.recoveryCodesLeft('ann'),
      await store.passwordLogins.recoveryCodesLeft('cy'),
    ],
  },
  {
    method: 'passwordLogins.createAttempt',
    name: 'a new attempt is kept, and those that ran out are cleared away',
    fixture,
    run: async (store) => {
      await store.passwordLogins.createAttempt(
        {
          id: id(33),
          tokenHash: 'token-new',
          subject: 'bob',
          loginId: LOGIN.bob,
          stage: 'enroll',
          returnPath: null,
          expiresAt: at(25),
        },
        at(10)
      );
      return {
        made: await store.passwordLogins.attempt('token-new'),
        ranOut: await store.passwordLogins.attempt('token-old'),
        standing: (await store.passwordLogins.attempt('token-ann'))?.id,
      };
    },
  },
  {
    method: 'passwordLogins.attempt',
    name: 'the attempt a token names, and a token that names none',
    fixture,
    run: async (store) => [
      await store.passwordLogins.attempt('token-ann'),
      await store.passwordLogins.attempt('token-none'),
    ],
  },
  {
    method: 'passwordLogins.setAttemptChallenge',
    name: 'the challenge handed out is kept, and cleared',
    fixture,
    run: async (store) => {
      await store.passwordLogins.setAttemptChallenge(id(31), 'challenge-1');
      const kept = (await store.passwordLogins.attempt('token-ann'))?.challenge;
      await store.passwordLogins.setAttemptChallenge(id(31), null);
      return [kept, (await store.passwordLogins.attempt('token-ann'))?.challenge];
    },
  },
  {
    method: 'passwordLogins.noteAttemptFailure',
    name: 'wrong second steps are counted',
    fixture,
    run: async (store) => [
      await store.passwordLogins.noteAttemptFailure(id(31)),
      await store.passwordLogins.noteAttemptFailure(id(31)),
      await store.passwordLogins.noteAttemptFailure(id(99)),
    ],
  },
  {
    method: 'passwordLogins.deleteAttempt',
    name: 'an attempt is over',
    fixture,
    run: async (store) => {
      await store.passwordLogins.deleteAttempt(id(31));
      return await store.passwordLogins.attempt('token-ann');
    },
  },
];
