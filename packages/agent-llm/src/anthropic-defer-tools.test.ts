import { deferToolsOf } from './anthropic';

const row = (over: Partial<Parameters<typeof deferToolsOf>[0]> = {}) => ({
  provider: 'anthropic',
  model: 'claude-fable-5-2',
  base_url: null,
  settings: {},
  ...over,
});

describe('deferToolsOf', () => {
  it('follows the model id on Anthropic itself and on Azure', () => {
    expect(deferToolsOf(row())).toBe(true);
    expect(deferToolsOf(row({ model: 'claude-opus-4-1-20250805' }))).toBe(false);
    expect(deferToolsOf(row({ base_url: 'https://acme.services.ai.azure.com/anthropic' }))).toBe(
      true
    );
  });

  it('leaves another gateway as it was until an admin turns it on', () => {
    const gateway = row({ base_url: 'https://llm.internal.example.com' });
    expect(deferToolsOf(gateway)).toBe(false);
    expect(deferToolsOf({ ...gateway, settings: { toolSearch: 'on' } })).toBe(true);
  });

  it('takes a Foundry deployment with a custom name only when switched on', () => {
    const deployment = row({
      model: 'prod-assistant',
      base_url: 'https://acme.services.ai.azure.com/anthropic',
    });
    expect(deferToolsOf(deployment)).toBe(false);
    expect(deferToolsOf({ ...deployment, settings: { toolSearch: 'on' } })).toBe(true);
  });

  it('lets an admin turn it off for a model that would take it', () => {
    expect(deferToolsOf(row({ settings: { toolSearch: 'off' } }))).toBe(false);
  });

  it('is never on for the OpenAI dialect, whatever the setting says', () => {
    expect(deferToolsOf(row({ provider: 'openai', settings: { toolSearch: 'on' } }))).toBe(false);
  });
});
