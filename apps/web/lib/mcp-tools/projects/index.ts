/**
 * Projects, as tools: starting one, reading a project and its plan, and
 * doing on it what the caller may — changing its name, goal and target
 * date, moving a deliverable along, changing the plan, drafting the
 * charter, and proposing a sign-off or a yes to a charter. Every chat
 * has them, whatever its toolset (tool-config.ts's ALWAYS_ON_CONNECTORS).
 *
 * The caller is a person on the project, or one of their bots that
 * they brought into it: a bot does there what its person may do, and
 * no more, and every change ends in the same code the project's
 * screens use (lib/projects/acting.ts). A bot that is not on a project
 * sees nothing of it, whoever owns the bot.
 *
 * What is a person's to decide (`project_deliverable_sign_off`,
 * `project_charter_decide`) a bot's run can only stage for its owner:
 * the run engine never lets them through unasked
 * (@renkei/agents' project-work.ts, which also names these tools).
 * Starting a project (`project_create`) is a person's alone: whoever
 * starts one is its project manager, and a bot is no one's manager.
 */

import { UPDATE_MAX_CHARS } from '@/lib/projects/updates';
import { z } from 'zod';
import { isRecord, isString } from '@renkei/guards';
import type { McpServer } from '@modelcontextprotocol/server';
import { getDataStore } from '@renkei/db';
import type { MCPToolContext } from '../common';
import { callerFields } from '../common';
import { logger } from '@/lib/logger';
import {
  addDeliverable,
  addMilestone,
  changeCharter,
  changeProject,
  draftUpdate,
  changeDeliverable,
  changeMilestone,
  linkTicket,
  readTickets,
  unlinkTicket,
  writeCharter,
  type Done,
  type ProjectActor,
} from '@/lib/projects/acting';
import { loadBotWork } from '@/lib/projects/bot-work';
import {
  CHARTER_LINE_MAX_CHARS,
  CHARTER_MAX_LINES,
  CHARTER_WHY_MAX_CHARS,
  charterInForce,
  openCharter,
} from '@/lib/projects/charter';
import { dayOf, health, standing, type ProjectView } from '@/lib/projects/plan';
import { projectCipher } from '@/lib/projects/project-keys';
import { loadProject, loadProjects, projectAccess, startProject } from '@/lib/projects/projects';
import {
  MAX_MEMBERS,
  PROJECT_GOAL_MAX_CHARS,
  PROJECT_NAME_MAX_CHARS,
  readNewProject,
} from '@/lib/projects/requests';
import { ROLE_LABEL } from '@/lib/projects/roles';

/** The connector key the project capabilities register under. */
export const PROJECTS_CONNECTOR = 'projects';

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: true };

const textResult = (text: string): ToolResult => ({ content: [{ type: 'text', text }] });
const errText = (text: string): ToolResult => ({
  content: [{ type: 'text', text }],
  isError: true,
});
const json = (value: unknown): ToolResult => textResult(JSON.stringify(value, null, 2));

const NO_SUBJECT = 'This caller has no recorded identity, so it is on no project.';
const NOT_ON_IT = 'No such project, or you are not on it.';
const BOT_NOT_ON_IT =
  'This bot has not been brought into that project. Its owner brings it in from the project’s People tab.';

const projectId = z.string().uuid().describe('The project’s id, from project_list.');
const deliverableId = z.string().uuid().describe('The deliverable’s id, from project_read.');
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .describe('A calendar day, YYYY-MM-DD.');
const lines = z.array(z.string().max(CHARTER_LINE_MAX_CHARS)).max(CHARTER_MAX_LINES);

