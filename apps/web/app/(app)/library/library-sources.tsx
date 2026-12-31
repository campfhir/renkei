'use client';

/**
 * The Sources sheet: what this person's index is built from, a press away
 * from the search. The list is sources-list.tsx and its rules
 * sources.model.ts; this is only the button and the dialog around it.
 */

import React, { useState } from 'react';
import Link from 'next/link';
import Modal from '@/components/modal';
import type { IndexableSource, Source } from './sources.model';
import SourcesList from './sources-list';

export default function LibrarySources({
  addable,
  initial,
  readAt,
  openAtStart,
}: {
  addable: IndexableSource[];
  initial: Source[] | null;
  readAt: number;
  openAtStart: boolean;
}): React.ReactNode {
  const [open, setOpen] = useState(openAtStart);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="text-sm text-gray-600 hover:text-gray-900 hover:underline dark:text-gray-400 dark:hover:text-gray-100"
      >
        Sources
      </button>
      {open && (
        <Modal title="Sources" size="wide" onClose={() => setOpen(false)}>
          {addable.length === 0 && (
            <p className="mb-4 text-sm text-gray-600 dark:text-gray-400">
              Nothing can be added yet. Connect Jira, Confluence or Microsoft 365 on{' '}
              <Link
                href="/preferences/connectors"
                className="text-blue-600 hover:underline dark:text-blue-400"
              >
                Connectors
              </Link>
              .
            </p>
          )}
          <SourcesList addable={addable} initial={initial} readAt={readAt} />
        </Modal>
      )}
    </>
  );
}
