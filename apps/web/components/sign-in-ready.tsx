'use client';

import { useEffect } from 'react';

/**
 * Marks a sign-in page once its handlers are attached (`data-sign-in-ready`
 * on <html>), as the shortcut keys do on a signed-in page: a press before
 * that lands nowhere and says nothing, and the browser suite waits for it.
 */
export default function SignInReady() {
  useEffect(() => {
    document.documentElement.dataset.signInReady = 'true';
    return () => {
      delete document.documentElement.dataset.signInReady;
    };
  }, []);
  return null;
}