/** The caller as someone acting on the project, or the sentence that says why they cannot. */
async function actorOn(context: MCPToolContext, id: unknown): Promise<ProjectActor | string> {
  if (!context.subject) return NO_SUBJECT;
  const access = typeof id === 'string' ? await projectAccess(context.subject, id) : null;
  if (!access) return NOT_ON_IT;
  const actor = { subject: context.subject, role: access.role, project: access.project };
  if (!context.agent) return { ...actor, bot: null };
  const { agentId } = context.agent;
  const store = getDataStore();
  const on = (await store.projects.listBots([access.project.id])).some(
    (bot) => bot.agentId === agentId && bot.broughtBy === context.subject
  );
  const agent = on ? await store.agents.find(agentId) : null;
  if (!agent) return BOT_NOT_ON_IT;
  return { ...actor, bot: { agentId, name: agent.name } };
}

/** The projects a bot may see: the ones it was brought into. */
async function botProjects(context: MCPToolContext, projects: ProjectView[]) {
  if (!context.agent) return projects;
  const { agentId } = context.agent;
  return projects.filter((project) =>
    project.bots.some((bot) => bot.agentId === agentId && bot.broughtBy === context.subject)
  );
}

const nameIn = (project: ProjectView, subject: string | null): string | null =>
  subject === null
    ? null
    : (project.members.find((member) => member.subject === subject)?.name ?? 'someone who left');

