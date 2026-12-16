/**
 * invariant: a slow answer for an older query never shows under a newer one.
 *
 * why: the places in the app (lib/app-index.ts) are matched by the component
 * and handed in with their icons, so this module draws nothing.
 */

import type { LibraryItem } from '@/lib/chat/artifact-library';
import type { SpaceListItem } from '@/lib/chat/sidebar';
import { CHAT_SEARCH_MIN_CHARS, normalizeQuery } from '@/lib/chat/search-text';
import type { ChatListItem } from '@/lib/chat/views';

/** why: from the menu's own list, so the two agree. */
export interface OmniPage {
  label: string;
  href: string;
  icon: string;
}

export interface OmniPlace {
  title: string;
  where: string;
  href: string;
  icon: string;
  section: 'Settings' | 'Connectors' | 'Organization';
}

export interface Result {
  href: string;
  label: string;
  /** invariant: a second line: the space a chat sits in, or the line it was found by. */
  detail?: string;
  icon: string;
}

export interface Section {
  title: string;
  results: Result[];
}

export interface ResultIcons {
  chat: string;
  space: string;
  code: string;
  artifact: string;
}

export type OmniArtifact = Pick<LibraryItem, 'id' | 'filename' | 'summary' | 'chat'>;

/** invariant: a code space has a repository, a chat space none. */
export type OmniSpace = Pick<SpaceListItem, 'id' | 'name' | 'repoFullName'>;

export const LIMITS = { pages: 6, places: 6, spaces: 5, artifacts: 5, chats: 8 };

export interface OmniState {
  query: string;
  open: boolean;
  active: number;
  /** invariant: on a phone the field is folded into a magnifier button until asked for. */
  expanded: boolean;
  /** invariant: null until the whole history is fetched; the menu's recent window stands in. */
  allChats: ChatListItem[] | null;
  /** invariant: what was said, by chat, and only for the `query` it was asked for. */
  said: { query: string; hits: Map<string, string> };
  /** invariant: the library's answer, only for the `query` it was asked for. */
  found: { query: string; items: OmniArtifact[] };
}

export type OmniAction =
  | { type: 'focus' }
  | { type: 'magnifier' }
  | { type: 'type'; value: string }
  | { type: 'move'; delta: 1 | -1; count: number }
  | { type: 'hover'; index: number }
  | { type: 'escape' }
  | { type: 'close' }
  | { type: 'dismiss' }
  | { type: 'navigated' }
  | { type: 'all-chats'; chats: ChatListItem[] }
  | { type: 'said'; query: string; hits: { chatId: string; snippet: string }[] }
  | { type: 'found'; query: string; items: OmniArtifact[] };

export const initialOmni: OmniState = {
  query: '',
  open: false,
  active: 0,
  expanded: false,
  allChats: null,
  said: { query: '', hits: new Map() },
  found: { query: '', items: [] },
};

export function omniReducer(state: OmniState, action: OmniAction): OmniState {
  switch (action.type) {
    case 'focus':
      return { ...state, open: true };
    case 'magnifier':
      return { ...state, open: true, expanded: true };
    case 'type':
      return { ...state, query: action.value, open: true, active: 0 };
    case 'move': {
      if (!action.count) return { ...state, active: 0 };
      return { ...state, active: (state.active + action.delta + action.count) % action.count };
    }
    case 'hover':
      return { ...state, active: action.index };
    case 'escape':
      return state.query
        ? { ...state, query: '', open: false }
        : { ...state, query: '', open: false, expanded: false };
    case 'close':
    case 'navigated':
      return { ...state, query: '', open: false, expanded: false };
    case 'dismiss':
      return { ...state, open: false };
    case 'all-chats':
      return { ...state, allChats: action.chats };
    case 'said':
      return {
        ...state,
        said: {
          query: action.query,
          hits: new Map(action.hits.map((hit) => [hit.chatId, hit.snippet])),
        },
      };
    case 'found':
      return { ...state, found: { query: action.query, items: action.items } };
  }
}

export function queryText(state: Pick<OmniState, 'query'>): string {
  return normalizeQuery(state.query);
}

export function isSearchable(text: string): boolean {
  return text.length >= CHAT_SEARCH_MIN_CHARS;
}

/** invariant: an answer for older text counts for nothing. */
export function currentHits(state: OmniState): Map<string, string> {
  return state.said.query === queryText(state) ? state.said.hits : new Map();
}

