import { projectTabs, tabForKey, tabFromParam, tabQuery } from './project-page.model';

const chat = projectTabs({ variant: 'chat', local: false });
const code = projectTabs({ variant: 'code', local: false });
const ids = (tabs: typeof chat) => tabs.map((tab) => tab.id);

describe('a project page’s tabs', () => {
  it('a chat project has Chats, Knowledge and Settings', () => {
    expect(ids(chat)).toEqual(['chats', 'knowledge', 'settings']);
    expect(chat.map((tab) => tab.label)).toEqual(['Chats', 'Knowledge', 'Settings']);
  });

  it('a code project has a Repository tab after its chats', () => {
    expect(ids(code)).toEqual(['chats', 'repository', 'knowledge', 'settings']);
  });

  it('a local code project has its Files where the Repository would be', () => {
    expect(ids(projectTabs({ variant: 'code', local: true }))).toEqual([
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

  it('opens on Chats when the address names a tab the project lacks', () => {
    expect(tabFromParam('repository', chat)).toBe('chats');
    expect(tabFromParam('nonsense', code)).toBe('chats');
    expect(tabFromParam('repository', code)).toBe('repository');
  });

  it('a pressed tab is named in the address, Chats by naming none', () => {
    expect(tabQuery('settings', '')).toBe('?tab=settings');
    expect(tabQuery('chats', '?tab=settings')).toBe('');
  });

  it('pressing a tab keeps the rest of the address', () => {
    expect(tabQuery('repository', '?envProblems=A')).toBe('?envProblems=A&tab=repository');
    expect(tabQuery('chats', '?envProblems=A&tab=repository')).toBe('?envProblems=A');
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
