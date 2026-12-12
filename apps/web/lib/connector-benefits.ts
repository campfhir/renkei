/**
 * What a person gets from connecting a product, in one sentence, as the
 * Connectors page offers it ("Connect what you use").
 *
 * The catalog's `summary` is written for an admin deciding whether to
 * switch a connector on: what it covers, and how it is wired. This is for
 * the person about to press Connect, who wants to know what it will do
 * for them. A connector for admins or developers says so first, so nobody
 * else stops to wonder whether they need it.
 *
 * Keyed by capability key. A server or an org of a product (`mirth:east`,
 * `salesforce:prod`) reads as its product; a remote MCP server has no
 * sentence here, and the page shows what its admin wrote about it.
 */

import type { ConnectorEntry } from './connector-catalog';

export const CONNECTOR_BENEFITS: Readonly<Record<string, string>> = {
  jira: 'Ask what is assigned to you and what is stuck, and have work items created and updated for you.',
  jsm: 'See the requests waiting on you, approve them, and check who is on call.',
  'jira-admin':
    'For Jira admins: look up how Jira is set up, and propose changes you apply from a review page.',
  'atlassian-confluence':
    'Find and read pages, and have new ones drafted or existing ones updated.',
  'atlassian-bitbucket':
    'Ask about repositories, commits and pull requests, and follow a pipeline.',
  github: 'Ask about code, pull requests and reviews, and see how a build went.',
  microsoft:
    'Your briefing can include your mail and meetings, and a chat can draft replies and find a time.',
  sharepoint:
    'Find a document or a page by what it says, and have a chat read it, summarise it or draft from it.',
  onedrive: 'Find your own files, and have a chat read them or save new ones.',
  teams: 'Catch up on chats and channels, and send a message as you.',
  onenote: 'Find what is in your notebooks, and add to them.',
  'entra-developer':
    'For developers and app owners: set up app registrations, and who has which role in them.',
  fabric: 'Browse workspaces, lakehouses and their tables, and read notebooks and pipelines.',
  powerbi: 'Your reports and their numbers, as charts in a chat.',
  salesforce: 'Find and update records, log activity, and run reports and dashboards.',
  'salesforce-admin':
    'For Salesforce admins: see how objects and fields are set up, and propose new ones.',
  webex: 'Catch up on spaces and meetings, and send a message as you.',
  zoom: 'Find what was said in a meeting from its recording, transcript or summary, and schedule one.',
  onbase: 'Find documents by their keywords, and read them.',
  'onbase-admin': 'For OnBase admins: set up document types and keywords, and who may use them.',
  fileshares: 'Files on your organization’s file shares, found and read with your own sign-in.',
  mirth: 'Check channels, messages and alerts on a Mirth Connect server, with your own account.',
  admanager:
    'Unlock an account, reset a password or change group membership, with your own technician sign-in.',
};

/** The product a capability key belongs to: the part before a server's or an org's own key. */
function productOf(capabilityKey: string): string {
  const colon = capabilityKey.indexOf(':');
  return colon > 0 ? capabilityKey.slice(0, colon) : capabilityKey;
}

/**
 * The sentence for an entry: its own, its product's, or, for a connector
 * nobody wrote one for (a remote MCP server), the catalog's summary.
 */
export function benefitOf(entry: Pick<ConnectorEntry, 'capabilityKey' | 'summary'>): string {
  return (
    CONNECTOR_BENEFITS[entry.capabilityKey] ??
    CONNECTOR_BENEFITS[productOf(entry.capabilityKey)] ??
    entry.summary
  );
}
