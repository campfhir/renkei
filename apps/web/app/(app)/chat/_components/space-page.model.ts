/**
 * invariant: Chats is what the page opens on, so it is the one tab the
 * address does not name.
 */

export type SpaceTab = 'chats' | 'repository' | 'files' | 'knowledge' | 'settings';

export interface SpaceTabItem {
  id: SpaceTab;
  label: string;
}

const LABELS: Record<SpaceTab, string> = {
  chats: 'Chats',
  repository: 'Repository',
  files: 'Files',
  knowledge: 'Knowledge',
  settings: 'Settings',
};

/**
 * invariant: a code space whose repository is on a git host has a Repository
 * tab. A local one, its files on the person's own machine, has a Files tab
 * instead: the folder, read and saved there while the machine is on the
 * line (code/_components/local-files.tsx).
 */
export function spaceTabs(space: { variant: 'chat' | 'code'; local: boolean }): SpaceTabItem[] {
  const ids: SpaceTab[] =
    space.variant === 'code'
      ? space.local
        ? ['chats', 'files', 'knowledge', 'settings']
        : ['chats', 'repository', 'knowledge', 'settings']
      : ['chats', 'knowledge', 'settings'];
  return ids.map((id) => ({ id, label: LABELS[id] }));
}

/** invariant: Chats when `?tab=` names none, or one this space lacks. */
export function tabFromParam(param: string | null, tabs: SpaceTabItem[]): SpaceTab {
  return tabs.find((tab) => tab.id === param)?.id ?? 'chats';
}

/**
 * example: `?tab=knowledge`, and for Chats no `tab` at all ('' when nothing
 * is left). Everything else in the query is kept.
 */
export function tabQuery(tab: SpaceTab, search: string): string {
  const params = new URLSearchParams(search);
  if (tab === 'chats') params.delete('tab');
  else params.set('tab', tab);
  const query = params.toString();
  return query ? `?${query}` : '';
}

/**
 * invariant: the arrows step and wrap, Home and End go to the ends, and any
 * other key goes nowhere (null).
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
