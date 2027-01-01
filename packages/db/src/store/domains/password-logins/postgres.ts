import { sql, type Kysely } from 'kysely';
import type { DB } from '../../../db.types';
import type { PasswordLoginStore } from './types';

/** An address another credential already has. */
const taken = (error: unknown) =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';

export function postgresPasswordLogins(db: () => Kysely<DB>): PasswordLoginStore {
  return {
    async credentialByUsername(username) {
      const row = await db()
        .selectFrom('password_credentials')
        .innerJoin('logins', 'logins.id', 'password_credentials.login_id')
        .selectAll('password_credentials')
        .select('logins.subject')
        .where('password_credentials.username', '=', username.toLowerCase())
        .executeTakeFirst();
      if (!row) return null;
      return {
        loginId: row.login_id,
        subject: row.subject,
        username: row.username,
        passwordHash: row.password_hash,
        changedAt: row.changed_at,
        failedCount: row.failed_count,
        lockedUntil: row.locked_until,
      };
    },
    async credentialOf(subject) {
      const row = await db()
        .selectFrom('password_credentials')
        .innerJoin('logins', 'logins.id', 'password_credentials.login_id')
        .selectAll('password_credentials')
        .select('logins.subject')
        .where('logins.subject', '=', subject)
        .orderBy('password_credentials.changed_at')
        .executeTakeFirst();
      if (!row) return null;
      return {
        loginId: row.login_id,
        subject: row.subject,
        username: row.username,
        passwordHash: row.password_hash,
        changedAt: row.changed_at,
        failedCount: row.failed_count,
        lockedUntil: row.locked_until,
      };
    },
    async subjectsWithPassword() {
      const rows = await db()
        .selectFrom('password_credentials')
        .innerJoin('logins', 'logins.id', 'password_credentials.login_id')
        .select('logins.subject')
        .distinct()
        .orderBy('logins.subject')
        .execute();
      return rows.map((row) => row.subject);
    },
    async setPasswordHash(loginId, passwordHash, at) {
      const result = await db()
        .updateTable('password_credentials')
        .set({ password_hash: passwordHash, changed_at: at })
        .where('login_id', '=', loginId)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async createCredential({ loginId, username, passwordHash }) {
      try {
        await db()
          .insertInto('password_credentials')
          .values({
            login_id: loginId,
            username: username.toLowerCase(),
            password_hash: passwordHash,
          })
          .execute();
        return true;
      } catch (error) {
        if (taken(error)) return false;
        throw error;
      }
    },
    async noteFailure(loginId, lockAfter, lockUntil) {
      const row = await db()
        .updateTable('password_credentials')
        .set({
          failed_count: sql`failed_count + 1`,
          locked_until: sql`CASE WHEN failed_count + 1 >= ${lockAfter} THEN ${lockUntil}::timestamptz ELSE locked_until END`,
        })
        .where('login_id', '=', loginId)
        .returning('failed_count')
        .executeTakeFirst();
      return row?.failed_count ?? 0;
    },
    async noteSuccess(loginId) {
      await db()
        .updateTable('password_credentials')
        .set({ failed_count: 0, locked_until: null })
        .where('login_id', '=', loginId)
        .execute();
    },

    async totp(subject) {
      const row = await db()
        .selectFrom('totp_secrets')
        .selectAll()
        .where('subject', '=', subject)
        .executeTakeFirst();
      if (!row) return null;
      return {
        subject: row.subject,
        secret: row.secret,
        confirmedAt: row.confirmed_at,
        lastStep: Number(row.last_step),
      };
    },
    async startTotp(subject, secret) {
      const result = await db()
        .insertInto('totp_secrets')
        .values({ subject, secret })
        .onConflict((oc) =>
          oc
            .column('subject')
            .doUpdateSet({ secret, last_step: 0 })
            .where('totp_secrets.confirmed_at', 'is', null)
        )
        .executeTakeFirst();
      return Number(result.numInsertedOrUpdatedRows ?? 0) > 0;
    },
    async confirmTotp(subject, step, at) {
      const result = await db()
        .updateTable('totp_secrets')
        .set({ confirmed_at: at, last_step: step })
        .where('subject', '=', subject)
        .where('confirmed_at', 'is', null)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async spendTotpStep(subject, step) {
      const result = await db()
        .updateTable('totp_secrets')
        .set({ last_step: step })
        .where('subject', '=', subject)
        .where('confirmed_at', 'is not', null)
        .where('last_step', '<', String(step))
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },

    async removeTotp(subject) {
      const result = await db()
        .deleteFrom('totp_secrets')
        .where('subject', '=', subject)
        .executeTakeFirst();
      return Number(result.numDeletedRows) > 0;
    },

    async passkeys(subject) {
      const rows = await db()
        .selectFrom('passkeys')
        .selectAll()
        .where('subject', '=', subject)
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        subject: row.subject,
        credentialId: row.credential_id,
        publicKey: row.public_key,
        counter: Number(row.counter),
        transports: row.transports,
        name: row.name,
        createdAt: row.created_at,
        lastUsedAt: row.last_used_at,
      }));
    },
    async addPasskey(passkey) {
      await db()
        .insertInto('passkeys')
        .values({
          id: passkey.id,
          subject: passkey.subject,
          credential_id: passkey.credentialId,
          public_key: passkey.publicKey,
          counter: String(passkey.counter),
          transports: passkey.transports,
          name: passkey.name,
        })
        .execute();
    },
    async removePasskey(subject, id) {
      const result = await db()
        .deleteFrom('passkeys')
        .where('subject', '=', subject)
        .where('id', '=', id)
        .executeTakeFirst();
      return Number(result.numDeletedRows) > 0;
    },
    async touchPasskey(credentialId, counter, at) {
      await db()
        .updateTable('passkeys')
        .set({ counter: String(counter), last_used_at: at })
        .where('credential_id', '=', credentialId)
        .execute();
    },

    async setRecoveryCodes(subject, codeHashes) {
      await db()
        .transaction()
        .execute(async (trx) => {
          await trx.deleteFrom('recovery_codes').where('subject', '=', subject).execute();
          if (codeHashes.length === 0) return;
          await trx
            .insertInto('recovery_codes')
            .values([...new Set(codeHashes)].map((hash) => ({ subject, code_hash: hash })))
            .execute();
        });
    },
    async spendRecoveryCode(subject, codeHash, at) {
      const result = await db()
        .updateTable('recovery_codes')
        .set({ used_at: at })
        .where('subject', '=', subject)
        .where('code_hash', '=', codeHash)
        .where('used_at', 'is', null)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async recoveryCodesLeft(subject) {
      const row = await db()
        .selectFrom('recovery_codes')
        .select((eb) => eb.fn.countAll().as('left'))
        .where('subject', '=', subject)
        .where('used_at', 'is', null)
        .executeTakeFirstOrThrow();
      return Number(row.left);
    },

    async clearSecondSteps(subject) {
      await db()
        .transaction()
        .execute(async (trx) => {
          await trx.deleteFrom('totp_secrets').where('subject', '=', subject).execute();
          await trx.deleteFrom('passkeys').where('subject', '=', subject).execute();
          await trx.deleteFrom('recovery_codes').where('subject', '=', subject).execute();
        });
    },

    async createReset(reset) {
      await db()
        .transaction()
        .execute(async (trx) => {
          await trx.deleteFrom('password_resets').where('login_id', '=', reset.loginId).execute();
          await trx
            .insertInto('password_resets')
            .values({
              id: reset.id,
              token_hash: reset.tokenHash,
              login_id: reset.loginId,
              created_by: reset.createdBy,
              expires_at: reset.expiresAt,
            })
            .execute();
        });
    },
    async reset(tokenHash) {
      const row = await db()
        .selectFrom('password_resets')
        .innerJoin('logins', 'logins.id', 'password_resets.login_id')
        .innerJoin('password_credentials', 'password_credentials.login_id', 'logins.id')
        .select([
          'password_resets.id',
          'password_resets.login_id',
          'password_resets.expires_at',
          'password_resets.used_at',
          'logins.subject',
          'password_credentials.username',
        ])
        .where('password_resets.token_hash', '=', tokenHash)
        .executeTakeFirst();
      if (!row) return null;
      return {
        id: row.id,
        loginId: row.login_id,
        subject: row.subject,
        username: row.username,
        expiresAt: row.expires_at,
        usedAt: row.used_at,
      };
    },
    async spendReset(id, at) {
      const result = await db()
        .updateTable('password_resets')
        .set({ used_at: at })
        .where('id', '=', id)
        .where('used_at', 'is', null)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },

    async startEmailCheck(check) {
      const values = {
        email: check.email,
        code_hash: check.codeHash,
        failed_count: 0,
        created_at: check.at,
        expires_at: check.expiresAt,
      };
      await db()
        .insertInto('email_checks')
        .values({ subject: check.subject, ...values })
        .onConflict((oc) => oc.column('subject').doUpdateSet(values))
        .execute();
    },
    async emailCheck(subject) {
      const row = await db()
        .selectFrom('email_checks')
        .selectAll()
        .where('subject', '=', subject)
        .executeTakeFirst();
      if (!row) return null;
      return {
        subject: row.subject,
        email: row.email,
        codeHash: row.code_hash,
        failedCount: row.failed_count,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
      };
    },
    async noteEmailCheckFailure(subject) {
      const row = await db()
        .updateTable('email_checks')
        .set((eb) => ({ failed_count: eb('failed_count', '+', 1) }))
        .where('subject', '=', subject)
        .returning('failed_count')
        .executeTakeFirst();
      return row?.failed_count ?? 0;
    },
    async endEmailCheck(subject) {
      await db().deleteFrom('email_checks').where('subject', '=', subject).execute();
    },

    async createAttempt(attempt, now) {
      await db().deleteFrom('sign_in_attempts').where('expires_at', '<', now).execute();
      await db()
        .insertInto('sign_in_attempts')
        .values({
          id: attempt.id,
          token_hash: attempt.tokenHash,
          subject: attempt.subject,
          login_id: attempt.loginId,
          stage: attempt.stage,
          return_path: attempt.returnPath,
          expires_at: attempt.expiresAt,
        })
        .execute();
    },
    async attempt(tokenHash) {
      const row = await db()
        .selectFrom('sign_in_attempts')
        .selectAll()
        .where('token_hash', '=', tokenHash)
        .executeTakeFirst();
      if (!row) return null;
      return {
        id: row.id,
        subject: row.subject,
        loginId: row.login_id,
        stage: row.stage === 'enroll' ? 'enroll' : 'second-step',
        challenge: row.challenge,
        returnPath: row.return_path,
        failedCount: row.failed_count,
        expiresAt: row.expires_at,
      };
    },
    async setAttemptChallenge(id, challenge) {
      await db().updateTable('sign_in_attempts').set({ challenge }).where('id', '=', id).execute();
    },
    async noteAttemptFailure(id) {
      const row = await db()
        .updateTable('sign_in_attempts')
        .set({ failed_count: sql`failed_count + 1` })
        .where('id', '=', id)
        .returning('failed_count')
        .executeTakeFirst();
      return row?.failed_count ?? 0;
    },
    async deleteAttempt(id) {
      await db().deleteFrom('sign_in_attempts').where('id', '=', id).execute();
    },
  };
}
