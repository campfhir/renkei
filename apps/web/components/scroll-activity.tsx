'use client';

/**
 * why: the `[data-scrolling]` attribute feeds the CSS (globals.css, beside
 * `scrollbar-color`/`::-webkit-scrollbar-thumb`) that keeps every scroll
 * track in the app invisible at rest and shown only on hover, keyboard
 * focus inside it, or a scroll: never a second border sitting beside a
 * panel's own edge.
 *
 * vendor: `scroll` does not bubble, but it does reach a capturing listener
 * on `document` as it fires on each scrolled descendant. So one listener
 * for the whole app, mounted once, rather than one per `overflow-auto` div.
 */

import { useEffect } from 'react';

const CLEAR_AFTER_MS = 800;

export default function ScrollActivity() {
  useEffect(() => {
    const timeouts = new WeakMap<Element, ReturnType<typeof setTimeout>>();
    const onScroll = (event: Event) => {
      const target = event.target;
      // vendor: the page's own scroll fires with `document` as the target;
      // the attribute belongs on the element that paints a track.
      const element =
        target instanceof Document
          ? document.documentElement
          : target instanceof Element
            ? target
            : null;
      if (!element) return;
      element.setAttribute('data-scrolling', '');
      const pending = timeouts.get(element);
      if (pending) clearTimeout(pending);
      timeouts.set(
        element,
        setTimeout(() => element.removeAttribute('data-scrolling'), CLEAR_AFTER_MS)
      );
    };
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => document.removeEventListener('scroll', onScroll, true);
  }, []);

  return null;
}
