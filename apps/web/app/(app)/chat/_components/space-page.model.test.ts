import { spaceTabs, tabForKey, tabFromParam, tabQuery } from './space-page.model';

const chat = spaceTabs({ variant: 'chat', local: false });
const code = spaceTabs({ variant: 'code', local: false });
const ids = (tabs: typeof chat) => tabs.map((tab) => tab.id);

describe('a space page’s tabs', () => {
  it('a chat space has Chats, Knowledge and Settings', () => {
    expect(ids(chat)).toEqual(['chats', 'knowledge', 'settings']);
    expect(chat.map((tab) => tab.label)).toEqual(['Chats', 'Knowledge', 'Settings']);
  });

  it('a code space has a Repository tab after its chats', () => {
    expect(ids(code)).toEqual(['chats', 'repository', 'knowledge', 'settings']);
  });

  it('a code space on GitHub has its Actions and Environments between its chats and its Repository', () => {
    const tabs = spaceTabs({ variant: 'code', local: false, host: 'github' });
    expect(ids(tabs)).toEqual([
      'chats',
      'pipelines',
      'environments',
      'repository',
      'knowledge',
      'settings',
    ]);
    expect(tabs[1]!.label).toBe('Actions');
  });

  it('a code space on Bitbucket calls the same tab Pipelines', () => {
    const tabs = spaceTabs({ variant: 'code', local: false, host: 'bitbucket' });
    expect(tabs.find((tab) => tab.id === 'pipelines')?.label).toBe('Pipelines');
  });

  it('a local code space has no runs or environments, whatever host its origin is on', () => {
    const tabs = ids(spaceTabs({ variant: 'code', local: true, host: 'github' }));
    expect(tabs).not.toContain('pipelines');
    expect(tabs).not.toContain('environments');
  });

  it('a code space on a host without pipelines has no Environments', () => {
    expect(ids(code)).not.toContain('environments');
  });

  it('a local code space has its Files where the Repository would be', () => {
    expect(ids(spaceTabs({ variant: 'code', local: true }))).toEqual([
      'chats',
      'files',
      'knowledge',
      'settings',
    ]);
  });

  it('opens on Chats unless the address names another tab', () => {
    expect(tabFromParam(null, chat)).toBe('chats');
    expect(tabFromParam('knowledge', chat)).toBe('knowledge');
  });

  it('opens on Chats when the address names a tab the space lacks', () => {
    expect(tabFromParam('repository', chat)).toBe('chats');
    expect(tabFromParam('nonsense', code)).toBe('chats');
    expect(tabFromParam('repository', code)).toBe('repository');
    expect(tabFromParam('pipelines', code)).toBe('chats');
  });

  it('a pressed tab is named in the address, Chats by naming none', () => {
    expect(tabQuery('settings', '')).toBe('?tab=settings');
    expect(tabQuery('chats', '?tab=settings')).toBe('');
  });

  it('pressing a tab keeps the rest of the address', () => {
    expect(tabQuery('repository', '?envProblems=A')).toBe('?envProblems=A&tab=repository');
    expect(tabQuery('chats', '?envProblems=A&tab=repository')).toBe('?envProblems=A');
  });

  it('leaving Environments leaves the environment and branch picked there behind', () => {
    expect(tabQuery('chats', '?tab=environments&env=production&branch=main&view=runs')).toBe('');
    expect(tabQuery('environments', '?env=production')).toBe('?env=production&tab=environments');
  });

  it('the arrow keys step through the tabs and wrap at the ends', () => {
    expect(tabForKey('ArrowRight', 'chats', chat)).toBe('knowledge');
    expect(tabForKey('ArrowRight', 'settings', chat)).toBe('chats');
    expect(tabForKey('ArrowLeft', 'chats', chat)).toBe('settings');
    expect(tabForKey('ArrowLeft', 'repository', code)).toBe('chats');
  });

  it('Home and End go to the first and last tab, and other keys nowhere', () => {
    expect(tabForKey('End', 'chats', code)).toBe('settings');
    expect(tabForKey('Home', 'settings', code)).toBe('chats');
    expect(tabForKey('Enter', 'chats', code)).toBeNull();
  });
});
