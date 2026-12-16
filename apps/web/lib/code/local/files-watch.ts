/**
 * why: `filesWatchEvents` says what to send given what was last sent, so the
 * route (`…/files/watch`) is only the loop around it.
 */

import { getDataStore, type CodeMachineRecord } from '@renkei/db';

export interface WatchedMachine {
  label: string;
  root: string;
  connected: boolean;
}

export type FilesWatchEvent =
  { type: 'machine'; machine: WatchedMachine | null } | { type: 'changed'; at: string };

export interface FilesSeen {
  /** invariant: serialized; undefined before the first send. */
  machine: string | undefined;
  /** invariant: undefined before the first look. */
  changedAt: string | null | undefined;
  /** invariant: the in-process wake this stream listens on; set once it knows the machine. */
  wakeKey?: string;
}

export const NOTHING_SEEN: FilesSeen = { machine: undefined, changedAt: undefined };

/** invariant: a machine is connected when its CLI has not gone and was seen since `seenSince`. */
export function watchedMachine(
  machine: CodeMachineRecord | null,
  seenSince: Date
): WatchedMachine | null {
  if (!machine) return null;
  return {
    label: machine.label,
    root: machine.root,
    connected: machine.disconnectedAt === null && machine.seenAt >= seenSince,
  };
}

export async function lastWatchedMachine(
  spaceId: string,
  subject: string,
  seenSince: Date
): Promise<WatchedMachine | null> {
  return watchedMachine(
    await getDataStore().codeMachines.getLastForSpace(spaceId, subject),
    seenSince
  );
}

export function filesWatchEvents(
  last: FilesSeen,
  machine: CodeMachineRecord | null,
  seenSince: Date
): { events: FilesWatchEvent[]; seen: FilesSeen } {
  const events: FilesWatchEvent[] = [];
  const shown = watchedMachine(machine, seenSince);
  const serialized = JSON.stringify(shown);
  if (last.machine !== serialized) events.push({ type: 'machine', machine: shown });
  const changedAt = machine?.filesChangedAt?.toISOString() ?? null;
  if (last.changedAt !== undefined && changedAt !== null && changedAt !== last.changedAt) {
    events.push({ type: 'changed', at: changedAt });
  }
  return { events, seen: { ...last, machine: serialized, changedAt } };
}
