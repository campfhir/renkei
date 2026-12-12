'use client';

/**
 * A face that is pressed to change its photo: the bot's at the top of its
 * page for whoever may change the bot, and the person's own in
 * Preferences. It opens the photo dialog (photo-dialog.tsx), and when a
 * photo is saved or removed the page is read again so every face of it
 * redraws.
 */

import { useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Icon, ICONS } from '@/components/icons';
import PhotoDialog from '@/components/photo-dialog';
import { usePhoto } from '@/components/photos';
import type { PhotoKind } from '@/lib/photos/photo';

export default function FaceButton({
  kind,
  id,
  label,
  title,
  endpoint,
  placeholder,
  children,
}: {
  kind: PhotoKind;
  id: string;
  /** What a screen reader calls the button: "Change its photo". */
  label: string;
  /** The dialog's title. */
  title: string;
  endpoint: string;
  /** The face, large, for the dialog while there is no photo. */
  placeholder: ReactNode;
  /** The face as the page draws it. */
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const current = usePhoto(kind, id);
  return (
    <>
      <button
        type="button"
        aria-label={label}
        title={label}
        onClick={() => setOpen(true)}
        className="group relative shrink-0 rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
      >
        {children}
        <span
          aria-hidden="true"
          className="absolute -right-1 -bottom-1 flex h-5 w-5 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-600 group-hover:text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300 dark:group-hover:text-white"
        >
          <Icon path={ICONS.image} className="h-3 w-3" />
        </span>
      </button>
      {open ? (
        <PhotoDialog
          title={title}
          current={current}
          endpoint={endpoint}
          placeholder={placeholder}
          onClose={() => setOpen(false)}
          onChanged={() => router.refresh()}
        />
      ) : null}
    </>
  );
}
