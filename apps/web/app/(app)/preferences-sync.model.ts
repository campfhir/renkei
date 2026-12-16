/**
 * why: the shell asks the server for the page again only when a document it
 * renders from moved. Voice, notifications and the rest have their own
 * readers and cost the shell nothing.
 *
 * why: a browser that missed the live event (it reconnected, or the turn ran
 * on another replica) still sees the call in the turn's rows, and announces
 * the change itself.
 */

export const SET_PREFERENCES_TOOL = 'renkei_set_preferences';

const SHELL_DOCUMENTS: ReadonlySet<string> = new Set([
  'theme',
  'notifications',
  'coachMarks',
  'chatArchive',
  'image',
  'chatModel',
  'codeModel',
  'codeWatch',
  'defaultTools',
]);

export function shellRefreshes(documents: readonly string[]): boolean {
  return documents.some((name) => SHELL_DOCUMENTS.has(name));
}

/** why: the theme rides on the shell: its mode and the gutter are applied from the fresh render. */
export function themeChanged(documents: readonly string[]): boolean {
  return documents.includes('theme');
}

/** why: the thread's voice menu holds its own copy of the voice settings. */
export function voiceReloads(documents: readonly string[]): boolean {
  return documents.includes('voice');
}

/**
 * why: the tools dialog holds its own copy of the default toolsets, and forgets
 * it so the next opening shows the defaults as they now are.
 */
export function defaultToolsReload(documents: readonly string[]): boolean {
  return documents.includes('defaultTools');
}

interface CallBlock {
  type: string;
  name?: string;
  input?: unknown;
}

interface TurnMessage {
  turnId: string | null;
  blocks: readonly CallBlock[];
}

/**
 * invariant: every document a patch could name; a call the page cannot read is
 * taken to have touched them all.
 */
const ANY_DOCUMENT: readonly string[] = ['theme', 'voice', ...SHELL_DOCUMENTS].filter(
  (name, index, all) => all.indexOf(name) === index
);

/**
 * why: a call that was refused or failed names its documents all the same:
 * re-reading preferences that did not move costs a request and shows
 * nothing wrong.
 */
export function documentsChangedIn(messages: readonly TurnMessage[], turnId: string): string[] {
  const named = new Set<string>();
  for (const message of messages) {
    if (message.turnId !== turnId) continue;
    for (const block of message.blocks) {
      if (block.type !== 'tool_use' || block.name !== SET_PREFERENCES_TOOL) continue;
      const input = block.input;
      const keys =
        typeof input === 'object' && input !== null && !Array.isArray(input)
          ? Object.keys(input)
          : [];
      for (const key of keys.length > 0 ? keys : ANY_DOCUMENT) named.add(key);
    }
  }
  return [...named];
}
