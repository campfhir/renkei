'use client';

/**
 * What a press on a file reference in a reply does (lib/chat/file-links.ts).
 * A chat with a checkout provides it — the code project's thread opens the
 * file at that place in its code pane — and every place that renders the
 * chat's Markdown under it reads it here, the way the line-number gutter
 * is read (code-display-context.tsx). With none provided there is nowhere
 * to open a file, and the reference is drawn as text rather than as a link
 * that leads nowhere.
 */

import { createContext, useContext } from 'react';
import type { FileLink } from '@/lib/chat/file-links';

export type OpenFileLink = (link: FileLink) => void;

const FileLinkContext = createContext<OpenFileLink | null>(null);

export const FileLinkProvider = FileLinkContext.Provider;

export function useOpenFileLink(): OpenFileLink | null {
  return useContext(FileLinkContext);
}
