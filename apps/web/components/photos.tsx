'use client';

/**
 * Who has a photo, handed to every page once (app/(app)/layout.tsx reads
 * it) so a face drawn anywhere (a list of bots, a chat's members, the
 * account button) knows whether to ask for a picture without each screen
 * carrying the answer to it. A face outside the provider, or of someone
 * with no photo, shows its letters.
 */

import { createContext, useContext, type ReactNode } from 'react';
import { photoAddress, photoKey, type PhotoKind } from '@/lib/photos/photo';

const Photos = createContext<Record<string, string>>({});

export function PhotosProvider({
  photos,
  children,
}: {
  /** `agent:<id>` or `person:<subject>` to when the photo was set (lib/photos/store.ts). */
  photos: Record<string, string>;
  children: ReactNode;
}) {
  return <Photos.Provider value={photos}>{children}</Photos.Provider>;
}

/** The address of this bot's or person's photo, or null when they have none. */
export function usePhoto(kind: PhotoKind, id: string): string | null {
  const version = useContext(Photos)[photoKey(kind, id)];
  return version ? photoAddress(kind, id, version) : null;
}
