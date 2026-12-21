/**
 * "To finish setting up" on a bot's page (setup-card.tsx), for its owner:
 * what still stands between a bot just made and its first task, each
 * with the one press that deals with it.
 *
 *   - it has access to nothing, so it can look nothing up;
 *   - its job mentions something its owner has not connected;
 *   - nobody has tried it yet.
 *
 * All of it is read off the bot as it is stored, so the card shortens as
 * each is dealt with, and it is gone for good once the bot has worked: a
 * bot that has done a task is set up, however its owner chose to. What
 * the job calls for stays offered on "What it may do" after that.
 *
 * Tested in setup.model.test.ts.
 */

import { withFind } from '@/lib/app-places';
import { withBack } from '@/lib/connectors/connect-return';
import type { ConnectSuggestion } from './permissions.model';

/** How many things to connect the card names; the rest are on "What it may do". */
export const MAX_SETUP_CONNECTS = 2;

export interface SetupInput {
  agentId: string;
  /** The bot's tools as stored, without the ones every bot is given (`withoutGiven`). */
  tools: readonly string[];
  /** Its owner has something connected that the bot could be given. */
  canGive: boolean;
  /** What its job mentions that its owner has not connected (`suggestedToConnect`). */
  toConnect: readonly ConnectSuggestion[];
  /** It has been started at least once, by anyone or anything. */
  hasWorked: boolean;
  /** Where Message goes; null while the bot is off. */
  messageHref: string | null;
}

export interface SetupStep {
  id: string;
  title: string;
  detail: string;
  action: { label: string; href: string };
}

/**
 * The Connectors page opened on a product's offer (`?find=`, which the
 * page answers with that product's way to connect it), coming back to
 * this bot once it is connected.
 */
export function connectForBotHref(agentId: string, label: string): string {
  return withBack(withFind('/connectors', label), `/agents/${agentId}?tab=may`);
}

/** The steps left, in the order to take them; none once the bot has worked. */
export function setupSteps(input: SetupInput): SetupStep[] {
  if (input.hasWorked) return [];
  const steps: SetupStep[] = [];
  if (input.tools.length === 0 && (input.canGive || input.toConnect.length === 0)) {
    steps.push(
      input.canGive
        ? {
            id: 'access',
            title: 'It can’t reach anything yet',
            detail: 'Choose what it may read and what it may change.',
            action: { label: 'Give it access', href: `/agents/${input.agentId}?tab=may` },
          }
        : {
            id: 'access',
            title: 'It can’t reach anything yet',
            detail: 'Nothing of yours is connected. Connect your mail or your tickets first.',
            action: {
              label: 'Connect something',
              href: withBack('/connectors', `/agents/${input.agentId}?tab=may`),
            },
          }
    );
  }
  for (const offer of input.toConnect.slice(0, MAX_SETUP_CONNECTS)) {
    steps.push({
      id: `connect-${offer.key}`,
      title: `${offer.reason}, which you haven’t connected`,
      detail: 'You come back here once it is connected.',
      action: {
        label: `Connect ${offer.label}`,
        href: connectForBotHref(input.agentId, offer.label),
      },
    });
  }
  if (input.messageHref) {
    steps.push({
      id: 'try',
      title: 'Try it',
      detail: 'Send it one message to see how it does.',
      action: { label: 'Message', href: input.messageHref },
    });
  }
  return steps;
}
