/**
 * The browser's sender for a file uploaded in parts
 * (docs/streaming-uploads-design.md): starts the upload, sends the parts
 * a few at a time with `file.slice` (so the browser never reads the file
 * whole either), sends a part that failed again, and completes. What
 * goes next and when it has failed are upload.model.ts's; this makes the
 * requests and tells the model what happened.
 */

import { isRecord, isString } from '@renkei/guards';
import { reportFetchFailure, sendJsonFull } from '@/lib/fetch-json';
import { uploadFile } from '@/lib/upload-file';
import type { AttachmentView } from '@/lib/chat/views';
import type { UploadView } from './uploads';
import {
  bytesSent,
  init,
  PART_LANES,
  partsToSend,
  readyToComplete,
  reducer,
  retryDelayMs,
  type UploadAction,
  type UploadState,
} from './upload.model';
import { partLength } from './plan';

/** Where an upload lands, as the one-shot upload's query says it. */
export interface UploadHome {
  chatId?: string;
  projectId?: string;
  /** A chat upload that is also made the person's artifact. */
  keep?: boolean;
  mode?: 'always' | 'on_demand';
}

export interface UploadedFile {
  attachment: AttachmentView;
  attached: { mode: 'always' | 'on_demand' } | null;
}

const UPLOADS = '/api/uploads';
const CANCELLED = 'The upload was cancelled.';

/** A part's answer says sending it again can help: the connection or the server stumbled, not the upload. */
function retryable(status: number): boolean {
  return status === 0 || status === 400 || status === 408 || status === 429 || status >= 500;
}

function errorOf(body: unknown, status: number): string {
  return isRecord(body) && isString(body.error) ? body.error : `Upload failed (${status})`;
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function uploadInParts(
  home: UploadHome,
  file: File,
  options: {
    onProgress?: (loaded: number, total: number) => void;
    signal?: AbortSignal;
  } = {}
): Promise<{ data: UploadedFile | null; error: string | null }> {
  const started = await sendJsonFull<{ upload: UploadView }>(UPLOADS, 'POST', {
    filename: file.name,
    contentType: file.type || 'application/octet-stream',
    sizeBytes: file.size,
    ...home,
  });
  const upload = started.data?.upload;
  if (started.error || !upload) return { data: null, error: started.error ?? 'Upload failed' };

  let state: UploadState = init({ plan: upload, stored: upload.parts });
  const dispatch = (action: UploadAction) => {
    state = reducer(state, action);
    options.onProgress?.(bytesSent(state), file.size);
  };
  const cancelled = () => options.signal?.aborted === true;

  const sendPart = async (index: number): Promise<void> => {
    const url = `${UPLOADS}/${upload.id}/parts/${index}`;
    const start = index * upload.partBytes;
    const bytes = file.slice(start, start + (partLength(upload, index) ?? 0));
    try {
      const answer = await uploadFile(url, bytes, {
        headers: { 'Content-Type': 'application/octet-stream' },
        onProgress: (loaded) => dispatch({ type: 'partProgress', index, loaded }),
        signal: options.signal,
      });
      if (answer.status >= 200 && answer.status < 300) {
        dispatch({ type: 'partStored', index });
        return;
      }
      const error = errorOf(answer.body, answer.status);
      reportFetchFailure('PUT', url, answer.status, error);
      dispatch({ type: 'partFailed', index, error, retryable: retryable(answer.status) });
    } catch (error) {
      if (cancelled()) return;
      reportFetchFailure('PUT', url, 0, 'Could not reach the server', error);
      dispatch({
        type: 'partFailed',
        index,
        error: 'Could not reach the server',
        retryable: true,
      });
    }
    // Failed, with attempts left: wait before it is offered again.
    if (state.phase === 'sending') await pause(retryDelayMs(state, index));
  };

  // Each lane takes the next part the model offers until it offers none.
  const lane = async (): Promise<void> => {
    for (;;) {
      if (cancelled()) return;
      const [index] = partsToSend(state, PART_LANES);
      if (index === undefined) return;
      dispatch({ type: 'partSent', index });
      await sendPart(index);
    }
  };
  // A lane that finds nothing to take may stop while another's part is
  // still to fail and be offered again, so the lanes are run until the
  // model says there is nothing left to send.
  while (state.phase === 'sending' && !readyToComplete(state) && !cancelled()) {
    await Promise.all(Array.from({ length: PART_LANES }, lane));
  }

  if (cancelled()) dispatch({ type: 'failed', error: CANCELLED });
  if (state.phase === 'failed' || !readyToComplete(state)) {
    // Given up: the server drops the parts it holds rather than keep them a week.
    void sendJsonFull(`${UPLOADS}/${upload.id}`, 'DELETE', undefined, true);
    return { data: null, error: state.error ?? 'Upload failed' };
  }

  dispatch({ type: 'completeSent' });
  const completed = await sendJsonFull<UploadedFile>(`${UPLOADS}/${upload.id}/complete`, 'POST');
  if (completed.error || !completed.data?.attachment) {
    dispatch({ type: 'failed', error: completed.error ?? 'Upload failed' });
    return { data: null, error: state.error };
  }
  dispatch({ type: 'completed' });
  return {
    data: { attachment: completed.data.attachment, attached: completed.data.attached ?? null },
    error: null,
  };
}
