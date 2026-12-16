export type ImageCardState = 'waiting' | 'pending' | 'done' | 'failed';

export interface ImageCardLocal {
  loaded: boolean;
  broken: boolean;
  open: boolean;
}

export const initImageCard = (): ImageCardLocal => ({ loaded: false, broken: false, open: false });

export type ImageCardAction =
  { type: 'loaded' } | { type: 'broken' } | { type: 'opened' } | { type: 'closed' };

export function imageCardReducer(state: ImageCardLocal, action: ImageCardAction): ImageCardLocal {
  switch (action.type) {
    case 'loaded':
      return state.loaded ? state : { ...state, loaded: true };
    case 'broken':
      return state.broken ? state : { ...state, broken: true };
    case 'opened':
      return { ...state, open: true };
    case 'closed':
      return { ...state, open: false };
  }
}

/** example: "12s", or "1m 5s" past a minute. */
export function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export interface ImageCardView {
  noun: 'image' | 'animation';
  label: string;
  /** invariant: 'none' while waiting, 'error' (the reason) when failed, otherwise the frame. */
  body: 'none' | 'error' | 'frame';
  errorText: string;
  /** invariant: the picture is in the frame; it may still be loading. */
  showImage: boolean;
  /** invariant: the picture is in and drawn, so the frame fits it and the file's line shows under it. */
  showPicture: boolean;
  brokenNotice: boolean;
  /** invariant: done, but no stored file was found for this call. */
  missingNotice: boolean;
}

export function imageCardView(input: {
  state: ImageCardState;
  animated: boolean;
  hasImage: boolean;
  /** invariant: what the tool answered; on a failure, the reason. */
  resultContent: string | null;
  local: ImageCardLocal;
}): ImageCardView {
  const { state, animated, hasImage, local } = input;
  const noun = animated ? 'animation' : 'image';
  const label =
    state === 'waiting'
      ? `Waiting for permission to generate an ${noun}`
      : state === 'pending'
        ? `Generating ${noun}`
        : state === 'failed'
          ? `${animated ? 'Animation' : 'Image'} could not be generated`
          : `Generated ${noun}`;
  const showImage = state === 'done' && hasImage && !local.broken;
  return {
    noun,
    label,
    body: state === 'waiting' ? 'none' : state === 'failed' ? 'error' : 'frame',
    errorText: input.resultContent || 'The image tool failed.',
    showImage,
    showPicture: showImage && local.loaded,
    brokenNotice: state === 'done' && local.broken,
    missingNotice: state === 'done' && !hasImage,
  };
}
