/**
 * why: a pause parks its run as 'waiting' and puts a card on the owner's feed.
 * The web feed's decision route used to own both the claim semantics and the
 * wake, so nothing else could offer the same thing without copying them, and an
 * agent that pauses for a person is not much use to someone working through a
 * chat client that cannot answer it. So the semantics live here, once, and the
 * route and the MCP tools are both callers.
 *
 * invariant: the card's optimistic `suggested → approved|declined|answered`
 * claim is the single arbiter. The engine and the timeout sweep race through
 * the same UPDATE, and the loser of a concurrent decision is told so rather
 * than silently overwriting a decision that already stands.
 *
 * invariant: run-status transitions belong to the engine alone. A decision
 * claims the card and enqueues {runId}; the worker reads the card and resolves
 * the pause.
 *
 * invariant: a failed enqueue does not roll the decision back. The claim is
 * durable, and the approval sweep's decided-but-stuck arm resumes the run
 * within minutes, so the honest answer is "decided, resuming shortly", never
 * "it did not happen".
 */

import { getDataStore, type PendingCardRecord } from '@renkei/db';
import { isUuid } from '@/lib/uuid';
import { ORGANIZATION_BOT_SUBJECT } from '@renkei/agents';
import { isOrganizationAdmin } from './organization-bots';
import type { QueueProducer } from '@renkei/queue';
import {
  MAX_QUESTION_ANSWER_CHARS,
  checkQuestionAnswers,
  flattenFormFields,
  parseFormNodes,
  parseStoredActions,
  type FormNode,
  type QuestionAnswerIssue,
  type StagedAction,
} from '@renkei/agents';

export interface PendingApproval {
  cardId: string;
  runId: string;
  agentId: string;
  agentName: string;
  /** example: "Sunday Deep Sweep — wants to make 2 changes". */
  title: string;

  summary: string;
  /** invariant: in the order the executor would run them. */
  actions: StagedAction[];
  raisedAt: string;
  /**
   * invariant: when the wait runs out and the run treats it as denied. Null
   * only for a card whose run has since stopped waiting.
   */
  waitingUntil: string | null;
}

export function batchProposalOf(suggestedAction: unknown): StagedAction[] {
  if (typeof suggestedAction !== 'object' || suggestedAction === null) return [];
  const proposal: { actions?: unknown } = suggestedAction;
  return parseStoredActions(proposal.actions);
}

/**
 * invariant: oldest first, since the one that has been waiting longest is the
 * one about to time out.
 *
 * security: scoped by construction. The engine writes `owner_subject` as whose
 * decision it is (the run's owner; for the organization's bot the person who
 * asked it, and `org:bots`, any admin's, when nobody did), so someone else's
 * approval is not in this list and is not decidable through `decideApproval`
 * either.
 */
export async function listPendingApprovals(
  subject: string,
  options: { agentId?: string | undefined; limit?: number | undefined } = {}
): Promise<PendingApproval[]> {
  const rows = await pendingCards(subject, 'approval', options);
  return rows.flatMap((row) => {
    if (!row.runId) return [];
    return [
      {
        cardId: row.cardId,
        runId: row.runId,
        agentId: row.agentId,
        agentName: row.agentName,
        title: row.title,
        summary: row.summary ?? '',
        actions: batchProposalOf(row.suggestedAction),
        raisedAt: row.createdAt.toISOString(),
        waitingUntil: row.waitingUntil ? row.waitingUntil.toISOString() : null,
      },
    ];
  });
}

/**
 * invariant: 'suggested' is the only undecided state. An admin's cards include
 * those of the organization's bots that nobody asked for (a schedule's): they
 * wait on any admin, and whoever decides first has decided.
 */
async function pendingCards(
  subject: string,
  kind: 'approval' | 'question',
  options: { agentId?: string | undefined; limit?: number | undefined }
): Promise<PendingCardRecord[]> {
  if (options.agentId && !isUuid(options.agentId)) return [];
  const own = await cardsOf(subject, kind, options);
  const organization = await cardsOf(ORGANIZATION_BOT_SUBJECT, kind, options);
  if (organization.length === 0 || !(await isOrganizationAdmin(subject))) return own;
  const oldestFirst = [...own, ...organization].sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.cardId.localeCompare(b.cardId)
  );
  return options.limit === undefined ? oldestFirst : oldestFirst.slice(0, options.limit);
}

/**
 * security: a person may decide their own card, or as an admin one of the
 * organization's. Anybody else's reads as missing.
 */
async function decidableCard(cardId: string, subject: string) {
  if (!isUuid(cardId)) return null;
  const store = getDataStore().agentRuns;
  const own = await store.findCard(cardId, subject);
  if (own) return own;
  const organization = await store.findCard(cardId, ORGANIZATION_BOT_SUBJECT);
  return organization && (await isOrganizationAdmin(subject)) ? organization : null;
}

async function cardsOf(
  subject: string,
  kind: 'approval' | 'question',
  options: { agentId?: string | undefined; limit?: number | undefined }
): Promise<PendingCardRecord[]> {
  return getDataStore().agentRuns.listPendingCards(subject, {
    kind,
    ...(options.agentId ? { agentId: options.agentId } : {}),
    limit: Math.min(Math.max(options.limit ?? 20, 1), 50),
  });
}

/** invariant: enqueued on the agent's ordering key. */
async function wakeRun(producer: QueueProducer, runId: string): Promise<boolean> {
  const run = await getDataStore().agentRuns.findRunAgent(runId);
  if (!run) return false;
  const enqueue = await producer.enqueue({
    source: `agents:${run.agentId}`,
    type: 'run',
    payload: { runId: run.id },
    orderingKey: `agent:${run.agentId}`,
  });
  return Boolean(enqueue?.ok);
}

