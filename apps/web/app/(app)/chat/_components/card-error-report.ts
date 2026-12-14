'use client';

/**
 * Tell the model a card failed (lib/chat/card-errors.ts), for the mockup
 * card and the preview card alike. A mockup that throws as it loads does
 * so while the reply that showed it is still streaming, and the server
 * writes nothing while a turn runs (409): the report is tried again a
 * little later, until that reply has finished, rather than lost.
 */

import { chatClient } from '@/lib/chat/client';
import type { WidgetModelContextOutcome } from '@/lib/chat/widget-tools';

/** How long to wait between tries while a reply is running, and how many tries in all. */
const RETRY_MS = 2_000;
const TRIES = 90;

export function reportCardError(
  input: { chatId: string; toolUseId: string; error: string; action?: string },
  onOutcome: (outcome: WidgetModelContextOutcome) => void,
  tries = TRIES
): void {
  void chatClient
    .reportCardError(input.chatId, input.toolUseId, input.error, input.action)
    .then(({ data, status }) => {
      if (status === 409 && tries > 1) {
        setTimeout(() => reportCardError(input, onOutcome, tries - 1), RETRY_MS);
        return;
      }
      if (data?.message) onOutcome({ message: data.message, turn: data.turn });
    });
}
