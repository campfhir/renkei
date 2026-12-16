/**
 * why: one subscription to the files watch (`…/files/watch`, files-watch.ts)
 * is shared by whatever on the page listens, the strip and the Files tab, so
 * the page holds one stream, not one per part. It opens with the first
 * listener and closes with the last.
 */

import { isRecord, isString, recordOrNull } from '@renkei/guards';
import type { FilesWatchEvent, WatchedMachine } from './files-watch';

type Listener = (event: FilesWatchEvent) => void;

interface Subscription {
  source: EventSource;
  listeners: Set<Listener>;
  /** invariant: undefined before the first word; null once heard that there is no machine. */
  last: WatchedMachine | null | undefined;
}

const open = new Map<string, Subscription>();

/** invariant: null for no machine, or for anything not shaped as one. */
export function watchedMachineOf(data: unknown): WatchedMachine | null {
  const machine = isRecord(data) ? recordOrNull(data.machine) : null;
  if (!machine || !isString(machine.label) || !isString(machine.root)) return null;
  return { label: machine.label, root: machine.root, connected: machine.connected === true };
}

function dataOf(event: Event): unknown {
  if (!(event instanceof MessageEvent) || typeof event.data !== 'string') return null;
  try {
    return JSON.parse(event.data);
  } catch {
    return null;
  }
}

export function subscribeFilesWatch(spaceId: string, listener: Listener): () => void {
  let entry = open.get(spaceId);
  if (!entry) {
    const source = new EventSource(`/api/code/local/spaces/${spaceId}/files/watch`);
    const created: Subscription = { source, listeners: new Set(), last: undefined };
    source.addEventListener('machine', (event) => {
      const machine = watchedMachineOf(dataOf(event));
      created.last = machine;
      for (const each of created.listeners) each({ type: 'machine', machine });
    });
    source.addEventListener('changed', (event) => {
      const data = dataOf(event);
      const at = isRecord(data) && isString(data.at) ? data.at : '';
      for (const each of created.listeners) each({ type: 'changed', at });
    });
    entry = created;
    open.set(spaceId, entry);
  } else if (entry.last !== undefined) {
    // why: a listener that joins late hears the machine as it stands.
    listener({ type: 'machine', machine: entry.last });
  }
  entry.listeners.add(listener);
  const joined = entry;
  return () => {
    joined.listeners.delete(listener);
    if (joined.listeners.size === 0) {
      joined.source.close();
      open.delete(spaceId);
    }
  };
}
