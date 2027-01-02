/**
 * Preferences' sections, with no React: what the sidebar lists and in
 * which groups, which section a path is, and whether a path is the
 * section list itself. preferences-nav.tsx renders from this — the sidebar
 * beside the section on a wide screen, the list as the page on a phone —
 * and the overview page (page.tsx) lists the same sections with what each
 * holds now. Tested in preferences-nav.model.test.ts.
 *
 * Every section is its own page under /preferences, so it can be linked
 * to: an agent's settings point at Agents, a chat's permission card at
 * Tool permissions, the notifications page at Notifications.
 *
 * Code spaces is listed only for someone with Bitbucket or GitHub
 * connected: without one there is no code space for it to be about.
 */

import { mayUse } from '@/lib/permissions';

export const PREFERENCES_PATH = '/preferences';

export type PreferencesSectionId =
  | 'briefing'
  | 'appearance'
  | 'voice'
  | 'models'
  | 'chats'
  | 'prompts'
  | 'connectors'
  | 'permissions'
  | 'agents'
  | 'code'
  | 'notifications'
  | 'profile'
  | 'teams'
  | 'memory'
  | 'time-zone'
  | 'security'
  | 'data';

/** The icon each section shows: names in components/icons.tsx's ICONS. */
export type PreferencesIcon =
  | 'home'
  | 'sun'
  | 'microphone'
  | 'sparkles'
  | 'chat'
  | 'promptLibrary'
  | 'plug'
  | 'shield'
  | 'agent'
  | 'code'
  | 'bell'
  | 'lock'
  | 'person'
  | 'people'
  | 'brain'
  | 'clock'
  | 'download';

export interface PreferencesSection {
  id: PreferencesSectionId;
  label: string;
  icon: PreferencesIcon;
  /** What the section holds, for the overview when there is no state to say. */
  blurb: string;
}

export interface PreferencesGroup {
  label: string;
  sections: PreferencesSection[];
}

export const PREFERENCES_GROUPS: readonly PreferencesGroup[] = [
  {
    label: 'General',
    sections: [
      { id: 'briefing', label: 'Briefing', icon: 'home', blurb: 'What Home opens with' },
      { id: 'appearance', label: 'Appearance', icon: 'sun', blurb: 'Theme and code blocks' },
      { id: 'voice', label: 'Voice', icon: 'microphone', blurb: 'The voice that reads replies' },
      { id: 'models', label: 'Models', icon: 'sparkles', blurb: 'Chat and image models' },
      { id: 'chats', label: 'Chats', icon: 'chat', blurb: 'Archiving and default tools' },
      {
        id: 'prompts',
        label: 'Prompt libraries',
        icon: 'promptLibrary',
        blurb: 'Prompts you reuse, and share',
      },
    ],
  },
  {
    label: 'Tools & automation',
    sections: [
      {
        id: 'connectors',
        label: 'Connectors',
        icon: 'plug',
        blurb: 'What Renkei can see and act in',
      },
      {
        id: 'permissions',
        label: 'Tool permissions',
        icon: 'shield',
        blurb: 'What a chat may do without asking',
      },
      {
        id: 'agents',
        label: 'Bots',
        icon: 'agent',
        blurb: 'What each bot runs without asking',
      },
      {
        id: 'code',
        label: 'Code spaces',
        icon: 'code',
        blurb: 'Default model, tools, Auto mode and code themes',
      },
    ],
  },
  {
    label: 'Notifications',
    sections: [
      {
        id: 'notifications',
        label: 'Notifications',
        icon: 'bell',
        blurb: 'What reaches you, and where',
      },
    ],
  },
  {
    label: 'Account',
    sections: [
      {
        id: 'profile',
        label: 'Profile',
        icon: 'person',
        blurb: 'Your photo, name and what chats know about you',
      },
      {
        id: 'teams',
        label: 'Teams',
        icon: 'people',
        blurb: 'Who you work with, and what chats know of each team',
      },
      { id: 'memory', label: 'Memory', icon: 'brain', blurb: 'What chats remember about you' },
      { id: 'time-zone', label: 'Time zone', icon: 'clock', blurb: 'The clock Renkei goes by' },
      { id: 'security', label: 'Security', icon: 'lock', blurb: 'Sign-in and your encryption key' },
      { id: 'data', label: 'Your data', icon: 'download', blurb: 'Export or import' },
    ],
  },
];

export const PREFERENCES_SECTIONS: readonly PreferencesSection[] = PREFERENCES_GROUPS.flatMap(
  (group) => group.sections
);

/** What the section list needs to know about the person looking at it. */
export interface PreferencesFacts {
  /** The person has Bitbucket or GitHub connected (lib/code/access.ts `hasCodeHost`). */
  hasCodeHost: boolean;
  /** The permissions their session carries. */
  permissions: readonly string[];
}

