'use client';

/**
 * why: who has a photo is handed to every page once (app/(app)/layout.tsx
 * reads it), so a face drawn anywhere knows whether to ask for a picture
 * without each screen carrying the answer to it.
 *
 * invariant: a face outside the provider, or of someone with no photo,
 * shows its letters.
 */

import { createContext, useContext, type ReactNode } from 'react';
import { photoAddress, photoKey, type PhotoKind } from '@/lib/photos/photo';

const Photos = createContext<Record<string, string>>({});

export function PhotosProvider({
  photos,
  children,
}: {
  /**
   * invariant: `agent:<id>` or `person:<subject>` to when the photo was set
   * (lib/photos/store.ts).
   */
  photos: Record<string, string>;
  children: ReactNode;
}) {
  return <Photos.Provider value={photos}>{children}</Photos.Provider>;
}

export function usePhoto(kind: PhotoKind, id: string): string | null {
  const version = useContext(Photos)[photoKey(kind, id)];
  return version ? photoAddress(kind, id, version) : null;
}
