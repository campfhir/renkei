'use client';

/**
 * The vendor's voices for a picker, asked for once `wanted` (the menu is
 * open, the page is up) and remembered for the life of the tab: the menu is
 * built afresh each time it opens, and the list — hundreds of kilobytes —
 * is not worth a wait every time. An older list shows at once and is
 * renewed behind it. `voices` is null until there is a list or an error.
 */

import { useEffect, useState } from 'react';
import { catalogFrom, type VoiceCatalog } from '@/app/(app)/chat/_components/voice-picker.model';
import { voiceClient } from './client';

/** How long a remembered list is taken as it is. */
const FRESH_MS = 10 * 60_000;

const NOTHING_YET: VoiceCatalog = { voices: null, error: null };

let remembered: { catalog: VoiceCatalog; at: number } | null = null;

export function useVoiceCatalog(wanted: boolean): VoiceCatalog {
  const [catalog, setCatalog] = useState<VoiceCatalog>(() => remembered?.catalog ?? NOTHING_YET);
  useEffect(() => {
    if (!wanted) return;
    if (remembered && Date.now() - remembered.at < FRESH_MS) return;
    let cancelled = false;
    void voiceClient.status().then((result) => {
      const next = catalogFrom(result);
      const listed = !next.error && Boolean(next.voices?.length);
      if (listed) remembered = { catalog: next, at: Date.now() };
      // A failed renewal leaves the list the person is already choosing from.
      if (!cancelled && (listed || !remembered)) setCatalog(next);
    });
    return () => {
      cancelled = true;
    };
  }, [wanted]);
  return catalog;
}
