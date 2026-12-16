/**
 * why: one list for the console's navigation
 * (app/(app)/admin/admin-nav.model.ts) and the top-bar search (app-places.ts),
 * so the two cannot drift apart.
 */

export const SETTINGS_HREF = '/admin/settings';

/**
 * invariant: settings-form.tsx takes its headings from this type, each in the
 * group whose page shows it.
 */
export type SettingsPart =
  | 'Organization'
  | 'AD Manager'
  | 'Safety'
  | 'Bots'
  | 'Notifications'
  | 'Data & logs'
  | 'Knowledge search'
  | 'MCP clients & tokens'
  | 'Request limits'
  | 'Sandbox'
  | 'Code previews';

export type SettingsGroupId = 'general' | 'safety' | 'agents' | 'data' | 'access' | 'sandbox';

/** invariant: the names are those in components/icons.tsx's ICONS. */
export type SettingsGroupIcon = 'building' | 'shield' | 'agent' | 'archive' | 'lock' | 'package';

export interface SettingsGroup {
  id: SettingsGroupId;
  label: string;
  icon: SettingsGroupIcon;

  blurb: string;
  /** invariant: in page order. */
  parts: readonly SettingsPart[];
  /**
   * invariant: what the page holds besides the form's parts, each saved on its
   * own: the headings an operator would look for, in page order after the form.
   */
  also: readonly string[];
}

export const SETTINGS_GROUPS: readonly SettingsGroup[] = [
  {
    id: 'general',
    label: 'General',
    icon: 'building',
    blurb: 'The organization’s name, sign-in, roles and code themes',
    parts: ['Organization', 'AD Manager'],
    also: ['Identity', 'Code themes'],
  },
  {
    id: 'safety',
    label: 'Safety',
    icon: 'shield',
    blurb: 'Read-only mode, guided tours and locked tools',
    parts: ['Safety'],
    also: ['Locked high-risk tools'],
  },
  {
    id: 'agents',
    label: 'Bots',
    icon: 'agent',
    blurb: 'Task limits, and who accepts a bot’s changes',
    parts: ['Bots', 'Notifications'],
    also: [],
  },
  {
    id: 'data',
    label: 'Data & search',
    icon: 'archive',
    blurb: 'Logging, retention and the knowledge index',
    parts: ['Data & logs', 'Knowledge search'],
    also: [],
  },
  {
    id: 'access',
    label: 'Access & limits',
    icon: 'lock',
    blurb: 'Token lifetimes, MCP clients and request limits',
    parts: ['MCP clients & tokens', 'Request limits'],
    also: [],
  },
  {
    id: 'sandbox',
    label: 'Sandbox & code',
    icon: 'package',
    blurb: 'What a sandbox may do, its sizes and code previews',
    parts: ['Sandbox', 'Code previews'],
    also: ['Checkout size requests'],
  },
];

export function settingsGroupHref(id: SettingsGroupId): string {
  return `${SETTINGS_HREF}/${id}`;
}

export function settingsGroup(id: string): SettingsGroup | null {
  return SETTINGS_GROUPS.find((group) => group.id === id) ?? null;
}

/** invariant: a heading is one of the form's or one beside it (`also`). */
export function settingsGroupOf(heading: string): SettingsGroup | null {
  return (
    SETTINGS_GROUPS.find(
      (group) => group.parts.some((part) => part === heading) || group.also.includes(heading)
    ) ?? null
  );
}
