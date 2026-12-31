'use client';

/**
 * The offer of the questions about you, above a chat's message box: a bar
 * that opens them in a dialog of their own (about-sheet.tsx) or turns
 * them down, and, once that conversation has saved, a line saying so.
 * Nothing of it is in the thread, so nothing the thread does can close
 * it. When the bar and the line show is about-interview.model.ts.
 */

import { useCallback, useEffect, useReducer } from 'react';
import Link from 'next/link';
import { isRecord } from '@renkei/guards';
import { Button, insetClass } from '@renkei/ui';
import { Icon, ICONS } from '@/components/icons';
import { reportFetchFailure } from '@/lib/fetch-json';
import AboutSheet from './about-sheet';
import { NO_ABOUT_OFFER, aboutOfferReducer, offerShown, savedShown } from './about-interview.model';

const PATH = '/api/preferences/context/survey';

export default function AboutOffer({
  running,
}: {
  /** A reply is being written: the offer is read again when it ends. */
  running: boolean;
}) {
  const [state, dispatch] = useReducer(aboutOfferReducer, NO_ABOUT_OFFER);

  // The offer is made by a reply (the person's third prompt), so it is
  // read when the chat opens and each time one ends, until it stands.
  const settled = state.offered || state.saved;
  useEffect(() => {
    if (running || settled) return;
    let current = true;
    fetch(PATH)
      .then((response) => (response.ok ? response.json() : null))
      .then((body: unknown) => {
        if (current && isRecord(body)) dispatch({ type: 'read', offered: body.offered === true });
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [running, settled]);

  const dismiss = async () => {
    dispatch({ type: 'dismissed' });
    try {
      const response = await fetch(PATH, { method: 'DELETE' });
      if (!response.ok) reportFetchFailure('DELETE', PATH, response.status, 'Not kept');
    } catch (error) {
      reportFetchFailure('DELETE', PATH, 0, 'Could not reach the server', error);
    }
  };
  const close = useCallback(() => dispatch({ type: 'closed' }), []);
  const saved = useCallback(() => dispatch({ type: 'saved' }), []);

  return (
    <>
      {offerShown(state) ? (
        <section
          aria-label="Questions about you"
          className={`${insetClass()} mx-4 mb-2 flex flex-wrap items-center gap-2 py-1.5 pr-1.5 pl-3`}
        >
          <Icon path={ICONS.person} className="h-4 w-4 shrink-0 text-gray-500" />
          <p className="min-w-0 flex-1 basis-48 text-sm">
            To improve your chat results, Renkei would like to ask you a few questions.
          </p>
          <Button variant="quiet" size="sm" onClick={() => void dismiss()}>
            Not now
          </Button>
          <Button size="sm" onClick={() => dispatch({ type: 'opened' })}>
            Answer
          </Button>
        </section>
      ) : null}
      {savedShown(state) ? (
        <p role="status" className="mx-4 mb-2 text-center text-sm text-gray-600 dark:text-gray-300">
          Saved to About you ·{' '}
          <Link
            href="/preferences/profile"
            className="font-medium text-blue-600 dark:text-blue-400"
          >
            Edit
          </Link>
        </p>
      ) : null}
      {state.open ? <AboutSheet onClose={close} onSaved={saved} /> : null}
    </>
  );
}
