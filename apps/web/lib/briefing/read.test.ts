/**
 * When Home points a person at Connectors (`connectFirst`): nothing of
 * theirs that a briefing reads is connected, and something could be.
 */

import { connectFirst } from './read';

const none = new Set<string>();

describe('pointing a person at Connectors', () => {
  it('does when mail is on offer and nothing of theirs is connected', () => {
    expect(connectFirst(['microsoft', 'jira', 'powerbi'], none)).toBe(true);
  });

  it('does when what they connected is nothing a briefing reads', () => {
    expect(connectFirst(['microsoft', 'powerbi'], new Set(['powerbi']))).toBe(true);
  });

  it('does not once one thing a briefing reads is connected', () => {
    expect(connectFirst(['microsoft', 'jira'], new Set(['jira']))).toBe(false);
  });

  it('does not when the organization offers nothing a briefing reads', () => {
    expect(connectFirst([], none)).toBe(false);
    expect(connectFirst(['powerbi', 'fileshares'], none)).toBe(false);
  });
});
