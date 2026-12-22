'use client';

import { useSyncExternalStore } from 'react';
import { pageSize } from './subagent-modal.model';

function onResize(changed: () => void): () => void {
  window.addEventListener('resize', changed);
  return () => window.removeEventListener('resize', changed);
}

/** How many tool calls a page of a helper bot's card shows in this window, as it is resized too. */
export function usePageSize(): number {
  return useSyncExternalStore(
    onResize,
    () => pageSize(window.innerHeight),
    () => pageSize(0)
  );
}