export type ApprovalDecision = 'approve' | 'decline';

export type DecideApprovalResult =
  | { outcome: 'not-found' }
  | { outcome: 'not-approval' }
  | { outcome: 'already-decided'; status: string }
  | { outcome: 'comment-too-long'; max: number }
  /**
   * invariant: the claim won. `resumed` false means the sweep will wake the
   * run.
   */
  | { outcome: 'decided'; decision: ApprovalDecision; runId: string; resumed: boolean };

/**
 * invariant: the whole batch is accepted or declined. Accepting never runs
 * anything here: the engine reads the card on its next turn and hands the batch
 * to the action executor; this only claims the card and enqueues the resume.
 *
 * why: the producer is a parameter rather than an import so this stays testable
 * and so the queue is the caller's concern, the same shape `createAgentRun`
 * uses.
 */
export async function decideApproval(
  producer: QueueProducer,
  subject: string,
  input: {
    cardId: string;
    decision: ApprovalDecision;
    /**
     * invariant: what the person typed alongside their decision, if anything.
     * The agent reads it.
     */
    comment?: string | undefined;
  }
): Promise<DecideApprovalResult> {
  const comment = typeof input.comment === 'string' ? input.comment.trim() : '';
  if (comment.length > MAX_QUESTION_ANSWER_CHARS) {
    return { outcome: 'comment-too-long', max: MAX_QUESTION_ANSWER_CHARS };
  }

  // security: owner-scoped. Someone else's card reads as not-found, never as
  // forbidden, the same rule every agents read follows.
  const store = getDataStore().agentRuns;
  const item = await decidableCard(input.cardId, subject);
  if (!item) return { outcome: 'not-found' };
  if (item.kind !== 'approval' || !item.runId) return { outcome: 'not-approval' };
  if (item.status !== 'suggested') return { outcome: 'already-decided', status: item.status };

  // invariant: the optimistic claim: exactly one decider wins; decided beats
  // expired.
  const claimed = await store.claimCard(input.cardId, {
    status: input.decision === 'approve' ? 'approved' : 'declined',
    result: { ...(comment ? { comment } : {}), decidedBy: subject },
    decidedBy: subject,
  });
  if (!claimed) {
    return { outcome: 'already-decided', status: 'decided' };
  }

  // invariant: the ordering key serializes with the agent's other jobs. It is
  // the same key every enqueue of this run uses.
  const resumed = await wakeRun(producer, item.runId);

  return { outcome: 'decided', decision: input.decision, runId: item.runId, resumed };
}

export interface PendingQuestion {
  cardId: string;
  runId: string;
  agentId: string;
  agentName: string;
  title: string;

  message: string;
  /** invariant: structure beyond the open question, as the model built it. */
  form: FormNode[];
  raisedAt: string;
  waitingUntil: string | null;
}

function questionOf(suggestedAction: unknown): { message: string; form: FormNode[] } {
  if (typeof suggestedAction !== 'object' || suggestedAction === null) {
    return { message: '', form: [] };
  }
  const action: { message?: unknown; form?: unknown } = suggestedAction;
  return {
    message: typeof action.message === 'string' ? action.message : '',
    form: parseFormNodes(action.form),
  };
}

/** invariant: oldest first. */
export async function listPendingQuestions(
  subject: string,
  options: { agentId?: string | undefined; limit?: number | undefined } = {}
): Promise<PendingQuestion[]> {
  const rows = await pendingCards(subject, 'question', options);
  return rows.flatMap((row) => {
    if (!row.runId) return [];
    const { message, form } = questionOf(row.suggestedAction);
    return [
      {
        cardId: row.cardId,
        runId: row.runId,
        agentId: row.agentId,
        agentName: row.agentName,
        title: row.title,
        message,
        form,
        raisedAt: row.createdAt.toISOString(),
        waitingUntil: row.waitingUntil ? row.waitingUntil.toISOString() : null,
      },
    ];
  });
}

export type AnswerQuestionResult =
  | { outcome: 'not-found' }
  | { outcome: 'not-question' }
  | { outcome: 'already-decided'; status: string }
  | { outcome: 'invalid-answers'; issues: QuestionAnswerIssue[] }
  | { outcome: 'answered'; runId: string; resumed: boolean };

/**
 * why: checked against the form the card was raised with. The browser's copy
 * can be stale, and an MCP caller never saw one, so this is the last place both
 * are in hand.
 */
export async function answerQuestion(
  producer: QueueProducer,
  subject: string,
  input: { cardId: string; answers: unknown }
): Promise<AnswerQuestionResult> {
  const store = getDataStore().agentRuns;
  const item = await decidableCard(input.cardId, subject);
  if (!item) return { outcome: 'not-found' };
  if (item.kind !== 'question' || !item.runId) return { outcome: 'not-question' };
  if (item.status !== 'suggested') return { outcome: 'already-decided', status: item.status };

  const { form } = questionOf(item.suggestedAction);
  const checked = checkQuestionAnswers(flattenFormFields(form), input.answers);
  if (!checked.ok) return { outcome: 'invalid-answers', issues: checked.issues };

  const claimed = await store.claimCard(input.cardId, {
    status: 'answered',
    result: { answers: checked.values, decidedBy: subject },
    decidedBy: subject,
  });
  if (!claimed) {
    return { outcome: 'already-decided', status: 'decided' };
  }

  const resumed = await wakeRun(producer, item.runId);
  return { outcome: 'answered', runId: item.runId, resumed };
}
