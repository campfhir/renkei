'use client';

/**
 * invariant: with none provided there is nowhere to open a file, and the
 * reference is drawn as text rather than as a link that leads nowhere.
 */

import { createContext, useContext } from 'react';
import type { FileLink } from '@/lib/chat/file-links';

export type OpenFileLink = (link: FileLink) => void;

const FileLinkContext = createContext<OpenFileLink | null>(null);

export const FileLinkProvider = FileLinkContext.Provider;

export function useOpenFileLink(): OpenFileLink | null {
  return useContext(FileLinkContext);
}
