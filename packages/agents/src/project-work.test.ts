import { allowedActionsForRun, PROJECT_TOOLS, projectOfRun, toolsForRun } from './project-work';

describe('a run started from a project', () => {
  it('is one the app started with a project in its opening', () => {
    expect(projectOfRun({ triggerKind: 'chat', initialState: { project: 'p1' } })).toBe('p1');
    expect(projectOfRun({ triggerKind: 'chat', initialState: { message: 'hi' } })).toBeNull();
    expect(projectOfRun({ triggerKind: 'api', initialState: { project: 'p1' } })).toBeNull();
    expect(projectOfRun({ triggerKind: 'chat', initialState: null })).toBeNull();
  });

  it('may use the project tools beside its own', () => {
    expect(toolsForRun(['jira_search', 'project_read'], true)).toEqual([
      'jira_search',
      'project_read',
      ...PROJECT_TOOLS.filter((tool) => tool !== 'project_read'),
    ]);
    expect(toolsForRun(['jira_search'], false)).toEqual(['jira_search']);
  });

  it('makes everyday project changes without waiting', () => {
    const allowed = allowedActionsForRun(['outlook_send_mail'], true);
    expect(allowed.has('outlook_send_mail')).toBe(true);
    expect(allowed.has('project_deliverable_update')).toBe(true);
    expect(allowedActionsForRun([], false).has('project_deliverable_update')).toBe(false);
  });
});

describe("a person's decisions on a project", () => {
  it('always wait for the owner, whatever the bot is set to', () => {
    for (const onProject of [true, false]) {
      const allowed = allowedActionsForRun(
        ['project_deliverable_sign_off', 'project_charter_decide'],
        onProject
      );
      expect(allowed.has('project_deliverable_sign_off')).toBe(false);
      expect(allowed.has('project_charter_decide')).toBe(false);
    }
  });
});
