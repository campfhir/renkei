/**
 * invariant: the one save path for an agent definition. The create (POST) and
 * update (PUT) routes and the agents-over-MCP tools all run through here, so
 * what a save means cannot drift between the builder and chat. Validation is
 * against this caller's tool projection.
 *
 * why: the summary generation is deferred through `defer` because it calls a
 * model: routes pass Next's `after` (respond first, describe after).
 */

import { after } from 'next/server';
import {
  normalizeAgentDraft,
  validateAgentDraft,
  type AgentDraft,
  type ValidationIssue,
} from '@renkei/agents';
import { isOrganizationBot } from '@renkei/agents';
import { listOrganizationBots } from '@/lib/agents/access-grants';
import { listAvailableTools } from '@/lib/mcp-tools/tool-catalog';
import { withGiven, withoutGiven } from '@/lib/agents/platform-tools';
import {
  createAgent,
  getAgent,
  listAgentNames,
  updateAgent,
  type SaveAgentInput,
} from '@/lib/agents/store';
import { generateAgentDescription } from '@/lib/agents/describe';
import { notifyAgentEdited } from '@/lib/agents/edit-notification';
import { recordAuditEvent } from '@/lib/audit-events';

export type SaveAgentResult =
  | { outcome: 'not-found' }
  | { outcome: 'invalid'; issues: ValidationIssue[] }
  | { outcome: 'valid-dry-run'; normalized: AgentDraft }
  | {
      outcome: 'saved';
      agentId: string;
      /** invariant: freshly minted API-trigger keys, shown exactly once. */
      apiKeys: { triggerId: string; key: string }[];
      descriptionPending: boolean;
      normalized: AgentDraft;
    };

