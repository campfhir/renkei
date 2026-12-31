'use client';

/**
 * "Outlook is connected.", said once on the page a person lands on after
 * connecting something, wherever that is: Home, a chat, Connectors. The
 * callback names what was connected in the address
 * (lib/connectors/connect-return.ts); it is read once as the page arrives
 * and taken off the address, so a reload or a shared link does not say it
 * again.
 *
 * On the Connectors page this also keeps where the person came from
 * (`?back=`) for the sign-in they are about to make, or forgets an older
 * one when they opened the page themselves.
 */

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { IconButton, Notice } from '@renkei/ui';
import { Icon, ICONS } from '@/components/icons';
import { connectorEntryFor } from '@/lib/connector-catalog';
import {
  BACK_PARAM,
  CONNECTED_PARAM,
  connectedWords,
  forgetCookie,
  returnCookie,
  withoutConnected,
} from '@/lib/connectors/connect-return';

/** How long the line stays before it goes by itself. */
const SHOWN_MS = 10_000;

/** What was connected, as this page load's address said it: read once, then taken off. */
let arrival: string | null | undefined;

export function connectedArrival(): string | null {
  if (arrival !== undefined) return arrival;
  const { pathname, search, hash } = window.location;
  arrival = new URLSearchParams(search).get(CONNECTED_PARAM);
  if (arrival !== null) {
    window.history.replaceState(
      window.history.state,
      '',
      withoutConnected(`${pathname}${search}${hash}`)
    );
  }
  return arrival;
}

/** The name a person knows it by; one sign-in at Microsoft connects all of Microsoft 365. */
function labelOf(key: string): string | null {
  if (key === 'microsoft') return 'Microsoft 365';
  return connectorEntryFor(key)?.label ?? null;
}

export default function ConnectedNotice() {
  const pathname = usePathname();
  const [words, setWords] = useState<string | null>(null);

  useEffect(() => {
    const key = connectedArrival();
    if (key === null) return;
    setWords(connectedWords(labelOf(key)));
    const timer = setTimeout(() => setWords(null), SHOWN_MS);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (pathname !== '/preferences/connectors') return;
    const back = new URLSearchParams(window.location.search).get(BACK_PARAM);
    document.cookie = back ? returnCookie(back) : forgetCookie();
  }, [pathname]);

  if (!words) return null;
  return (
    // Over the page, so only its button takes a press: what is under the
    // words is still reached.
    <div className="pointer-events-none fixed inset-x-0 top-16 z-30 flex justify-center px-4">
      <Notice tone="success" className="flex items-center gap-3 shadow-lg">
        <span>{words}</span>
        <IconButton
          label="Dismiss"
          size="sm"
          className="pointer-events-auto"
          onClick={() => setWords(null)}
        >
          <Icon path={ICONS.close} className="h-4 w-4" />
        </IconButton>
      </Notice>
    </div>
  );
}
