'use client';

/**
 * A bot's round badge, the same wherever the bot appears: the photo its
 * owner chose (components/photos.tsx), or its letters on its own colour
 * (lib/bots/bot-face.ts). Decoration beside the bot's name, so it is
 * hidden from a screen reader.
 */

import React, { useState } from 'react';
import { botFace } from '@/lib/bots/bot-face';
import { usePhoto } from './photos';

const TONES = [
  'bg-sky-100 text-sky-800 dark:bg-sky-900/60 dark:text-sky-200',
  'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200',
  'bg-violet-100 text-violet-800 dark:bg-violet-900/60 dark:text-violet-200',
  'bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200',
  'bg-rose-100 text-rose-800 dark:bg-rose-900/60 dark:text-rose-200',
  'bg-teal-100 text-teal-800 dark:bg-teal-900/60 dark:text-teal-200',
];

const SIZES = {
  sm: 'h-6 w-6 text-[10px]',
  md: 'h-9 w-9 text-xs',
  lg: 'h-12 w-12 text-base',
};

export default function BotFace({
  id,
  name,
  size = 'md',
  className = '',
}: {
  id: string;
  name: string;
  size?: keyof typeof SIZES;
  className?: string;
}): React.ReactNode {
  const face = botFace(id, name);
  const photo = usePhoto('agent', id);
  // A photo that does not load leaves the letters, which are under it anyway.
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span
      aria-hidden="true"
      data-bot-face={id}
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold ${SIZES[size]} ${TONES[face.tone]} ${className}`}
    >
      {face.letters}
      {photo && failed !== photo ? (
        // Plain <img>: a small picture served by the app's own route.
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
