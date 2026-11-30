/**
 * References as a person gives them — an id, or a name exactly as Power BI
 * shows it — resolved to the object. A name that matches more than one is
 * refused with the ids rather than guessed at: two workspaces may each
 * hold a "Sales" report, and answering from the wrong one is worse than
 * asking.
 *
 * Power BI keeps a person's own things in "My workspace", which has no id:
 * its reports, dashboards and models are at the API's root rather than
 * under /groups/{id}. `scopePath` is that difference.
 */

import {
  isGuid,
  powerbiCall,
  powerbiListing,
  str,
  type PowerBiAccess,
  type PowerBiCallContext,
} from './client';

export interface Workspace {
  /** '' for My workspace. */
  id: string;
  name: string;
  onCapacity: boolean;
}

export interface Named {
  id: string;
  name: string;
  raw: Record<string, unknown>;
}

export const MY_WORKSPACE: Workspace = { id: '', name: 'My workspace', onCapacity: false };

/** Where a workspace's items are listed: under its group, or at the root for My workspace. */
export function scopePath(workspace: Workspace): string {
  return workspace.id ? `/groups/${encodeURIComponent(workspace.id)}` : '';
}

/** A workspace's or an item's page in Power BI. */
export function portalLink(workspace: Workspace, item?: { kind: string; id: string }): string {
  const base = `https://app.powerbi.com/groups/${workspace.id ? encodeURIComponent(workspace.id) : 'me'}`;
  return item ? `${base}/${item.kind}/${encodeURIComponent(item.id)}` : base;
}

export function workspaceOf(raw: Record<string, unknown>): Workspace {
  return { id: str(raw.id), name: str(raw.name), onCapacity: raw.isOnDedicatedCapacity === true };
}

/** Reports and models say `name`, dashboards `displayName`. */
export function namedOf(raw: Record<string, unknown>): Named {
  return { id: str(raw.id), name: str(raw.name) || str(raw.displayName), raw };
}

function pick<T extends { id: string; name: string }>(
  candidates: T[],
  ref: string,
  what: string
): T | string {
  const wanted = ref.trim().toLowerCase();
  const matches = candidates.filter((c) => c.name.toLowerCase() === wanted);
  if (matches.length === 1) return matches[0];
  if (matches.length === 0) return `No ${what} named "${ref}" that you can see.`;
  return (
    `More than one ${what} is named "${ref}"; say which by id: ` +
    matches.map((m) => m.id).join(', ')
  );
}

/** A workspace by id or exact name; "My workspace" (or "me") is the person's own. */
export async function resolveWorkspace(
  context: PowerBiCallContext,
  access: PowerBiAccess,
  ref: string
): Promise<Workspace | string> {
  const wanted = ref.trim().toLowerCase();
  if (wanted === 'my workspace' || wanted === 'me') return MY_WORKSPACE;
  const listed = await powerbiListing(context, access, '/groups');
  if (!listed.ok) return `Could not list workspaces: ${listed.error}`;
  const workspaces = listed.values.map(workspaceOf);
  if (isGuid(ref)) {
    const found = workspaces.find((w) => w.id.toLowerCase() === wanted);
    return found ?? `No workspace ${ref} that you belong to.`;
  }
  return pick(workspaces, ref, 'workspace');
}

export type ItemKind = 'reports' | 'dashboards' | 'datasets';

const KIND_LABEL: Record<ItemKind, string> = {
  reports: 'report',
  dashboards: 'dashboard',
  datasets: 'semantic model',
};

/** A report, dashboard or semantic model in a workspace, by id or exact name. */
export async function resolveItem(
  context: PowerBiCallContext,
  access: PowerBiAccess,
  workspace: Workspace,
  kind: ItemKind,
  ref: string
): Promise<Named | string> {
  const what = KIND_LABEL[kind];
  const path = `${scopePath(workspace)}/${kind}`;
  if (isGuid(ref)) {
    const answer = await powerbiCall(context, access, `${path}/${ref.trim()}`);
    return answer.ok ? namedOf(answer.body) : `The ${what} ${ref}: ${answer.error}`;
  }
  const listed = await powerbiListing(context, access, path);
  if (!listed.ok) return `Could not list ${what}s in "${workspace.name}": ${listed.error}`;
  return pick(listed.values.map(namedOf), ref, `${what} in "${workspace.name}"`);
}

/** An installed app by id or exact name. */
export async function resolveApp(
  context: PowerBiCallContext,
  access: PowerBiAccess,
  ref: string
): Promise<Named | string> {
  const listed = await powerbiListing(context, access, '/apps');
  if (!listed.ok) return `Could not list your apps: ${listed.error}`;
  const apps = listed.values.map(namedOf);
  if (isGuid(ref)) {
    const found = apps.find((app) => app.id.toLowerCase() === ref.trim().toLowerCase());
    return found ?? `No installed app ${ref}.`;
  }
  return pick(apps, ref, 'installed app');
}
