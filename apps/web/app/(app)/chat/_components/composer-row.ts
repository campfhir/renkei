/**
 * why: one set of sizes so the tools, the chips, Stop and Send line up:
 * 32px, and 40px in a narrow composer (a phone, or a chat beside the code
 * pane) where they are pressed by a thumb.
 *
 * invariant: "narrow" is the composer's own width, below 30rem.
 */

export const ROW_HEIGHT = 'h-8 @max-[30rem]:h-10';

export const ICON_BUTTON = `flex ${ROW_HEIGHT} w-8 shrink-0 items-center justify-center rounded-md @max-[30rem]:w-10`;

export const QUIET_BUTTON = `${ICON_BUTTON} text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800`;
