/**
 * The browser suite's database gate: the flag alone opens nothing, nor
 * does the name alone; both together do.
 */

import { e2eDatabaseActive } from './e2e';

const saved = { flag: process.env.RENKEI_E2E, url: process.env.DATABASE_URL };
afterEach(() => {
  process.env.RENKEI_E2E = saved.flag;
  process.env.DATABASE_URL = saved.url;
  if (saved.flag === undefined) delete process.env.RENKEI_E2E;
  if (saved.url === undefined) delete process.env.DATABASE_URL;
});

function given(flag: string | undefined, url: string | undefined): boolean {
  if (flag === undefined) delete process.env.RENKEI_E2E;
  else process.env.RENKEI_E2E = flag;
  if (url === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = url;
  return e2eDatabaseActive();
}

it('opens on the flag and a database named for the suite', () => {
  expect(given('1', 'postgres://u:p@127.0.0.1:54329/renkei_e2e_w0')).toBe(true);
});

it('stays shut on a deployment database, flag or not', () => {
  expect(given('1', 'postgres://u:p@db:5432/renkei')).toBe(false);
  expect(given('1', 'postgres://u:p@db:5432/prod_renkei_e2e_w0')).toBe(false);
});

it('stays shut without the flag, or with no database', () => {
  expect(given(undefined, 'postgres://u:p@127.0.0.1:54329/renkei_e2e_w0')).toBe(false);
  expect(given('true', 'postgres://u:p@127.0.0.1:54329/renkei_e2e_w0')).toBe(false);
  expect(given('1', undefined)).toBe(false);
  expect(given('1', 'not a url')).toBe(false);
});
