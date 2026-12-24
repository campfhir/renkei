/**
 * A chip that is one of a few choices: how it reads while it is the one
 * chosen. A module of its own, with no 'use client', so the Projects
 * list — rendered on the server — can call it too.
 */

import { chipClass } from '@renkei/ui';

const CHOSEN =
  'border-blue-600 bg-blue-50 font-medium text-blue-700 dark:border-blue-400 dark:bg-blue-900/30 dark:text-blue-300';

export const choiceChip = (chosen: boolean): string =>
  chosen ? `${chipClass()} ${CHOSEN}` : chipClass();