/**
 * Whether this person is offered a section: one about a part of the app
 * they may use (lib/permissions.ts says which part a section is about),
 * and Code spaces only with a code host.
 */
export function offersSection(id: PreferencesSectionId, facts: PreferencesFacts): boolean {
  if (!mayUse(facts.permissions, sectionHref(id))) return false;
  return id !== 'code' || facts.hasCodeHost;
}

/** The groups as this person sees them, for the sidebar and the overview. */
export function preferencesGroups(facts: PreferencesFacts): PreferencesGroup[] {
  return PREFERENCES_GROUPS.map((group) => ({
    ...group,
    sections: group.sections.filter((section) => offersSection(section.id, facts)),
  })).filter((group) => group.sections.length > 0);
}

/** A section's page. */
export function sectionHref(id: PreferencesSectionId): string {
  return `${PREFERENCES_PATH}/${id}`;
}

/**
 * The section a path is in (`/preferences/agents`, or anything under it),
 * or null for the section list and for any path outside Preferences.
 */
export function currentSection(pathname: string): PreferencesSectionId | null {
  const rest = pathname.replace(/\/+$/, '');
  if (!rest.startsWith(`${PREFERENCES_PATH}/`)) return null;
  const first = rest.slice(PREFERENCES_PATH.length + 1).split('/')[0];
  return PREFERENCES_SECTIONS.find((section) => section.id === first)?.id ?? null;
}

/** Whether the path is the section list itself (`/preferences`). */
export function isSectionList(pathname: string): boolean {
  return pathname.replace(/\/+$/, '') === PREFERENCES_PATH;
}

/**
 * The cards the Notifications section holds, in page order, for the
 * sidebar's sub-list on a wide screen and the chips on a phone. Each id is
 * the card's element id (preferences-form.tsx), so a link scrolls to it.
 */
export const NOTIFICATION_CARDS: readonly { id: string; label: string }[] = [
  { id: 'notify-runs', label: 'Bot tasks' },
  { id: 'notify-batch-jobs', label: 'Batch jobs' },
  { id: 'notify-deployments', label: 'Deployments' },
  { id: 'notify-sharing', label: 'Sharing' },
  { id: 'notify-approvals', label: 'Approvals & questions' },
  { id: 'notify-overrides', label: 'Bot overrides' },
  { id: 'notify-acts', label: 'Things your bots do' },
  { id: 'notify-popups', label: 'Pop-ups' },
  { id: 'notify-browser', label: 'Browser notifications' },
];

/** What the overview reads to say where each section stands. */
export interface SectionState {
  theme: { mode: 'auto' | 'light' | 'dark'; codeLineNumbers: boolean };
  archiveAfterDays: number | null;
  permissions: { allowed: number; blocked: number };
  /** How many of the person's agents run some actions without asking. */
  agentsAllowing: number;
  /** Tools the person moved on or off the code spaces' default list. */
  codeChanges: number;
  /** The briefing's line, as briefing-form.model.ts words it. */
  briefing: string;
  /** The time zone's line, as time-zone-form.model.ts words it. */
  timeZone: string;
}

/** One line per section for the overview; a section with no state to say gets its blurb. */
export function sectionSummaries(state: SectionState): Record<PreferencesSectionId, string> {
  const blurb = (id: PreferencesSectionId) =>
    PREFERENCES_SECTIONS.find((section) => section.id === id)?.blurb ?? '';
  const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
  const theme = { auto: 'Matches your system', light: 'Light', dark: 'Dark' }[state.theme.mode];
  const { allowed, blocked } = state.permissions;
  return {
    briefing: state.briefing,
    voice: blurb('voice'),
    models: blurb('models'),
    notifications: blurb('notifications'),
    prompts: blurb('prompts'),
    connectors: blurb('connectors'),
    memory: blurb('memory'),
    profile: blurb('profile'),
    teams: blurb('teams'),
    'time-zone': state.timeZone,
    security: blurb('security'),
    data: blurb('data'),
    appearance: `${theme}${state.theme.codeLineNumbers ? ' · line numbers on' : ''}`,
    chats:
      state.archiveAfterDays === null
        ? 'Never archived automatically'
        : `Archived after ${plural(state.archiveAfterDays, 'day')} unused`,
    permissions:
      allowed === 0 && blocked === 0
        ? 'Everything that acts asks first'
        : [allowed > 0 ? `${allowed} allowed` : null, blocked > 0 ? `${blocked} blocked` : null]
            .filter((part) => part !== null)
            .join(', '),
    agents:
      state.agentsAllowing === 0
        ? 'Every bot’s changes wait for you'
        : `${plural(state.agentsAllowing, 'bot')} ${state.agentsAllowing === 1 ? 'runs' : 'run'} some actions without asking`,
    code:
      state.codeChanges === 0
        ? 'Auto mode asks before anything outside the checkout'
        : `Auto mode: ${plural(state.codeChanges, 'tool')} changed from the default`,
  };
}
