/**
 * A data store that answers only what the test gives it. For a test whose
 * subject reads a session or two and is not about persistence: no
 * database, no rows to set up, and a call the test did not expect fails
 * loudly, naming the method, rather than answering something made up.
 *
 *   registerDataStore(fakeDataStore({
 *     sessions: { get: async () => session, touch: async () => undefined },
 *   }));
 */

import type { DataStore } from '../store/types';

type Repositories = Omit<DataStore, 'kind'>;

/** Some methods of some repositories. */
export type FakeRepositories = {
  [Domain in keyof Repositories]?: Partial<Repositories[Domain]>;
};

export function fakeDataStore(answers: FakeRepositories = {}): DataStore {
  const domains = new Map<string, object>();
  const domain = (name: string): object => {
    let found = domains.get(name);
    if (!found) {
      // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
      const given = (answers as Record<string, Record<string, unknown> | undefined>)[name] ?? {};
      found = new Proxy(given, {
        get(target, method) {
          if (typeof method !== 'string') return undefined;
          if (method in target) return target[method];
          if (method === 'then') return undefined;
          return () => {
            throw new Error(
              `fakeDataStore: ${name}.${method}() was called, but this test gave it no answer`
            );
          };
        },
      });
      domains.set(name, found);
    }
    return found;
  };
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
  return new Proxy({} as DataStore, {
    get(_target, key) {
      if (key === 'kind') return 'postgres';
      if (typeof key !== 'string' || key === 'then') return undefined;
      return domain(key);
    },
  });
}
