'use client';

import ToastStack from '@/components/toast-stack';
import NotificationPermissionNudge from '@/components/notification-permission-nudge';

/**
 * why: one fixed box for everything that lives in a page corner. Two
 * independently `fixed` boxes (the arrival toasts and the notifications
 * nudge) would land on top of each other.
 *
 * why: `flex-col-reverse` with the nudge listed first puts it at the bottom
 * of the column, closest to the screen edge, under whatever arrival toasts
 * are showing. The nudge is a standing action item, not a thing that just
 * happened, and should read as the quieter, more permanent of the two.
 *
 * invariant: `z-30` against the nav. The drawer is z-50 and its menu is
 * z-40, so nothing in this corner can cover the menu somebody just opened
 * to get away from it.
 */
export default function NotificationCorner({
  corner,
  toastsEnabled,
}: {
  corner: 'bottom-left' | 'bottom-right';
  toastsEnabled: boolean;
}) {
  return (
    <div
      className={`fixed bottom-4 z-30 flex w-[22rem] max-w-[calc(100vw-2rem)] flex-col-reverse gap-2 ${
        corner === 'bottom-left' ? 'left-4' : 'right-4'
      }`}
    >
      <NotificationPermissionNudge />
      {toastsEnabled ? <ToastStack /> : null}
    </div>
  );
}
