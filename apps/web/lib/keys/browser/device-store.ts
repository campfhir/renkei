/**
 * security: the person's user key (docs/delegate-key-design.md, "The user
 * key") sits in IndexedDB wrapped under a non-extractable AES-GCM device
 * key, a CryptoKey object in the same database. The device key can be
 * used by this origin's code in this profile and read by nothing: not a
 * script that exfiltrates IndexedDB, not a copied profile on another
 * machine without its key store. That is as far as a web app can bind a
 * secret to a device.
 *
 * why: sign-out leaves the key here so the next sign-in is silent;
 * "Forget this device" removes it.
 *
 * invariant: runs in the page only (there is no IndexedDB on the server).
 * Every function fails soft, so a browser without storage reads as a
 * device that does not hold the key.
 */

import { clientLogger } from '@/lib/client-logger';

const DB_NAME = 'renkei-keys';
const STORE = 'keys';
/** invariant: holds the delegate instance keys this browser has sealed to, and the signing keys it accepts lists from. */
const TRUST_STORE = 'trust';
const VERSION = 2;
/**
 * invariant: each store holds one record.
 *
 * why: the key path is still called `tenantId` from when a browser could
 * hold a key per organization. Records written then are read back
 * whatever their key says (there is only ever one), and new records are
 * written under RECORD_KEY.
 */
const KEY_PATH = 'tenantId';
const RECORD_KEY = 'renkei';

interface StoredKey {
  deviceKey: CryptoKey;
  iv: Uint8Array<ArrayBuffer>;
  wrapped: Uint8Array<ArrayBuffer>;
  /** invariant: true once the key has been shown and the person confirmed they saved it. */
  acknowledged: boolean;
}

/** vendor: WebCrypto takes plain bytes over their own ArrayBuffer, not a view into a shared one. */
function copy(view: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(view.byteLength);
  out.set(view);
  return out;
}

function openDatabase(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    try {
      const request = indexedDB.open(DB_NAME, VERSION);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) {
          request.result.createObjectStore(STORE, { keyPath: KEY_PATH });
        }
        if (!request.result.objectStoreNames.contains(TRUST_STORE)) {
          request.result.createObjectStore(TRUST_STORE, { keyPath: KEY_PATH });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        clientLogger.warn('keys/device-store', 'could not open the key store', request.error);
        resolve(null);
      };
      request.onblocked = () => {
        clientLogger.warn('keys/device-store', 'opening the key store was blocked');
        resolve(null);
      };
    } catch (error) {
      clientLogger.warn('keys/device-store', 'could not open the key store', error);
      resolve(null);
    }
  });
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T | null> {
  return new Promise((resolve) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
}

async function firstRecord(db: IDBDatabase, store: string): Promise<unknown> {
  const all = await requestToPromise(db.transaction(store, 'readonly').objectStore(store).getAll());
  return Array.isArray(all) && all.length > 0 ? all[0] : null;
}

async function replaceRecord(db: IDBDatabase, store: string, record: object): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(store, 'readwrite');
      const objects = tx.objectStore(store);
      objects.clear();
      objects.put({ ...record, [KEY_PATH]: RECORD_KEY });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => {
        clientLogger.warn('keys/device-store', 'could not write the key store', tx.error, {
          store,
        });
        resolve(false);
      };
      tx.onabort = () => {
        clientLogger.warn('keys/device-store', 'writing the key store was aborted', tx.error, {
          store,
        });
        resolve(false);
      };
    } catch (error) {
      clientLogger.warn('keys/device-store', 'could not write the key store', error, { store });
      resolve(false);
    }
  });
}

