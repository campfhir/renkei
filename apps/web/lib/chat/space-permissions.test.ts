import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import {
  NO_SPACE_TOOL_SETTINGS,
  parseSpaceToolSettings,
  rememberSpaceToolRule,
  withSpaceToolRule,
} from './space-permissions';

describe('a space’s tool settings for its chats', () => {
  useTestDataStore();

  it('reads what was stored; a name on both lists asks', () => {
    expect(parseSpaceToolSettings(null)).toEqual(NO_SPACE_TOOL_SETTINGS);
    expect(parseSpaceToolSettings({ allow: ['b', 'a', 'no name'], ask: ['b'] })).toEqual({
      allow: ['a'],
      ask: ['b'],
    });
  });

  it('moves a tool between Allow and Ask, and clears it', () => {
    const allowed = withSpaceToolRule(NO_SPACE_TOOL_SETTINGS, 'jira_create_issue', 'allow');
    expect(withSpaceToolRule(allowed, 'jira_create_issue', 'ask')).toEqual({
      allow: [],
      ask: ['jira_create_issue'],
    });
    expect(withSpaceToolRule(allowed, 'jira_create_issue', 'clear')).toEqual(
      NO_SPACE_TOOL_SETTINGS
    );
  });

  it('is kept on the space', async () => {
    const spaceId = await getDataStore().spaces.create({
      ownerSubject: 'ann',
      name: 'Sprint',
      description: null,
      toolConfig: null,
    });
    expect(await rememberSpaceToolRule(spaceId, 'jira_search', 'ask')).toEqual({
      allow: [],
      ask: ['jira_search'],
    });
    expect(
      parseSpaceToolSettings((await getDataStore().spaces.get(spaceId))?.toolPermissions)
    ).toEqual({ allow: [], ask: ['jira_search'] });
    await rememberSpaceToolRule(spaceId, 'jira_search', 'clear');
    expect((await getDataStore().spaces.get(spaceId))?.toolPermissions).toBeNull();
  });
});
