'use client';

import { useEffect, useState } from 'react';
import { buttonClass } from '@renkei/ui';
import Modal from '@/components/modal';
import { REAUTHENTICATE_EVENT, reauthenticateHref } from '@/lib/reauthenticate';

/**
 * Offers the sign-in when a change was refused for want of a recent one
 * (lib/fetch-json.ts says so), and comes back to this page afterwards.
 */
export default function ReauthenticatePrompt() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const ask = () => setOpen(true);
    window.addEventListener(REAUTHENTICATE_EVENT, ask);
    return () => window.removeEventListener(REAUTHENTICATE_EVENT, ask);
  }, []);
  if (!open) return null;
  const here = `${window.location.pathname}${window.location.search}`;
  return (
    <Modal title="Sign in again" size="sm" onClose={() => setOpen(false)}>
      <p className="text-sm text-gray-600 dark:text-gray-400">
        This change needs a recent sign-in. Nothing was changed.
      </p>
      <div className="mt-4 flex justify-end">
        <a href={reauthenticateHref(here)} className={buttonClass('primary')}>
          Sign in again
        </a>
      </div>
    </Modal>
  );
}
