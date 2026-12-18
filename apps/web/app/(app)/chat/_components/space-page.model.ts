/**
 * A space page's tabs (space-view.tsx): which ones a space has,
 * which one the address asks for, what the address says once one is
 * pressed, and where the arrow keys go. Chats is what the page opens on,
 * so it is the one the address does not name. Tested in
 * space-page.model.test.ts.
 */

import { pipelinesLabel, type PipelineHost } from '../../code/_components/pipeline-runs.model';

export type SpaceTab =
  | 'chats'
  | 'pipelines'
  | 'environments'
  | 'repository'
  | 'files'
  | 'knowledge'
  | 'settings';

export interface SpaceTabItem {
  id: SpaceTab;
  label: string;
}

const LABELS: Record<SpaceTab, string> = {
  chats: 'Chats',
  pipelines: 'Pipelines',
  environments: 'Environments',
  repository: 'Repository',
  files: 'Files',
  knowledge: 'Knowledge',
  settings: 'Settings',
};

/**
 * Every space has its chats, what they know and its settings. A code
 * space whose repository is on a git host has a Repository tab too; a
 * local one, its files on the person's own machine, has a Files tab
 * instead: the folder, read and saved there while the machine is on the
 * line (code/_components/local-files.tsx).
 *
 * A code space on GitHub or Bitbucket has its repository's runs between
 * its chats and its Repository (code/_components/pipeline-runs.tsx),
 * named as the host names them: Actions, Pipelines. The address calls it
 * `pipelines` on either. Its Environments follow — the environments it
 * deploys to, their branches, and by branch the pipeline, its runs and
 * its variables (code/_components/environments-page.tsx) — since only a
 * repository on those hosts has pipelines.
 */
export function spaceTabs(space: {
  variant: 'chat' | 'code';
  local: boolean;
  host?: PipelineHost | null;
}): SpaceTabItem[] {
  const ids: SpaceTab[] =
    space.variant === 'code'
      ? space.local
        ? ['chats', 'files', 'knowledge', 'settings']
        : space.host
          ? ['chats', 'pipelines', 'environments', 'repository', 'knowledge', 'settings']
          : ['chats', 'repository', 'knowledge', 'settings']
      : ['chats', 'knowledge', 'settings'];
  return ids.map((id) => ({
    id,
    label: id === 'pipelines' && space.host ? pipelinesLabel(space.host) : LABELS[id],
  }));
}

/** The tab `?tab=` asks for; Chats when it names none, or one this space lacks. */
export function tabFromParam(param: string | null, tabs: SpaceTabItem[]): SpaceTab {
  return tabs.find((tab) => tab.id === param)?.id ?? 'chats';
}

/**
 * What the Environments tab writes into the address for what is picked
 * there (environments-page.model.ts `selectionQuery`), and what a link
 * to a variable adds. They mean nothing on another tab.
 */
export const ENVIRONMENT_PARAMS = ['env', 'branch', 'view', 'set', 'scope', 'secret'] as const;

/**
 * The address's query once a tab is pressed, everything else in it kept:
 * `?tab=knowledge`, and for Chats no `tab` at all ('' when nothing is left).
 * Leaving Environments leaves its picks behind.
 */
export function tabQuery(tab: SpaceTab, search: string): string {
  const params = new URLSearchParams(search);
  if (tab !== 'environments') for (const key of ENVIRONMENT_PARAMS) params.delete(key);
  if (tab === 'chats') params.delete('tab');
  else params.set('tab', tab);
  const query = params.toString();
  return query ? `?${query}` : '';
}

/**
 * Where a key moves from the current tab: the arrows step and wrap, Home
 * and End go to the ends; any other key goes nowhere (null).
 */
export function tabForKey(key: string, current: SpaceTab, tabs: SpaceTabItem[]): SpaceTab | null {
  const index = tabs.findIndex((tab) => tab.id === current);
  if (index < 0) return null;
  const last = tabs.length - 1;
  const to =
    key === 'ArrowRight'
      ? index === last
        ? 0
        : index + 1
      : key === 'ArrowLeft'
        ? index === 0
          ? last
          : index - 1
        : key === 'Home'
          ? 0
          : key === 'End'
            ? last
            : null;
  return to === null ? null : tabs[to]!.id;
}
