/**
 * why: pure data in its own module, for the same reason microsoft-scopes.ts is.
 * A client component imports it, and the web suite does not transform JSX, so
 * anything worth asserting cannot live inside a component file.
 *
 * invariant: this is a partition of MICROSOFT_SCOPE_GROUPS, not a second
 * taxonomy. A group assigned to no product renders on no card, so the
 * capability silently becomes ungrantable while remaining in the ceiling and in
 * the authorize URL. Nothing enforces it but microsoft-products.test.ts.
 */

import { MICROSOFT_SCOPE_GROUPS, MICROSOFT_SCOPE_OPTIONS } from '@/lib/microsoft-scopes';
import type { ScopeGroup, ScopeOption } from '@/lib/scope-catalog';

export interface MicrosoftProduct {
  /** invariant: unique, since it keys the extras map and the React list. */
  id: string;
  /**
   * invariant: the capability-registry key this product's tools are gated on.
   * Outlook and the directory share 'microsoft': the connector config and the
   * registry treat mail and directory lookups as one connector.
   */
  capabilityKey: string;
  /**
   * why: the mark is not the capability key. 'microsoft' as a key covers both
   * Outlook and the directory, and those are different pictures.
   */
  logo: string;
  title: string;
  summary: string;
  groupIds: string[];
}

export const MICROSOFT_PRODUCTS: MicrosoftProduct[] = [
  {
    id: 'outlook',
    capabilityKey: 'microsoft',
    logo: 'outlook',
    title: 'Outlook',
    summary: 'Mail, calendar and Microsoft To Do — read and searched live as you.',
    groupIds: ['mail', 'calendar', 'tasks'],
  },
  {
    id: 'onedrive',
    capabilityKey: 'onedrive',
    logo: 'onedrive',
    title: 'OneDrive',
    summary: 'Your own files and folders, plus anything colleagues have shared with you.',
    groupIds: ['files'],
  },
  {
    id: 'sharepoint',
    capabilityKey: 'sharepoint',
    logo: 'sharepoint',
    title: 'SharePoint',
    summary: 'Sites, pages and document libraries.',
    groupIds: ['sharepoint'],
  },
  {
    id: 'teams',
    capabilityKey: 'teams',
    logo: 'teams',
    title: 'Teams',
    summary:
      'Chats, teams and channels — read and searched live as you, messages sent only on your ' +
      'say-so, and who is available right now. Nothing is indexed.',
    groupIds: ['teams'],
  },
  {
    id: 'onenote',
    capabilityKey: 'onenote',
    logo: 'onenote',
    title: 'OneNote',
    summary:
      'Your notebooks, and the shared ones on SharePoint sites and in your teams — pages read ' +
      'live, new pages and notes written on request.',
    groupIds: ['onenote'],
  },
  {
    id: 'enterprise',
    capabilityKey: 'microsoft',
    // why: not 'microsoft'. The card containing this panel already shows that
    // mark, and a panel wearing its parent's logo reads as a duplicate rather
    // than a product. directory.svg is our own artwork; see its comment.
    logo: 'directory',
    title: 'Enterprise directory',
    summary:
      'Organization-wide lookups: colleagues, job titles, managers, groups and mailing lists.',
    groupIds: ['directory'],
  },
];

export function groupsOfProduct(product: MicrosoftProduct): ScopeGroup[] {
  return MICROSOFT_SCOPE_GROUPS.filter((group) => product.groupIds.includes(group.id));
}

export function optionsOfProduct(product: MicrosoftProduct): ScopeOption[] {
  return MICROSOFT_SCOPE_OPTIONS.filter((option) => product.groupIds.includes(option.group));
}