export function registerProjectTools(server: McpServer, context: MCPToolContext): void {
  /** Take a step and say how it went; a change is a line in the log. */
  const act = async <T>(
    tool: string,
    args: Record<string, unknown>,
    step: (actor: ProjectActor) => Promise<Done<T>>,
    said: (done: { ok: true } & T) => string
  ): Promise<ToolResult> => {
    const actor = await actorOn(context, args.projectId);
    if (typeof actor === 'string') return errText(actor);
    const done = await step(actor);
    if (!done.ok) return errText(done.error);
    logger.info('{caller} changed the project "{project}" with {tool}', {
      component: 'mcp/tool',
      ...callerFields(context),
      project: actor.project.name,
      projectId: actor.project.id,
      tool,
    });
    return textResult(said(done));
  };

  server.registerTool(
    'project_list',
    {
      title: 'Projects · Read — List the projects you are on',
      description:
        'The projects you are on (for a bot: the ones your owner brought you into), each with its id, your role there, and how it is going. Start here to find a projectId.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({}),
    },
    async () => {
      if (!context.subject) return errText(NO_SUBJECT);
      const today = dayOf(new Date());
      const projects = await botProjects(context, await loadProjects(context.subject));
      return json(
        projects.map((project) => ({
          projectId: project.id,
          name: project.name,
          role: ROLE_LABEL[project.myRole],
          health: health(project, today),
          targetDate: project.targetDate,
        }))
      );
    }
  );

  server.registerTool(
    'project_create',
    {
      title: 'Projects · Act — Start a project',
      description:
        'Start a project, with you as its project manager: its name, what it is for, the day it should be done by, the people on it with their roles (by email; people in the organization only), and a first plan of milestones, each with its deliverables. Everything but the name can be added later, on the project’s page or with the other project tools. Check project_list first so the person does not get a second project of the same name. Returns the projectId. Only a person starts a project, never a bot.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        name: z.string().min(1).max(PROJECT_NAME_MAX_CHARS),
        goal: z
          .string()
          .max(PROJECT_GOAL_MAX_CHARS)
          .optional()
          .describe('What the project is for.'),
        targetDate: day.optional().describe('The day it should be done by.'),
        people: z
          .array(
            z.object({
              email: z.string().min(1).max(320),
              role: z
                .enum(['product_owner', 'contributor', 'stakeholder'])
                .describe(
                  'product_owner signs work off; contributor does the work; stakeholder follows it and asks.'
                ),
            })
          )
          .max(MAX_MEMBERS)
          .optional()
          .describe('The other people on it. You are its project manager without being listed.'),
        milestones: z
          .array(
            z.object({
              name: z.string().min(1).max(PROJECT_NAME_MAX_CHARS),
              dueDate: day.optional(),
              deliverables: z
                .array(z.string().min(1).max(PROJECT_NAME_MAX_CHARS))
                .max(50)
                .optional(),
            })
          )
          .max(50)
          .optional()
          .describe(
            'The first plan, in order. Deliverables start with nobody; give them out after.'
          ),
      }),
    },
    async (args: Record<string, unknown>) => {
      if (!context.subject) return errText(NO_SUBJECT);
      if (context.agent)
        return errText('Only a person starts a project. Ask your owner to start it.');
      const members: { subject: string; role: unknown }[] = [];
      const unknown: string[] = [];
      for (const person of Array.isArray(args.people) ? args.people : []) {
        const email = isRecord(person) && isString(person.email) ? person.email.trim() : '';
        const identity = email ? await getDataStore().identities.findByEmail(email) : null;
        if (identity) members.push({ subject: identity.subject, role: person.role });
        else unknown.push(email || 'someone with no address');
      }
      if (unknown.length > 0)
        return errText(
          `Nobody in the organization signs in as ${unknown.join(', ')}. Nothing was started; check the address or leave them out.`
        );
      const read = readNewProject({ ...args, members });
      if (!read.ok) return errText(`${read.error} Nothing was started.`);
      const started = await startProject(context.subject, read.value);
      if (!started.ok) return errText(`${started.error} Nothing was started.`);
      logger.info('{caller} started the project "{project}" with {people} other people on it', {
        component: 'mcp/tool',
        ...callerFields(context),
        project: read.value.name,
        projectId: started.projectId,
        people: read.value.members.length,
      });
      return textResult(
        `Project started, with you as its project manager. projectId: ${started.projectId}. Its page: /projects/${started.projectId}`
      );
    }
  );

  server.registerTool(
    'project_update',
    {
      title: 'Projects · Act — Rename a project, or change its goal or target date',
      description:
        'Change the project itself: its `name`, its `goal` (null for none), or the `targetDate` it should be done by (null for none). For whoever changes the plan (project manager, product owner, or their bot). Milestone and deliverable dates are project_milestone_save and project_deliverable_update.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        projectId,
        name: z.string().min(1).max(PROJECT_NAME_MAX_CHARS).optional(),
        goal: z.string().max(PROJECT_GOAL_MAX_CHARS).nullable().optional(),
        targetDate: day.nullable().optional(),
      }),
    },
    async (args: Record<string, unknown>) => {
      const { name, goal, targetDate } = args;
      return act(
        'project_update',
        args,
        (actor) => changeProject(actor, { name, goal, targetDate }),
        () => 'Project updated.'
      );
    }
  );

  server.registerTool(
    'project_read',
    {
      title: 'Projects · Read — Read a project: its plan, people and charter',
      description:
        'One project in full: what it is for, where things stand, its people and their roles, the bots on it, every milestone with its deliverables (id, owner, status, due day, the bot working on it), and the charter in force. Use it for a status report, or to find a deliverableId or a person’s subject.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({ projectId }),
    },
    async (args: Record<string, unknown>) => {
      const actor = await actorOn(context, args.projectId);
      if (typeof actor === 'string') return errText(actor);
      const project = await loadProject(actor.subject, actor.project.id);
      if (!project) return errText(NOT_ON_IT);
      const today = dayOf(new Date());
      const charter = charterInForce(project.charters);
      const open = openCharter(project.charters);
      return json({
        projectId: project.id,
        name: project.name,
        goal: project.goal,
        targetDate: project.targetDate,
        today,
        health: health(project, today),
        standing: standing(project, today),
        yourRole: ROLE_LABEL[project.myRole],
        people: project.members.map((member) => ({
          subject: member.subject,
          name: member.name,
          role: ROLE_LABEL[member.role],
          sponsor: member.sponsor,
        })),
        bots: project.bots.map((bot) => ({
          name: bot.name,
          worksFor: nameIn(project, bot.broughtBy),
          thereFor: bot.focus,
        })),
        milestones: project.milestones.map((milestone) => ({
          milestoneId: milestone.id,
          name: milestone.name,
          dueDate: milestone.dueDate,
          doneOn: milestone.doneOn,
          deliverables: milestone.deliverables.map((deliverable) => ({
            deliverableId: deliverable.id,
            name: deliverable.name,
            owner: nameIn(project, deliverable.ownerSubject),
            ownerSubject: deliverable.ownerSubject,
            status: deliverable.status,
            dueDate: deliverable.dueDate,
            bot:
              project.bots.find((bot) => bot.agentId === deliverable.helperAgentId)?.name ?? null,
          })),
        })),
        charter: charter ? { version: charter.version, ...charter.text } : null,
        charterBeingWritten: open
          ? { version: open.version, status: open.status, ...open.text }
          : null,
        ...(project.locked ? { locked: project.locked } : {}),
      });
    }
  );

  server.registerTool(
    'project_deliverable_read',
    {
      title: 'Projects · Read — Read one deliverable and the work done on it',
      description:
        'One deliverable: whose it is, its status and due day, what done looks like line by line (and which lines are met), the note it was last sent back with, the Jira and Service Management tickets it is tied to (each with its title and status where Jira shows it to the caller), and what bots were asked on it and answered.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({ projectId, deliverableId }),
    },
    async (args: Record<string, unknown>) => {
      const actor = await actorOn(context, args.projectId);
      if (typeof actor === 'string') return errText(actor);
      const project = await loadProject(actor.subject, actor.project.id);
      const milestone = project?.milestones.find((item) =>
        item.deliverables.some((deliverable) => deliverable.id === args.deliverableId)
      );
      const deliverable = milestone?.deliverables.find((item) => item.id === args.deliverableId);
      if (!project || !milestone || !deliverable) return errText('No such deliverable.');
      const work = await loadBotWork(
        project.id,
        deliverable.id,
        actor.subject,
        await projectCipher(actor.project, actor.subject)
      );
      const { tickets } = await readTickets(actor, deliverable.id);
      return json({
        deliverableId: deliverable.id,
        name: deliverable.name,
        milestone: milestone.name,
        owner: nameIn(project, deliverable.ownerSubject),
        status: deliverable.status,
        dueDate: deliverable.dueDate ?? milestone.dueDate,
        doneWhen: deliverable.doneWhen,
        sentBackWith: deliverable.status === 'done' ? null : deliverable.reviewNote,
        signedOffBy: deliverable.status === 'done' ? nameIn(project, deliverable.reviewedBy) : null,
        bot: project.bots.find((bot) => bot.agentId === deliverable.helperAgentId)?.name ?? null,
        tickets: tickets.map((ticket) => ({
          key: ticket.key,
          title: ticket.card?.title ?? null,
          status: ticket.card?.status ?? null,
          url: ticket.card?.url ?? null,
        })),
        work: work.map((item) => ({
          bot: item.botName,
          asked: item.task,
          status: item.status,
          answer: item.reply,
          askedAt: item.askedAt,
        })),
      });
    }
  );

  server.registerTool(
    'project_deliverable_update',
    {
      title: 'Projects · Act — Move a deliverable along, or change it',
      description:
        'Change one deliverable. Its owner (or the bot it was handed to) sets `status` to in_progress, or to in_review to hand it in for sign-off, and sets `doneWhen` to tick off what is met (send the whole list back, each line with `met`). Whoever changes the plan (project manager, product owner, or their bot) may also rename it, move its `dueDate`, and give it to a person with `ownerSubject` (a subject from project_read; work is always given to a person, never to a bot). It cannot sign work off: that is project_deliverable_sign_off.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        projectId,
        deliverableId,
        status: z.enum(['not_started', 'in_progress', 'in_review']).optional(),
        doneWhen: z
          .array(z.object({ text: z.string().min(1).max(300), met: z.boolean() }))
          .max(30)
          .optional()
          .describe('What done looks like, the whole list as it should now read.'),
        name: z.string().min(1).max(200).optional(),
        dueDate: day.nullable().optional(),
        ownerSubject: z
          .string()
          .nullable()
          .optional()
          .describe('The subject of the person it is given to; null for nobody.'),
      }),
    },
    async (args: Record<string, unknown>) => {
      const { projectId: _project, deliverableId: id, ...change } = args;
      return act(
        'project_deliverable_update',
        args,
        (actor) => changeDeliverable(actor, String(id), change, false),
        () => 'Deliverable updated.'
      );
    }
  );

  server.registerTool(
    'project_deliverable_ticket',
    {
      title: 'Projects · Act — Tie a deliverable to a Jira ticket, or untie it',
      description:
        'Tie one deliverable to the Jira or Service Management ticket its work is tracked in, by the ticket’s key (ENG-789) or link; with `remove`, take that ticket off the deliverable. For the deliverable’s owner (or the bot it was handed to) and whoever changes the plan. Nothing changes in Jira, and a ticket’s status never changes the deliverable’s.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        projectId,
        deliverableId,
        ticket: z.string().min(1).max(500).describe('The ticket’s key, or a link to it.'),
        remove: z.boolean().optional().describe('True to take the ticket off the deliverable.'),
      }),
    },
    async (args: Record<string, unknown>) =>
      args.remove === true
        ? act(
            'project_deliverable_ticket',
            args,
            (actor) => unlinkTicket(actor, String(args.deliverableId), String(args.ticket)),
            () => 'Ticket taken off the deliverable.'
          )
        : act(
            'project_deliverable_ticket',
            args,
            (actor) => linkTicket(actor, String(args.deliverableId), args),
            (done) => `${done.key} is now on the deliverable.`
          )
  );

  server.registerTool(
    'project_deliverable_add',
    {
      title: 'Projects · Act — Add a deliverable to the plan',
      description:
        'Add a deliverable under a milestone. For whoever changes the plan (project manager, product owner, or their bot). Give it to a person with `ownerSubject` (a subject from project_read), or leave it with nobody.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        projectId,
        milestoneId: z.string().uuid().describe('The milestone it goes under, from project_read.'),
        name: z.string().min(1).max(200),
        ownerSubject: z.string().nullable().optional(),
        dueDate: day.nullable().optional(),
      }),
    },
    async (args: Record<string, unknown>) =>
      act(
        'project_deliverable_add',
        args,
        (actor) => addDeliverable(actor, args),
        (done) => `Deliverable added. deliverableId: ${done.deliverableId}`
      )
  );

  server.registerTool(
    'project_milestone_save',
    {
      title: 'Projects · Act — Add a milestone, or change one',
      description:
        'With no `milestoneId`, add a milestone at the end of the plan (it needs a `name`). With one, rename it, move its `dueDate`, or mark it done or open again with `done`. For whoever changes the plan (project manager, product owner, or their bot).',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        projectId,
        milestoneId: z.string().uuid().optional(),
        name: z.string().min(1).max(200).optional(),
        dueDate: day.nullable().optional(),
        done: z.boolean().optional(),
      }),
    },
    async (args: Record<string, unknown>) => {
      const { projectId: _project, milestoneId, ...change } = args;
      if (typeof milestoneId === 'string')
        return act(
          'project_milestone_save',
          args,
          (actor) => changeMilestone(actor, milestoneId, change),
          () => 'Milestone updated.'
        );
      return act(
        'project_milestone_save',
        args,
        (actor) => addMilestone(actor, change),
        (done) => `Milestone added. milestoneId: ${done.milestoneId}`
      );
    }
  );

  server.registerTool(
    'project_charter_draft',
    {
      title: 'Projects · Act — Write or revise the draft of the charter',
      description:
        'Write the draft of the project’s charter, or replace the draft that is open: why the project exists, what done looks like, what is in and out of scope, who decides what, and the risks. The first charter is for whoever changes the plan; once one is in force anyone on the project may draft a change, with `summary` saying what it changes. `send: true` also sends it to the sponsors for their yes. Nothing is in force until they approve.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        projectId,
        text: z.object({
          why: z.string().max(CHARTER_WHY_MAX_CHARS),
          done: lines,
          inScope: lines,
          outOfScope: lines,
          decides: lines,
          risks: lines,
        }),
        summary: z.string().max(CHARTER_LINE_MAX_CHARS).optional(),
        send: z.boolean().optional(),
      }),
    },
    async (args: Record<string, unknown>) =>
      act(
        'project_charter_draft',
        args,
        async (actor): Promise<Done<{ sent: boolean }>> => {
          const project = await loadProject(actor.subject, actor.project.id);
          const open = project ? openCharter(project.charters) : null;
          const draft = { text: args.text, summary: args.summary };
          let id = open?.id;
          if (id) {
            const changed = await changeCharter(actor, id, draft);
            if (!changed.ok) return changed;
          } else {
            const written = await writeCharter(actor, draft);
            if (!written.ok) return written;
            id = written.id;
          }
          if (args.send !== true) return { ok: true, sent: false };
          const sent = await changeCharter(actor, id, { step: 'send' });
          return sent.ok ? { ok: true, sent: true } : sent;
        },
        (done) =>
          done.sent ? 'Draft saved and sent to the sponsors.' : 'Draft saved. It is not sent yet.'
      )
  );

  server.registerTool(
    'project_update_draft',
    {
      title: 'Projects · Act — Draft the project’s update',
      description:
        'Write the draft of the project’s status update for everyone on it, replacing the draft that is open. Give `text` to say it in your own words (read the project first); leave it out and the draft is written from the plan and the last week’s work. For whoever runs the plan. A draft reaches nobody: a person reads it and posts it.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        projectId,
        text: z.string().max(UPDATE_MAX_CHARS).optional(),
      }),
    },
    async (args: Record<string, unknown>) =>
      act(
        'project_update_draft',
        args,
        (actor) => draftUpdate(actor, args.text === undefined ? {} : { text: args.text }),
        () => 'Draft saved. It is waiting for a person to post it.'
      )
  );

  server.registerTool(
    'project_deliverable_sign_off',
    {
      title: 'Projects · Act — Sign a deliverable off, or send it back',
      description:
        'For a deliverable that was handed in: `sign_off` makes it done; `send_back` returns it to its owner with a `note` saying what is missing. Only for whoever signs work off on the project (the product owner, or the project manager when there is none). This is a person’s decision: a bot proposes it and its owner accepts.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        projectId,
        deliverableId,
        decision: z.enum(['sign_off', 'send_back']),
        note: z.string().max(500).optional().describe('What is missing; needed to send back.'),
      }),
    },
    async (args: Record<string, unknown>) =>
      act(
        'project_deliverable_sign_off',
        args,
        (actor) =>
          changeDeliverable(
            actor,
            String(args.deliverableId),
            args.decision === 'sign_off' ? { status: 'done' } : { sendBack: args.note ?? '' }
          ),
        () => (args.decision === 'sign_off' ? 'Signed off.' : 'Sent back with the note.')
      )
  );

  server.registerTool(
    'project_charter_decide',
    {
      title: 'Projects · Act — Say yes to the charter, or send it back',
      description:
        'For a charter that is waiting for its sponsors: `approve` is a sponsor’s yes; `send_back` returns it to its author with a `note` saying what should change. Only for a sponsor of the project. This is a person’s decision: a bot proposes it and its owner accepts.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        projectId,
        decision: z.enum(['approve', 'send_back']),
        note: z.string().max(500).optional().describe('What should change; needed to send back.'),
      }),
    },
    async (args: Record<string, unknown>) =>
      act(
        'project_charter_decide',
        args,
        async (actor) => {
          const project = await loadProject(actor.subject, actor.project.id);
          const open = project ? openCharter(project.charters) : null;
          if (!open)
            return { ok: false, status: 404, code: 'not-found', error: 'No charter is waiting.' };
          return changeCharter(
            actor,
            open.id,
            args.decision === 'approve'
              ? { step: 'approve' }
              : { step: 'sendBack', note: args.note ?? '' }
          );
        },
        () => (args.decision === 'approve' ? 'Approved.' : 'Sent back with the note.')
      )
  );
}
