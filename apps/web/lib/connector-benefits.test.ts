import { userConnectableConnectors } from './connector-catalog';
import { CONNECTOR_BENEFITS, benefitOf } from './connector-benefits';

describe('what a person gets from connecting a product', () => {
  it('is said for every connector a person connects themselves', () => {
    const missing = userConnectableConnectors()
      .map((entry) => entry.capabilityKey)
      .filter((key) => !(key in CONNECTOR_BENEFITS));
    expect(missing).toEqual([]);
  });

  it('is one sentence, short enough for a row', () => {
    const sentences = Object.entries(CONNECTOR_BENEFITS);
    expect(sentences.filter(([, sentence]) => sentence.length > 110).map(([key]) => key)).toEqual(
      []
    );
    expect(sentences.filter(([, sentence]) => !sentence.endsWith('.')).map(([key]) => key)).toEqual(
      []
    );
  });

  it("reads a server or an org as its product's", () => {
    expect(benefitOf({ capabilityKey: 'mirth:east', summary: 'East.' })).toBe(
      CONNECTOR_BENEFITS.mirth
    );
    expect(benefitOf({ capabilityKey: 'salesforce-admin:prod', summary: 'Prod.' })).toBe(
      CONNECTOR_BENEFITS['salesforce-admin']
    );
  });

  it('falls back to what the admin wrote for a server nobody wrote a sentence for', () => {
    expect(benefitOf({ capabilityKey: 'mcp-acme', summary: 'Policies and claims.' })).toBe(
      'Policies and claims.'
    );
  });
});
