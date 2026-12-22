'use client';

import { useSyncExternalStore } from 'react';
import { pageSize } from './subagent-modal.model';

function onResize(changed: () => void): () => void {
  window.addEventListener('resize', changed);
  return () => window.removeEventListener('resize', changed);
}

/** How many of a helper bot's calls a page shows in this window (pageSize), as it is resized too. */
export function usePageSize(where: Parameters<typeof pageSize>[0]): number {
  return useSyncExternalStore(
    onResize,
    () => pageSize(where, window.innerHeight),
    () => pageSize(where, 0)
  );
}
