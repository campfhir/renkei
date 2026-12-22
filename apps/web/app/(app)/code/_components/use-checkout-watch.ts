'use client';

/**
 * The code pane's ear on its checkout: one EventSource on `…/files/watch`
 * while the pane is on screen, and what flashes for what it says. What an
 * event means is checkout-watch.model.ts's.
 *
 * The route answers 204 when there is nothing to follow (no checkout yet,
 * or its sandbox asleep), which closes the EventSource for good. It is
 * opened again while a reply is being written, since that is when a
 * checkout is made or its sandbox wakes, and whenever `askKey` changes
 * (a turn ended). It is let go while the browser tab is hidden: `ready`
 * comes first on every new one, and the pane reads everything then, so
 * nothing in between is missed.
 */

import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';
import {
  RETRY_MS,
  checkoutEvent,
  flashReducer,
  flashesOf,
  nextTick,
  noFlashes,
  type CheckoutEvent,
  type FlashKind,
} from './checkout-watch.model';

export interface CheckoutWatch {
  /** What is flashing now: files, and the folders above them. */
  flashes: ReadonlyMap<string, FlashKind>;
  saveSent: (path: string) => void;
  saveEnded: (path: string, ok: boolean) => void;
}

export function useCheckoutWatch({
  url,
  running,
  askKey,
  flash,
  onEvent,
}: {
  /** The watch's address; null follows nothing. */
  url: string | null;
  /** A reply is being written. */
  running: boolean;
  askKey: number;
  /** The person wants changed files to flash. */
  flash: boolean;
  onEvent: (event: CheckoutEvent) => void;
}): CheckoutWatch {
  const [state, dispatch] = useReducer(flashReducer, noFlashes);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const flashRef = useRef(flash);
  flashRef.current = flash;
  const runningRef = useRef(running);
  runningRef.current = running;
  /** Open a stream if there is none; set while there is an address to open. */
  const ask = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!url) return;
    let source: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    // Too large to follow stays so: the turn-end reads carry on alone.
    let unwatched = false;
    const drop = () => {
      clearTimeout(retry);
      source?.close();
      source = null;
    };
    const open = () => {
      if (source || unwatched || document.hidden) return;
      clearTimeout(retry);
      const opened = new EventSource(url);
      source = opened;
      opened.onmessage = (message: MessageEvent<unknown>) => {
        const event = checkoutEvent(message.data);
        if (!event) return;
        if (event.type === 'unwatched') {
          unwatched = true;
          drop();
          return;
        }
        onEventRef.current(event);
        if (event.type === 'changed' && flashRef.current) {
          dispatch({ type: 'changed', changes: event.changes, at: Date.now() });
        }
      };
      opened.onerror = () => {
        // Still connecting: the browser is trying again by itself.
        if (opened.readyState !== EventSource.CLOSED || source !== opened) return;
        source = null;
        if (runningRef.current) retry = setTimeout(open, RETRY_MS);
      };
    };
    const onVisibility = () => (document.hidden ? drop() : open());
    ask.current = open;
    open();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      ask.current = () => undefined;
      document.removeEventListener('visibilitychange', onVisibility);
      drop();
    };
  }, [url]);

  useEffect(() => ask.current(), [running, askKey]);

  useEffect(() => {
    if (!flash) dispatch({ type: 'cleared' });
  }, [flash]);

  const tick = nextTick(state);
  useEffect(() => {
    if (tick === null) return;
    const timer = setTimeout(
      () => dispatch({ type: 'ticked', at: Math.max(tick, Date.now()) }),
      Math.max(0, tick - Date.now())
    );
    return () => clearTimeout(timer);
  }, [tick]);

  const flashes = useMemo(() => flashesOf(state), [state]);
  const saveSent = useCallback((path: string) => dispatch({ type: 'saveSent', path }), []);
  const saveEnded = useCallback(
    (path: string, ok: boolean) => dispatch({ type: 'saveEnded', path, ok, at: Date.now() }),
    []
  );
  return { flashes, saveSent, saveEnded };
}
