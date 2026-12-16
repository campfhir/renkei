/**
 * why: cards render only for what the organization has set up, so a browser
 * run cannot see them all (e2e/connector-logos.spec.ts checks the ones that
 * render). Reading each card's source catches a heading that lost its mark
 * whatever the org runs. Mirth Connect, File shares, ADManager Plus and
 * Browser secrets once had none.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = __dirname;

/** why: the secrets card draws its own <h2> instead of a ConnectorHeading. */
function cardFiles(): string[] {
  return readdirSync(DIR)
    .filter((file) => file.endsWith('.tsx') && file !== 'connector-shell.tsx')
    .filter((file) => {
      const source = readFileSync(join(DIR, file), 'utf8');
      return source.includes('<ConnectorHeading') || file === 'sandbox-secrets-body.tsx';
    });
}

describe('connector cards', () => {
  it('finds the cards', () => {
    expect(cardFiles()).toEqual(
      expect.arrayContaining([
        'mirth-connector.tsx',
        'fileshares-connector.tsx',
        'admanager-connector.tsx',
        'sandbox-secrets-body.tsx',
        'salesforce-connector.tsx',
        'github-connector.tsx',
      ])
    );
  });

  it('gives every card heading a connector mark', () => {
    const missing = cardFiles().filter(
      (file) => !readFileSync(join(DIR, file), 'utf8').includes('<ConnectorIcon')
    );
    expect(missing).toEqual([]);
  });
});
