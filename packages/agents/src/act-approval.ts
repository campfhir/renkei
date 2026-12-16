/**
 * why: an agent run acts on content it did not write (a mail that arrived,
 * a chat message, an API caller's payload), so the engine accepting a batch
 * on the owner's behalf is honored only where the org lets it be
 * (`agentActStepsRequireApproval`, @renkei/settings).
 *
 * invariant: the policy's values. 'externally_triggered' (default): a run
 * an event or a webhook started always waits for a person; one a person
 * started by hand, or a schedule, honors auto-accept. 'all': every batch
 * waits for a person. 'off': auto-accept is always honored.
 *
 * invariant: whatever the agent is allowed, a batch holding one of the
 * organization's locked high-risk tools (@renkei/settings'
 * lockedHighRiskTools, which operators edit) waits for a person, and so
 * does a task from someone the bot is shared with on "ask me first"
 * (asked-by.ts).
 *
 * why: shared between the engine (which decides when a batch is staged)
 * and the web app (which tells owners what auto-accept will and will not
 * cover), so both answer from the same words.
 */

import type { ActApprovalPolicy } from '@renkei/settings';

/**
 * invariant: 'event' is a connector's fan-out and 'api' a webhook from
 * another system. 'manual', 'chat' and 'schedule' are the org's own clock
 * and hand; the engine still treats a manual or chat run started by someone
 * other than the owner as external. 'agent', a run another run chained, is
 * resolved by the engine to the ROOT of its chain before it gets here.
 *
 * security: a kind that could not be resolved reads as external, the
 * fail-closed direction.
 */
export function isExternallyTriggered(triggerKind: string): boolean {
  return triggerKind !== 'manual' && triggerKind !== 'chat' && triggerKind !== 'schedule';
}

export type ToolKindHint = 'read' | 'act' | null;

/** Why a batch waits for a person: an action the agent is not allowed, a locked tool, or the org's policy. */
export type ActApprovalReason = 'owner' | 'high-risk' | 'policy';

export interface ActApprovalInput {
  tools: readonly string[];

  isLocked: (tool: string) => boolean;

  isAllowed: (tool: string) => boolean;
  policy: ActApprovalPolicy;
  externallyTriggered: boolean;
  /**
   * invariant: the task was asked by a person the owner shares the bot with
   * on "ask me first" (asked-by.ts): every change waits for the owner,
   * whatever the bot is allowed.
   */
  ownerDecides?: boolean;
}

/** invariant: null means the batch may be accepted without a person. */
export function actApprovalReason(input: ActApprovalInput): ActApprovalReason | null {
  if (input.tools.some(input.isLocked)) return 'high-risk';
  if (input.ownerDecides || !input.tools.every(input.isAllowed)) return 'owner';
  if (input.policy === 'all') return 'policy';
  if (input.policy === 'externally_triggered' && input.externallyTriggered) return 'policy';
  return null;
}
