import { PERMISSION_OF_PREFERENCES } from '@/lib/permissions';
import {
  NOTIFICATION_CARDS,
  PREFERENCES_GROUPS,
  PREFERENCES_SECTIONS,
  currentSection,
  isSectionList,
  preferencesGroups,
  sectionHref,
  sectionSummaries,
} from './preferences-nav.model';

describe('Preferences’ sections', () => {
  it('lists every section once, in four groups, each with its own page', () => {
    expect(PREFERENCES_GROUPS.map((group) => group.label)).toEqual([
      'General',
      'Tools & automation',
      'Notifications',
      'Account',
    ]);
    const ids = PREFERENCES_SECTIONS.map((section) => section.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(sectionHref('agents')).toBe('/preferences/agents');
  });

  it('holds Connectors, Prompt libraries and Memory as sections of their own', () => {
    const labels = (group: string) =>
      PREFERENCES_GROUPS.find((entry) => entry.label === group)?.sections.map(
        (section) => section.label
      );
    expect(labels('General')?.at(-1)).toBe('Prompt libraries');
    expect(labels('Tools & automation')?.[0]).toBe('Connectors');
    expect(labels('Account')).toContain('Memory');
    expect(sectionHref('connectors')).toBe('/preferences/connectors');
    expect(currentSection('/preferences/prompts/abc')).toBe('prompts');
    expect(currentSection('/preferences/memory')).toBe('memory');
  });

  it('offers Code spaces only to someone with Bitbucket or GitHub connected', () => {
    const offered = (hasCodeHost: boolean) =>
      preferencesGroups({ hasCodeHost, permissions: ['*'] }).flatMap((group) =>
        group.sections.map((section) => section.id)
      );
    expect(offered(true)).toContain('code');
    expect(offered(false)).not.toContain('code');
    expect(offered(false)).toHaveLength(offered(true).length - 1);
    expect(
      preferencesGroups({ hasCodeHost: false, permissions: ['*'] }).map((group) => group.label)
    ).toEqual(PREFERENCES_GROUPS.map((group) => group.label));
  });

  it('someone invited onto a project is offered only what is theirs: no chat, bots or connectors', () => {
    const offered = preferencesGroups({ hasCodeHost: false, permissions: ['projects.use'] });
    expect(offered.flatMap((group) => group.sections.map((section) => section.id))).toEqual([
      'appearance',
      'notifications',
      'profile',
      'time-zone',
      'security',
      'data',
    ]);
    // A group with nothing left in it is not drawn.
    expect(offered.map((group) => group.label)).toEqual(['General', 'Notifications', 'Account']);
  });

  it('every section said to be about a part of the app is a section there is', () => {
    const ids = new Set<string>(PREFERENCES_SECTIONS.map((section) => section.id));
    expect(Object.keys(PERMISSION_OF_PREFERENCES).filter((id) => !ids.has(id))).toEqual([]);
  });

  it('a section follows the part of the app it is about', () => {
    const ids = (permissions: string[]) =>
      preferencesGroups({ hasCodeHost: true, permissions }).flatMap((group) =>
        group.sections.map((section) => section.id)
      );
    expect(ids(['chat.use'])).toEqual(expect.arrayContaining(['models', 'chats', 'memory']));
    expect(ids(['chat.use'])).not.toContain('connectors');
    expect(ids(['connectors.use'])).toContain('connectors');
    expect(ids(['bots.use'])).toContain('agents');
    expect(ids(['code.use'])).toContain('code');
    expect(ids(['directory.use'])).toContain('teams');
  });

  it('knows which section a path is in, including a page under a section', () => {
    expect(currentSection('/preferences/agents')).toBe('agents');
    expect(currentSection('/preferences/data/')).toBe('data');
    expect(currentSection('/preferences/data/export')).toBe('data');
    expect(currentSection('/preferences')).toBeNull();
    expect(currentSection('/preferences/nonsense')).toBeNull();
    expect(currentSection('/preferencesx/agents')).toBeNull();
  });

  it('the section list is /preferences itself, and nothing under it', () => {
    expect(isSectionList('/preferences')).toBe(true);
    expect(isSectionList('/preferences/')).toBe(true);
    expect(isSectionList('/preferences/agents')).toBe(false);
  });

  it('names each notification card it links to once', () => {
    const ids = NOTIFICATION_CARDS.map((card) => card.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('the overview says where each section stands, and a blurb where there is nothing to say', () => {
    const fresh = sectionSummaries({
      theme: { mode: 'auto', codeLineNumbers: false },
      archiveAfterDays: null,
      permissions: { allowed: 0, blocked: 0 },
      agentsAllowing: 0,
      codeChanges: 0,
      briefing: 'Weekdays at 07:30 and 13:00',
      timeZone: 'Follows your browser',
    });
    expect(fresh.briefing).toBe('Weekdays at 07:30 and 13:00');
    expect(fresh['time-zone']).toBe('Follows your browser');
    expect(fresh.appearance).toBe('Matches your system');
    expect(fresh.chats).toBe('Never archived automatically');
    expect(fresh.permissions).toBe('Everything that acts asks first');
    expect(fresh.agents).toBe('Every bot’s changes wait for you');
    expect(fresh.code).toBe('Auto mode asks before anything outside the checkout');
    expect(fresh.notifications).toBe('What reaches you, and where');

    const set = sectionSummaries({
      theme: { mode: 'dark', codeLineNumbers: true },
      archiveAfterDays: 1,
      permissions: { allowed: 2, blocked: 1 },
      agentsAllowing: 3,
      codeChanges: 1,
      briefing: 'Off: Home shows the chat box alone',
      timeZone: 'Follows your browser',
    });
    expect(set.appearance).toBe('Dark · line numbers on');
    expect(set.chats).toBe('Archived after 1 day unused');
    expect(set.permissions).toBe('2 allowed, 1 blocked');
    expect(set.agents).toBe('3 bots run some actions without asking');
    expect(
      sectionSummaries({
        theme: { mode: 'auto', codeLineNumbers: false },
        archiveAfterDays: null,
        permissions: { allowed: 0, blocked: 0 },
        agentsAllowing: 1,
        codeChanges: 0,
        briefing: '',
        timeZone: 'Follows your browser',
      }).agents
    ).toBe('1 bot runs some actions without asking');
    expect(set.code).toBe('Auto mode: 1 tool changed from the default');
  });
});
