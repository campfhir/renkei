/**
 * What a local code project's page is told about its files
 * (`…/files/watch`): whether the viewer's machine is there and which
 * folder it is in, and that the folder changed. `filesWatchEvents` says
 * what to send given what was last sent, so the route is only the loop
 * around it.
 */

import { getDataStore, type CodeMachineRecord } from '@renkei/db';

/** The machine as the page shows it: last known, connected now or not. */
export interface WatchedMachine {
  label: string;
  root: string;
  connected: boolean;
}

export type FilesWatchEvent =
  { type: 'machine'; machine: WatchedMachine | null } | { type: 'changed'; at: string };

export interface FilesSeen {
  /** The machine as last sent, serialized; undefined before the first. */
  machine: string | undefined;
  /** When the folder last changed, as last seen; undefined before the first look. */
  changedAt: string | null | undefined;
  /** The in-process wake this stream listens on, once it knows the machine. */
  wakeKey?: string;
}

export const NOTHING_SEEN: FilesSeen = { machine: undefined, changedAt: undefined };

/** A machine is connected when its CLI has not gone and was seen since `seenSince`. */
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

/** The person's machine for the project as last connected, for a page drawn on the server. */
export async function lastWatchedMachine(
  projectId: string,
  subject: string,
  seenSince: Date
): Promise<WatchedMachine | null> {
  return watchedMachine(
    await getDataStore().codeMachines.getLastForProject(projectId, subject),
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
