/**
 * A project page's tabs (project-view.tsx): which ones a project has,
 * which one the address asks for, what the address says once one is
 * pressed, and where the arrow keys go. Chats is what the page opens on,
 * so it is the one the address does not name. Tested in
 * project-page.model.test.ts.
 */

export type ProjectTab = 'chats' | 'repository' | 'files' | 'knowledge' | 'settings';

export interface ProjectTabItem {
  id: ProjectTab;
  label: string;
}

const LABELS: Record<ProjectTab, string> = {
  chats: 'Chats',
  repository: 'Repository',
  files: 'Files',
  knowledge: 'Knowledge',
  settings: 'Settings',
};

/**
 * Every project has its chats, what they know and its settings. A code
 * project whose repository is on a git host has a Repository tab too; a
 * local one, its files on the person's own machine, has a Files tab
 * instead: the folder, read and saved there while the machine is on the
 * line (code/_components/local-files.tsx).
 */
export function projectTabs(project: {
  variant: 'chat' | 'code';
  local: boolean;
}): ProjectTabItem[] {
  const ids: ProjectTab[] =
    project.variant === 'code'
      ? project.local
        ? ['chats', 'files', 'knowledge', 'settings']
        : ['chats', 'repository', 'knowledge', 'settings']
      : ['chats', 'knowledge', 'settings'];
  return ids.map((id) => ({ id, label: LABELS[id] }));
}

/** The tab `?tab=` asks for; Chats when it names none, or one this project lacks. */
export function tabFromParam(param: string | null, tabs: ProjectTabItem[]): ProjectTab {
  return tabs.find((tab) => tab.id === param)?.id ?? 'chats';
}

/**
 * The address's query once a tab is pressed, everything else in it kept:
 * `?tab=knowledge`, and for Chats no `tab` at all ('' when nothing is left).
 */
export function tabQuery(tab: ProjectTab, search: string): string {
  const params = new URLSearchParams(search);
  if (tab === 'chats') params.delete('tab');
  else params.set('tab', tab);
  const query = params.toString();
  return query ? `?${query}` : '';
}

/**
 * Where a key moves from the current tab: the arrows step and wrap, Home
 * and End go to the ends; any other key goes nowhere (null).
 */
export function tabForKey(
  key: string,
  current: ProjectTab,
  tabs: ProjectTabItem[]
): ProjectTab | null {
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