export async function saveAgent(
  subject: string,
  parsed: { input: SaveAgentInput; draft: AgentDraft; refreshDescription: boolean },
  options: {
    /** invariant: set, this agent is updated; unset, a new one is created. */
    agentId?: string;

    defer?: (task: () => Promise<unknown>) => void;
    /**
     * invariant: normalize and validate only, persisting nothing.
     *
     * why: the MCP tools run this pass first so a confirm-gated save can show
     * what would change.
     */
    dryRun?: boolean;
    /**
     * security: saves someone else's agent through an access grant
     * (access-grants.ts): the agent is looked up and written under this owner
     * while `subject` stays the actor in the audit trail. Callers must have
     * resolved an unexpired grant before setting this. A grant is on an
     * existing agent, so a person's bot is never created with it.
     *
     * why: validation runs against the owner's tool projection too. The agent
     * runs on the owner's grants, so "would this step's tool exist" is a
     * question about the owner, not about whoever is doing the
     * troubleshooting.
     *
     * security: `org:bots` is the organization's own (organization-bots.ts):
     * an admin creates and changes such a bot under it, and the caller must
     * have checked that `subject` is one.
     */
    ownerSubject?: string;
  } = {}
): Promise<SaveAgentResult> {
  // why: Next's after() by default, so the summary is written after the
  // response in every caller (routes, MCP tools, imports). A save never
  // blocks on a model, and the deferred work still runs to completion instead
  // of riding an unawaited promise a recycled process can drop.
  const defer = options.defer ?? ((task) => after(task));
  const owner = options.ownerSubject ?? subject;

  // invariant: what every bot has (platform-tools.ts) is not the author's to
  // choose. The cap on tools counts only what was chosen, and what is stored
  // has them all, so a run finds them there.
  const sent = normalizeAgentDraft(parsed.draft);
  const tools = await listAvailableTools(owner);
  const issues = validateAgentDraft({ ...sent, tools: withoutGiven(sent.tools) }, tools);
  if (issues.length > 0) return { outcome: 'invalid', issues };
  const normalized = { ...sent, ...withGiven(sent, tools) };

  // security: a chained trigger hands the source agent's run output to this
  // agent, so the source must belong to the agent's owner. The source's owner
  // never consents to anyone else receiving it.
  const ownIds = new Set((await listAgentNames(owner)).map((a) => a.id));
  const organization = isOrganizationBot(owner);
  const foreign = normalized.triggers.flatMap((trigger, index) =>
    trigger.kind === 'agent' && !ownIds.has(trigger.callerAgentId) ? [index] : []
  );
  if (foreign.length > 0) {
    return {
      outcome: 'invalid',
      issues: foreign.map((index) => ({
        path: `triggers.${index}`,
        message: 'Choose one of your own bots for this one to start after.',
      })),
    };
  }

  // security: a teammate is told what this bot is working on and can be
  // handed part of it, on its own owner's accounts: only the owner's own
  // bots, and never itself. A person's bot may also work with one of the
  // organization's that is open to them; the organization's work with each
  // other.
  const notOwn = (normalized.teammates ?? []).filter(
    (id) => !ownIds.has(id) || id === options.agentId
  );
  // why: asked only when a teammate is not the owner's own, because most bots
  // name none.
  const openToOwner =
    organization || notOwn.length === 0
      ? new Set<string>()
      : new Set((await listOrganizationBots(owner)).map((listing) => listing.agent.id));
  const strangers = notOwn.filter((id) => !openToOwner.has(id) || id === options.agentId);
  if (strangers.length > 0) {
    return {
      outcome: 'invalid',
      issues: [
        {
          path: 'teammates',
          message: organization
            ? 'A bot of the organization can only work with the organization’s other bots.'
            : 'A bot can only work with your own other bots and the organization’s that are open to you.',
        },
      ],
    };
  }

  // why: an event starts the bots of the person it belongs to (a new mail in
  // their mailbox, a job they started), and the organization's bot is
  // nobody's: no event would ever reach it.
  if (organization && normalized.triggers.some((trigger) => trigger.kind === 'event')) {
    return {
      outcome: 'invalid',
      issues: [
        {
          path: 'triggers',
          message:
            'A bot of the organization cannot be started by an event yet: an event belongs to the person whose account it happens in. Give it a schedule, or let people and other bots ask it.',
        },
      ],
    };
  }

  if (options.dryRun) {
    if (options.agentId !== undefined) {
      const existing = await getAgent(owner, options.agentId);
      if (!existing) return { outcome: 'not-found' };
    }
    return { outcome: 'valid-dry-run', normalized };
  }

  const savedInput: SaveAgentInput = {
    ...parsed.input,
    name: normalized.name,
    instructions: normalized.instructions,
    tools: normalized.tools,
    guardrails: normalized.guardrails,
    canAskQuestions: normalized.canAskQuestions,
    allowedActions: normalized.allowedActions,
    connectorInstances: normalized.connectorInstances ?? [],
    teammates: normalized.teammates ?? [],
  };
  const nameTaken: SaveAgentResult = {
    outcome: 'invalid',
    issues: [
      {
        path: 'name',
        message: organization
          ? 'There is already a bot with this name.'
          : 'You already have a bot with this name.',
      },
    ],
  };

  if (options.agentId === undefined) {
    // invariant: only the organization's own is made for somebody other than
    // its maker.
    const result = await createAgent(organization ? owner : subject, savedInput);
    if (result === 'NAME_TAKEN') return nameTaken;
    recordAuditEvent({
      actorSubject: subject,
      action: 'agent.created',
      targetKind: 'agent',
      targetLabel: normalized.name,
      ...(organization ? { details: { ownerSubject: owner } } : {}),
    });
    defer(() =>
      generateAgentDescription({
        id: result.agentId,
        name: normalized.name,
        instructions: normalized.instructions,
        tools: normalized.tools,
        triggers: normalized.triggers,
        llmModelId: parsed.input.llmModelId,
        guardrails: normalized.guardrails,
        subject,
      })
    );
    return {
      outcome: 'saved',
      agentId: result.agentId,
      apiKeys: result.apiKeys,
      descriptionPending: true,
      normalized,
    };
  }

  const agentId = options.agentId;
  const existing = await getAgent(owner, agentId);
  if (!existing) return { outcome: 'not-found' };
  // security: an API trigger mints a bearer key that runs the agent on the
  // owner's accounts and outlives any access grant, so only the owner adds
  // one. A grantee may keep, edit or remove the ones that exist.
  if (owner !== subject && !organization) {
    const apiCount = (triggers: { kind: string }[]) =>
      triggers.filter((trigger) => trigger.kind === 'api').length;
    if (apiCount(normalized.triggers) > apiCount(existing.triggers.map((t) => t.draft))) {
      return {
        outcome: 'invalid',
        issues: [
          {
            path: 'triggers',
            message:
              'Only the bot’s owner can add a way in for another system: its key keeps working after access is removed.',
          },
        ],
      };
    }
  }
  // why: compared normalized-to-normalized. A round-tripped save that changed
  // nothing the author can see must not read as a content change, and the
  // list's on/off toggle sends the whole definition back. The given tools are
  // put on the stored side as well: the first save of a bot from before every
  // bot had them is not an edit of its author's.
  const existingSent = normalizeAgentDraft({
    name: existing.name,
    instructions: existing.instructions,
    tools: existing.tools,
    triggers: existing.triggers.map((trigger) => trigger.draft),
    enabled: existing.enabled,
    llmModelId: existing.llmModelId,
    guardrails: existing.guardrails,
    canAskQuestions: existing.canAskQuestions,
    allowedActions: existing.allowedActions,
  });
  const existingNormalized = { ...existingSent, ...withGiven(existingSent, tools) };
  const describedChanged =
    existingNormalized.name !== normalized.name ||
    existingNormalized.instructions !== normalized.instructions ||
    JSON.stringify(existingNormalized.tools) !== JSON.stringify(normalized.tools) ||
    // why: guardrails shape the summary and the reviewer's concerns, so a
    // guardrails edit re-describes like an instructions edit does.
    existingNormalized.guardrails !== normalized.guardrails ||
    existingNormalized.canAskQuestions !== normalized.canAskQuestions ||
    existingNormalized.allowedActions.join('\n') !== normalized.allowedActions.join('\n') ||
    JSON.stringify(existingNormalized.triggers) !== JSON.stringify(normalized.triggers);
  // why: an explicit save (refreshDescription, the builder's Save button)
  // rewrites the summary unconditionally: the review panel is about to show
  // it, so it must reflect this save, not a cached earlier one. Everything
  // else (the panel's confirm, the list's on/off toggle) regenerates only on
  // a real content change. A toggle must never spend a model call, and a
  // previously failed summary retries on the next real edit or the builder's
  // re-check button, not on every save.
  const needsDescription = parsed.refreshDescription || describedChanged;

  const result = await updateAgent(owner, agentId, savedInput, {
    markDescriptionStale: needsDescription,
  });
  if (result === 'NOT_FOUND') return { outcome: 'not-found' };
  if (result === 'NAME_TAKEN') return nameTaken;

  // why: an edit through a grant carries whose agent it was. The audit trail
  // must answer "who changed it" (the actor) and "whose was it" (the owner)
  // without a join.
  const grantDetails = owner !== subject ? { details: { ownerSubject: owner } } : {};
  // why: a toggle and an edit are different stories in the audit trail:
  // "turned it on" is a decision to let it act, "changed it" is a change to
  // what it does. A save that flips enabled and rewrites instructions records
  // both.
  if (existing.enabled !== normalized.enabled) {
    recordAuditEvent({
      actorSubject: subject,
      action: normalized.enabled ? 'agent.enabled' : 'agent.disabled',
      targetKind: 'agent',
      targetLabel: normalized.name,
      ...grantDetails,
    });
  }
  if (describedChanged) {
    recordAuditEvent({
      actorSubject: subject,
      action: 'agent.updated',
      targetKind: 'agent',
      targetLabel: normalized.name,
      ...grantDetails,
    });
  }
  // why: the organization's bot has no owner to tell; the audit trail is the
  // admins' record.
  if (
    owner !== subject &&
    !organization &&
    (describedChanged || existing.enabled !== normalized.enabled)
  ) {
    notifyAgentEdited({
      ownerSubject: owner,
      actorSubject: subject,
      agentId,
      agentName: normalized.name,
    });
  }

  if (needsDescription) {
    defer(() =>
      generateAgentDescription({
        id: agentId,
        name: normalized.name,
        instructions: normalized.instructions,
        tools: normalized.tools,
        triggers: normalized.triggers,
        llmModelId: parsed.input.llmModelId,
        guardrails: normalized.guardrails,
        subject,
      })
    );
  }

  return {
    outcome: 'saved',
    agentId,
    apiKeys: result.apiKeys,
    descriptionPending: needsDescription,
    normalized,
  };
}
