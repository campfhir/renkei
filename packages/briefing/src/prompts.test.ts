import { CONNECTOR_SUMMARIES, summaryFor } from './prompts';

describe('a connector’s summary, as the organization has it', () => {
  it('is the built-in one when the organization said nothing', () => {
    expect(summaryFor('jira', {})).toBe(CONNECTOR_SUMMARIES.jira);
  });

  it('is none for a connector kept out of briefings', () => {
    expect(summaryFor('jira', { jira: { allowed: false, lookFor: null } })).toBeNull();
    // invariant: its own words do not bring it back.
    expect(
      summaryFor('jira', { jira: { allowed: false, lookFor: 'Anything urgent.' } })
    ).toBeNull();
  });

  it('looks for what the organization wrote, under the built-in name and limits', () => {
    const summary = summaryFor('zoom', { zoom: { allowed: true, lookFor: 'Only decisions.' } });
    expect(summary).toEqual({ ...CONNECTOR_SUMMARIES.zoom, lookFor: 'Only decisions.' });
    expect(summary?.toolCalls).toBe(24);
  });

  it('is none for a connector that offers no summary, whatever the organization wrote', () => {
    expect(summaryFor('onbase', { onbase: { allowed: true, lookFor: 'Everything.' } })).toBeNull();
  });
});
