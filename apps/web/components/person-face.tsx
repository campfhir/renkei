'use client';

/**
 * why: decoration beside the person's name, so it is hidden from a screen
 * reader.
 */

import React, { useState } from 'react';
import { initialsOf } from '@/lib/photos/photo';
import { usePhoto } from './photos';

const SIZES = {
  sm: 'h-6 w-6 text-[10px]',
  md: 'h-8 w-8 text-sm',
  lg: 'h-12 w-12 text-base',
  xl: 'h-24 w-24 text-3xl',
};

export default function PersonFace({
  subject,
  name,
  size = 'md',
  className = '',
}: {
  subject: string;
  /** invariant: the person's name, else their email. */
  name: string;
  size?: keyof typeof SIZES;
  className?: string;
}): React.ReactNode {
  const photo = usePhoto('person', subject);
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span
      aria-hidden="true"
      data-person-face={subject}
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-blue-600 font-semibold text-white ${SIZES[size]} ${className}`}
    >
      {initialsOf(name)}
      {photo && failed !== photo ? (
        // why: a plain <img>: a small picture served by the app's own
        // route.
        <img
          src={photo}
          alt=""
          className="absolute inset-0 h-full w-full object-cover"
          onError={() => setFailed(photo)}
        />
      ) : null}
    </span>
  );
}