async function read(): Promise<StoredKey | null> {
  const db = await openDatabase();
  if (!db) return null;
  try {
    const found = await firstRecord(db, STORE);
    db.close();
    if (
      typeof found === 'object' &&
      found !== null &&
      'deviceKey' in found &&
      'iv' in found &&
      'wrapped' in found &&
      found.iv instanceof Uint8Array &&
      found.wrapped instanceof Uint8Array &&
      found.deviceKey instanceof CryptoKey
    ) {
      return {
        deviceKey: found.deviceKey,
        iv: copy(found.iv),
        wrapped: copy(found.wrapped),
        acknowledged: 'acknowledged' in found && found.acknowledged === true,
      };
    }
    return null;
  } catch (error) {
    clientLogger.warn('keys/device-store', 'could not read the stored key', error);
    db.close();
    return null;
  }
}

async function write(record: StoredKey): Promise<boolean> {
  const db = await openDatabase();
  if (!db) return false;
  const done = await replaceRecord(db, STORE, record);
  db.close();
  return done;
}

export async function loadUserKey(): Promise<Uint8Array<ArrayBuffer> | null> {
  const record = await read();
  if (!record) return null;
  try {
    const opened = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: record.iv },
      record.deviceKey,
      record.wrapped
    );
    const bytes = new Uint8Array(opened);
    return bytes.length === 32 ? bytes : null;
  } catch (error) {
    clientLogger.error('keys/device-store', 'the stored key could not be unwrapped', error);
    return null;
  }
}

export async function saveUserKey(
  userKey: Uint8Array,
  options: { acknowledged?: boolean } = {}
): Promise<boolean> {
  try {
    const deviceKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const wrapped = new Uint8Array(
      await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, deviceKey, copy(userKey))
    );
    return write({ deviceKey, iv, wrapped, acknowledged: options.acknowledged === true });
  } catch (error) {
    clientLogger.error('keys/device-store', 'could not wrap the key for this device', error);
    return false;
  }
}

export async function keyAcknowledged(): Promise<boolean> {
  const record = await read();
  return record?.acknowledged === true;
}

export async function acknowledgeKey(): Promise<void> {
  const record = await read();
  if (record) await write({ ...record, acknowledged: true });
}

/** why: after this the person types the key, or approves from another device, next time. */
export async function forgetUserKey(): Promise<void> {
  const db = await openDatabase();
  if (!db) return;
  try {
    await requestToPromise(db.transaction(STORE, 'readwrite').objectStore(STORE).clear());
  } catch {
    // why: nothing to forget.
  }
  db.close();
}

/**
 * security: which delegate this browser seals to
 * (docs/delegate-key-design.md, "Which delegate am I sealing to?"): the
 * instance public keys it has sealed a key to before, and the deployment
 * signing keys whose word it takes for a new one.
 *
 * why: kept beside the device key, in the same browser profile. Trust
 * outlives the key, since it is about the service, not the person, so
 * "forget this device" does not clear it.
 */
export interface InstanceTrust {
  /** invariant: raw X25519 instance public keys, base64. */
  instanceKeys: string[];
  /** invariant: raw Ed25519 signing keys, base64. */
  signingKeys: string[];
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

/** invariant: null when this browser has never sealed here (first use). */
export async function loadInstanceTrust(): Promise<InstanceTrust | null> {
  const db = await openDatabase();
  if (!db) return null;
  try {
    const found = await firstRecord(db, TRUST_STORE);
    db.close();
    if (typeof found !== 'object' || found === null) return null;
    const record: Record<string, unknown> = Object.fromEntries(Object.entries(found));
    return {
      instanceKeys: stringList(record.instanceKeys),
      signingKeys: stringList(record.signingKeys),
    };
  } catch {
    db.close();
    return null;
  }
}

export async function trustInstances(
  instanceKeys: string[],
  signingKey: string | null
): Promise<boolean> {
  const current = (await loadInstanceTrust()) ?? { instanceKeys: [], signingKeys: [] };
  const next: InstanceTrust = {
    instanceKeys: [...new Set([...current.instanceKeys, ...instanceKeys])],
    signingKeys: signingKey
      ? [...new Set([...current.signingKeys, signingKey])]
      : current.signingKeys,
  };
  const db = await openDatabase();
  if (!db) return false;
  const done = await replaceRecord(db, TRUST_STORE, next);
  db.close();
  return done;
}
