/**
 * The identity-provider record's writers agree on what they persist. The
 * first-run insert (createTenantOidcIfAbsent) and the operator's upsert
 * (setTenantOidc) take the same input; a column one of them dropped would
 * make the first configuration mean something different from every later
 * one — which is how the groups claim collected on the setup form once went
 * unrecorded until an operator re-saved the mapping.
 */

jest.mock('@renkei/crypto', () => ({
  loadKeyring: jest.fn(() => ({ ok: true, val: 'keyring' })),
  encrypt: jest.fn((value: string) => `sealed:${value}`),
  decryptBoundValue: jest.fn((value: string) => ({
    ok: true,
    val: value.replace(/^sealed:/, ''),
  })),
  aadFor: jest.fn((purpose: string) => purpose),
  AAD_PURPOSE: { oidcClientSecret: 'oidc-client-secret' },
}));

import { getDataStore } from '@renkei/db';
import { createTestDatabase, useTestDataStore, type TestDatabase } from '@renkei/db/testing';
import {
  createTenantOidcIfAbsent,
  getTenantOidc,
  setTenantOidc,
  type TenantOidc,
} from './tenant-operations';

const OIDC: TenantOidc = {
  issuer: 'https://idp.example.com',
  clientId: 'client-1',
  clientSecret: 'secret-1',
  roleClaim: 'roles',
  operatorIdpValue: 'renkei-operator',
  userIdpValue: 'renkei-user',
  groupsClaim: 'memberOf',
};

useTestDataStore();

/** The record as the registered store holds it. */
const stored = () => getDataStore().oidcConfig.get();

/** Run `body` with a database of its own registered, dropped after. */
async function onItsOwn(body: (db: TestDatabase) => Promise<void>): Promise<void> {
  const db = await createTestDatabase();
  try {
    await body(db);
  } finally {
    await db.dispose();
  }
}

describe('the identity provider record', () => {
  it('is written the same by first-run setup and by an operator', async () => {
    // Two organizations: one set up at first run, one by an operator.
    expect(await createTenantOidcIfAbsent(OIDC)).toEqual({ ok: true, val: true });
    const first = await stored();

    let insertedByOperator: Awaited<ReturnType<typeof stored>> = null;
    let replacedByOperator: Awaited<ReturnType<typeof stored>> = null;
    await onItsOwn(async () => {
      expect((await setTenantOidc(OIDC)).ok).toBe(true);
      insertedByOperator = await stored();
      // …and an operator replacing an existing record writes the same again.
      expect((await setTenantOidc(OIDC)).ok).toBe(true);
      replacedByOperator = await stored();
    });

    expect(first).toEqual(insertedByOperator);
    expect(replacedByOperator).toEqual(insertedByOperator);
    expect(first?.groupsClaim).toBe('memberOf');
    expect(first?.clientSecret).toBe('sealed:secret-1');
  });

  it('records no groups claim when the form left it empty', async () => {
    await createTenantOidcIfAbsent({ ...OIDC, groupsClaim: '' });
    expect((await stored())?.groupsClaim).toBeNull();
  });

  it('keeps the first configuration when setup races', async () => {
    expect(await createTenantOidcIfAbsent(OIDC)).toEqual({ ok: true, val: true });
    expect(await createTenantOidcIfAbsent({ ...OIDC, issuer: 'https://other.example' })).toEqual({
      ok: true,
      val: false,
    });
    const read = await getTenantOidc();
    expect(read.ok && read.val?.issuer).toBe('https://idp.example.com');
    expect(read.ok && read.val?.clientSecret).toBe('secret-1');
  });
});