export function currentArtifacts(state: OmniState): OmniArtifact[] {
  return state.found.query === queryText(state) ? state.found.items : [];
}

/**
 * why: while the answer for this text is still out, the box says "Searching…"
 * rather than "Nothing matches".
 */
export function saidPending(state: OmniState): boolean {
  const text = queryText(state);
  return isSearchable(text) && state.said.query !== text;
}

export function showing(state: OmniState): boolean {
  return state.open && queryText(state).length > 0;
}

/** invariant: the picked index is held inside the list as it shrinks. */
export function currentIndex(state: OmniState, count: number): number {
  return Math.min(state.active, Math.max(count - 1, 0));
}

export function enterTarget(state: OmniState, flat: readonly Result[]): string | null {
  return flat[currentIndex(state, flat.length)]?.href ?? null;
}

export function withFind(href: string, query: string): string {
  const [path, hash] = href.split('#');
  const search = new URLSearchParams({ find: query }).toString();
  return `${path}?${search}${hash ? `#${hash}` : ''}`;
}

export interface SectionInput {
  query: string;
  artifacts: readonly OmniArtifact[];
  pages: readonly OmniPage[];
  spaces: readonly OmniSpace[];
  chats: readonly ChatListItem[];
  hits: ReadonlyMap<string, string>;

  places: readonly OmniPlace[];
  icons: ResultIcons;
}

export function buildSections(input: SectionInput): Section[] {
  const { query, icons } = input;
  if (!query) return [];
  const needle = query.toLowerCase();
  const has = (text: string | null | undefined) => (text ?? '').toLowerCase().includes(needle);

  const pageResults = input.pages
    .filter((page) => has(page.label))
    .slice(0, LIMITS.pages)
    .map((page) => ({ href: page.href, label: page.label, icon: page.icon }));

  const spaceResults = input.spaces
    .filter((space) => has(space.name))
    .slice(0, LIMITS.spaces)
    .map((space) => ({
      href: space.repoFullName ? `/code/${space.id}` : `/spaces/${space.id}`,
      label: space.name,
      detail: space.repoFullName ?? 'Chat space',
      icon: space.repoFullName ? icons.code : icons.space,
    }));

  const chatResult = (chat: ChatListItem, detail: string | undefined): Result => ({
    href: `/chat/${chat.id}`,
    label: chat.title ?? 'New chat',
    detail,
    icon: chat.spaceKind === 'code' ? icons.code : chat.spaceId ? icons.space : icons.chat,
  });
  const titled = input.chats.filter((chat) => has(chat.title ?? 'New chat') || has(chat.spaceName));
  const titledIds = new Set(titled.map((chat) => chat.id));
  const byTitle = titled.map((chat) => chatResult(chat, chat.spaceName ?? undefined));
  const bySaid = input.chats
    .filter((chat) => input.hits.has(chat.id) && !titledIds.has(chat.id))
    .map((chat) => chatResult(chat, input.hits.get(chat.id)));

  // why: a place that leads to a page already listed under Pages (a connected
  // connector's own page) is not listed twice.
  const pageHrefs = new Set(pageResults.map((page) => page.href));
  const placeResults = (section: OmniPlace['section']) =>
    input.places
      .filter((place) => place.section === section && !pageHrefs.has(place.href))
      .slice(0, LIMITS.places)
      .map((place): Result => ({
        // why: a connector not on the page is searched for in the catalog.
        href:
          section === 'Connectors' && place.href.startsWith('/connectors')
            ? withFind(place.href, query)
            : place.href,
        label: place.title,
        detail: place.where,
        icon: place.icon,
      }));

  const artifactResults = input.artifacts.slice(0, LIMITS.artifacts).map((item): Result => ({
    href: `/chat/artifacts?artifact=${item.id}`,
    label: item.filename,
    detail: item.summary ?? item.chat?.title ?? 'Artifact',
    icon: icons.artifact,
  }));

  const sections: Section[] = [
    { title: 'Chats', results: [...byTitle, ...bySaid].slice(0, LIMITS.chats) },
    { title: 'Artifacts', results: artifactResults },
    { title: 'Spaces', results: spaceResults },
    { title: 'Pages', results: pageResults },
    { title: 'Organization', results: placeResults('Organization') },
    { title: 'Connectors', results: placeResults('Connectors') },
    { title: 'Settings', results: placeResults('Settings') },
  ];
  return sections.filter((section) => section.results.length > 0);
}
