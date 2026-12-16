/**
 * why: split out of `connector-icon.tsx` so it can be tested. A mark that fails
 * to resolve degrades to a built-in glyph, silently and per-user, which is the
 * kind of breakage nobody reports and everybody sees. Renaming or removing an
 * SVG is a routine thing to do; noticing that a card quietly stopped showing
 * its logo is not.
 *
 * invariant: the filename in `public/connector-logos/` and the capabilityKey
 * are DIFFERENT NAMESPACES. `capabilityKey` is persisted in org settings as
 * `disabledConnectors` and gates tool registration, so renaming a key to match
 * a file re-enables that connector for every org that had switched it off.
 * Assets are cheap to rename; the key is not.
 */

import { productOfKey } from '@/lib/connectors/instance-keys';

/**
 * invariant: only the capabilities whose mark is NOT named after the
 * capability.
 */
export const LOGO_FILE: Record<string, string> = {
  // why: Confluence is provisioned as 'atlassian-confluence', the suite prefix
  // its OAuth app carries, but its mark is the product logo, named for the
  // product.
  'atlassian-confluence': 'confluence',
  // why: Bitbucket has the same suite-prefix key and the same product-named
  // mark.
  'atlassian-bitbucket': 'bitbucket',
  // why: Jira Administration is a separate connector/capability key from
  // 'jira', but the same product and the same mark, the onbase-admin
  // arrangement.
  'jira-admin': 'jira',
  // invariant: Service Management has a mark of its own, named for the two
  // together.
  jsm: 'jira-jsm',
  // why: OnBase Administration is a separate connector/capability key from
  // 'onbase', but the same Hyland product and the same mark.
  'onbase-admin': 'onbase',
  // why: Entra Developer is a second Entra app registration on its own key. The
  // company mark is the honest picture for a directory-level product, the same
  // reasoning the enterprise-directory panel gives for 'microsoft'.
  'entra-developer': 'microsoft',
  fabric: 'microsoft',
  powerbi: 'microsoft',
  // why: the WebEx bot is a second registration of the same product.
  'webex-bot': 'webex',
  // why: Salesforce Admin is a separate connector/capability key from
  // 'salesforce', but the same product and the same mark.
  'salesforce-admin': 'salesforce',
  // invariant: Renkei's own built-in surfaces wear Renkei's mark, one file for
  // many keys.
  cards: 'renkei',
  projects: 'renkei',
  agents: 'renkei',
  'batch-jobs': 'renkei',
  logs: 'renkei',
  'user-memory': 'renkei',
  deployments: 'renkei',
  sandbox: 'renkei',
};

/**
 * why: marks requested by an explicit `logo` prop rather than by any capability
 * key, listed so the existence test can see them. A capability key is not
 * always one product: 'microsoft' covers Outlook and the enterprise directory.
 * Same gate, different pictures.
 */
export const EXTRA_LOGOS = ['outlook', 'microsoft', 'jira-jsm', 'atlassian', 'directory'] as const;

/**
 * invariant: marks we deliberately do not ship, which render the built-in
 * glyph. `knowledge`, `web-search`, `voice` and `mistral-ocr` are our own
 * surfaces rather than products, each with a built-in glyph that says what it
 * does. The other built-in surfaces (cards, agents, batch jobs, logs, memory,
 * the sandbox) are mapped to Renkei's own mark in LOGO_FILE instead.
 *
 * why: `directory` is NOT here. It has no vendor logo either, since it names a
 * Renkei bundle of Graph scopes, not a Microsoft product, but a real asset
 * beats a fallback for something rendered on every visit, so it ships original
 * artwork instead. The glyph case for it stays in connector-icon.tsx as the
 * degradation path, same as every other mark.
 */
export const GLYPH_ONLY = new Set([
  'knowledge',
  'fileshares',
  // why: web search is a Renkei surface over an Azure deployment, not a product
  // of its own, and drawing Bing's or Azure's mark for it would claim more than
  // it is.
  'web-search',
  // why: the OCR stage is a Renkei pipeline stage, not a vendor product.
  // Mistral's mark would claim the wrong thing for a stage that happens to call
  // it.
  'mistral-ocr',
  // why: voice is the chat speaking and listening through an org-provisioned
  // speech service. Drawing that vendor's mark would name the wrong thing.
  'voice',
  // todo: no ManageEngine mark has been vetted for ADManager Plus yet. The
  // built-in glyph renders until one is added.
  'admanager',
  // why: MCP servers are whatever the org lists, not one product, so no mark
  // fits.
  'mcp',
]);

/**
 * why: marks drawn in black vanish on a dark card, so they render inverted in
 * dark mode.
 *
 * vendor: an SVG loaded through <img> cannot see the page's theme (it is the
 * `data-theme` attribute, not the system setting), so the page inverts it
 * rather than the file switching itself.
 */
export const INVERT_ON_DARK = new Set(['github']);

/**
 * invariant: explicit prop first, then the known-mismatch table, then the key
 * itself.
 */
export function resolveLogoFile(capabilityKey: string, logo?: string): string {
  // invariant: a server that is a connector of its own carries its product's
  // mark.
  const product = productOfKey(capabilityKey);
  return logo ?? LOGO_FILE[product] ?? product;
}
