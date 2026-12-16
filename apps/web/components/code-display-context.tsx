'use client';

/**
 * why: the person's Appearance preference (ThemePrefs.codeLineNumbers) is
 * read once by the tenant layout and handed down here, so every place that
 * renders the chat's Markdown (the thread, a sub-agent's transcript, a
 * code space's README) agrees without threading it through its own props.
 *
 * why: a layout does not re-render on a client-side navigation, but it
 * does when the page is asked for again. A change saved on the Preferences
 * page, or made by the chat's model on the person's word, is announced
 * (lib/preferences-events.ts) and the shell refreshes
 * (app/(app)/preferences-sync.tsx), so the gutter follows without a full
 * load.
 */

import { createContext, useContext } from 'react';

const CodeLineNumbersContext = createContext(false);

export const CodeLineNumbersProvider = CodeLineNumbersContext.Provider;

export function useCodeLineNumbers(): boolean {
  return useContext(CodeLineNumbersContext);
}
