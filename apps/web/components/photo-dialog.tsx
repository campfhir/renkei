'use client';

/**
 * The dialog that sets a photo, for a bot or for oneself: the picture
 * there is, a button to choose another, Save, and Remove. The chosen file
 * is cropped to its middle square and shrunk here, in the browser
 * (lib/photos/photo.ts says to what), so what is sent is small whatever
 * was picked. What can be pressed when is photo-dialog.model.ts; this
 * reads the file, makes the two calls and draws it.
 */

import { useEffect, useReducer, useRef, type ReactNode } from 'react';
import { isRecord, isString } from '@renkei/guards';
import { Button, Notice } from '@renkei/ui';
import Modal from '@/components/modal';
import { reportFetchFailure } from '@/lib/fetch-json';
import { PHOTO_SIDE, squareCrop } from '@/lib/photos/photo';
import {
  canChoose,
  canRemove,
  canSave,
  chooseLabel,
  initPhotoDialog,
  photoDialogReducer,
  shownPhoto,
} from './photo-dialog.model';

/** The picture cropped square and shrunk, or null when the file is no picture. */
async function shrink(file: File): Promise<Blob | null> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return null;
  }
  const crop = squareCrop(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = PHOTO_SIDE;
  canvas.height = PHOTO_SIDE;
  const context = canvas.getContext('2d');
  if (!context || crop.side === 0) return null;
  context.drawImage(bitmap, crop.x, crop.y, crop.side, crop.side, 0, 0, PHOTO_SIDE, PHOTO_SIDE);
  bitmap.close();
  // WebP keeps a logo's clear background; a browser that cannot write it
  // answers with a PNG, which the server takes as well.
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.9));
}

export default function PhotoDialog({
  title,
  current,
  endpoint,
  placeholder,
  onClose,
  onChanged,
}: {
  title: string;
  /** The address of the photo there is now, or null. */
  current: string | null;
  /** Where the photo is sent (PUT) and taken away (DELETE). */
  endpoint: string;
  /** What is drawn where the photo goes while there is none: the face's letters. */
  placeholder: ReactNode;
  onClose: () => void;
  /** The photo was saved or removed: the page reads who has one again. */
  onChanged: () => void;
}) {
  const [state, dispatch] = useReducer(photoDialogReducer, current, initPhotoDialog);
  const picker = useRef<HTMLInputElement>(null);
  /** The shrunk picture waiting to be saved; the state holds only its preview's address. */
  const waiting = useRef<Blob | null>(null);
  const preview = useRef<string | null>(null);
  useEffect(
    () => () => {
      if (preview.current) URL.revokeObjectURL(preview.current);
    },
    []
  );

  async function choose(file: File) {
    dispatch({ type: 'fileChosen' });
    const blob = await shrink(file);
    if (!blob) {
      dispatch({ type: 'pictureFailed' });
      return;
    }
    if (preview.current) URL.revokeObjectURL(preview.current);
    waiting.current = blob;
    preview.current = URL.createObjectURL(blob);
    dispatch({ type: 'pictureReady', preview: preview.current });
  }

  async function send(method: 'PUT' | 'DELETE', fallback: string) {
    try {
      const response = await fetch(endpoint, {
        method,
        ...(method === 'PUT' && waiting.current
          ? { body: waiting.current, headers: { 'Content-Type': waiting.current.type } }
          : {}),
      });
      if (!response.ok) {
        const answer: unknown = await response.json().catch(() => null);
        const message = isRecord(answer) && isString(answer.error) ? answer.error : fallback;
        reportFetchFailure(method, endpoint, response.status, message);
        dispatch({ type: 'failed', message });
        return;
      }
    } catch (error) {
      reportFetchFailure(method, endpoint, 0, 'Could not reach the server', error);
      dispatch({ type: 'failed', message: 'Could not reach the server.' });
      return;
    }
    onChanged();
    onClose();
  }

  const shown = shownPhoto(state);
  return (
    <Modal title={title} subtitle="Nothing changes until you save." size="sm" onClose={onClose}>
      <div className="flex flex-col items-center gap-4">
        <span className="relative flex h-32 w-32 items-center justify-center overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800">
          {shown ? (
            // Plain <img>: a preview held in this page, or the app's own route.
            <img src={shown} alt="The photo" className="h-full w-full object-cover" />
          ) : (
            placeholder
          )}
        </span>
        <input
          ref={picker}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="sr-only"
          aria-label="Photo file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            // The same file picked twice in a row still reads as a change.
            event.target.value = '';
            if (file) void choose(file);
          }}
        />
        <Button
          variant="secondary"
          disabled={!canChoose(state)}
          onClick={() => picker.current?.click()}
        >
          {chooseLabel(state)}
        </Button>
        <p className="text-center text-xs text-gray-500 dark:text-gray-400">
          It is cropped to a square and shown as a circle. Everyone in your organization can see it.
        </p>
      </div>
      {state.error ? (
        <Notice tone="error" className="mt-3">
          {state.error}
        </Notice>
      ) : null}
      <div className="mt-5 flex items-center justify-between gap-2">
        {state.current ? (
          <Button
            variant="danger"
            disabled={!canRemove(state)}
            onClick={() => {
              dispatch({ type: 'removeStarted' });
              void send('DELETE', 'The photo could not be removed.');
            }}
          >
            {state.phase === 'removing' ? 'Removing…' : 'Remove'}
          </Button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!canSave(state)}
            onClick={() => {
              dispatch({ type: 'saveStarted' });
              void send('PUT', 'The photo could not be saved.');
            }}
          >
            {state.phase === 'saving' ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
