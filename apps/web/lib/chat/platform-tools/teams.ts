/**
 * renkei_list_my_teams / renkei_get_team_context / renkei_set_team_context
 * — the teams of people the person in the chat is on (lib/teams/), and
 * each team's context: the markdown its leaders write and its members'
 * chats and bots carry.
 *
 * Who is asking is the subject the turn runs as, and what they may do is
 * the service's to say: a member reads, a leader (or an administrator)
 * writes. Setting replaces the whole context and is an act, so the person
 * is asked first and sees the markdown. None is built for a temporary
 * chat, nor in a space, whose thread people outside the team read
 * (index.ts); each checks again when called.
 */

import { TEAM_CONTEXT_MAX_CHARS } from '@renkei/agents/team-context';
import { listTeams, readContextOfTeam, writeContextOfTeam, type Actor } from '@/lib/teams/service';
import { errorResult, textResult, type LocalTool, type LocalToolContext } from '../local-tools';
import { markdownLink } from './shared';

export const LIST_MY_TEAMS_TOOL = 'renkei_list_my_teams';
export const GET_TEAM_CONTEXT_TOOL = 'renkei_get_team_context';
export const SET_TEAM_CONTEXT_TOOL = 'renkei_set_team_context';

function refusal(context: LocalToolContext): string | null {
  if (context.temporary) return 'A temporary chat neither reads nor changes anything of a team’s.';
  if (context.spaceId) {
    return 'A team’s context is its members’ and is not shown or changed in a space’s chat.';
  }
  return null;
}

const actorOf = (context: LocalToolContext): Actor => ({
  subject: context.subject,
  roles: context.roles ?? [],
});

/** The team the model named, by id or by name, among those the person can reach. */
async function findTeam(
  actor: Actor,
  named: unknown
): Promise<{ id: string; name: string } | null> {
  if (typeof named !== 'string' || !named.trim()) return null;
  const wanted = named.trim().toLowerCase();
  const { teams, others } = await listTeams(actor);
  return (
    [...teams, ...others].find(
      (team) => team.id.toLowerCase() === wanted || team.name.toLowerCase() === wanted
    ) ?? null
  );
}

const TEAM_INPUT = {
  type: 'string',
  description: `The team, by its name or its id from ${LIST_MY_TEAMS_TOOL}.`,
} as const;

export function teamTools(): LocalTool[] {
  return [
    {
      readOnly: true,
      def: {
        name: LIST_MY_TEAMS_TOOL,
        description:
          'The teams of people this person is on, whether they lead each, and the teams they have been asked to join. Teams are formed and joined in Preferences › Teams; an invitation is answered there.',
        inputSchema: { type: 'object', properties: {} },
      },
      async execute(_input, context) {
        const refused = refusal(context);
        if (refused) return errorResult(refused);
        const { teams, invitations } = await listTeams(actorOf(context));
        const page = markdownLink(context, 'Teams', '/preferences/teams');
        if (teams.length === 0 && invitations.length === 0) {
          return textResult(`This person is on no team. They can form one on ${page}.`);
        }
        const lines = [
          ...teams.map(
            (team) =>
              `- ${team.name} (${team.role === 'leader' ? 'leader' : 'member'}, ${team.members} in it) — id ${team.id}`
          ),
          ...invitations.map(
            (team) => `- ${team.name}: asked to join by ${team.invitedBy}, not answered yet`
          ),
        ];
        return textResult(`Their teams (${page}):\n${lines.join('\n')}`);
      },
    },
    {
      readOnly: true,
      def: {
        name: GET_TEAM_CONTEXT_TOOL,
        description:
          'A team’s context as its leaders wrote it, in full: the markdown a summary of which the members’ chats and bots carry. Read it before changing it.',
        inputSchema: { type: 'object', properties: { team: TEAM_INPUT }, required: ['team'] },
      },
      async execute(input, context) {
        const refused = refusal(context);
        if (refused) return errorResult(refused);
        const actor = actorOf(context);
        const team = await findTeam(actor, input.team);
        if (!team)
          return errorResult(`No team of theirs is called that. ${LIST_MY_TEAMS_TOOL} lists them.`);
        const read = await readContextOfTeam(actor, team.id);
        if (!read.ok) return errorResult(read.error);
        const page = markdownLink(context, read.name, `/teams/${team.id}`);
        return textResult(
          read.markdown
            ? `The context of the team ${page}${read.canEdit ? '' : ' (only its leaders change it)'}:\n\n${read.markdown}`
            : `The team ${page} has no context written yet.${read.canEdit ? '' : ' Only its leaders write it.'}`
        );
      },
    },
    {
      def: {
        name: SET_TEAM_CONTEXT_TOOL,
        description: `Replace a team’s context: one markdown document about what the team is for, how it works, the systems and words it uses and what it is aiming for, which every member’s chats and bots read from then on. Only a leader of the team can; use it when a leader asks you to write or update it, or after they answer a form about the team. It replaces the whole document, so read the current one with ${GET_TEAM_CONTEXT_TOOL} first and send it back revised, keeping what still holds. When you need several things from them first, ask with chat_ask_form. Short headed sections and plain lines, in the team’s own words; at most ${TEAM_CONTEXT_MAX_CHARS} characters.`,
        inputSchema: {
          type: 'object',
          properties: {
            team: TEAM_INPUT,
            markdown: { type: 'string', description: 'The whole context as it should now read.' },
          },
          required: ['team', 'markdown'],
        },
      },
      async execute(input, context) {
        const refused = refusal(context);
        if (refused) return errorResult(refused);
        if (context.readOnly) return errorResult('The organization is in read-only mode.');
        const actor = actorOf(context);
        const team = await findTeam(actor, input.team);
        if (!team)
          return errorResult(`No team of theirs is called that. ${LIST_MY_TEAMS_TOOL} lists them.`);
        const markdown = typeof input.markdown === 'string' ? input.markdown : '';
        if (!markdown.trim()) {
          return errorResult(
            'Nothing to save: `markdown` is empty. To clear a team’s context a leader uses the team’s page.'
          );
        }
        const saved = await writeContextOfTeam(actor, team.id, markdown);
        if (!saved.ok) return errorResult(`${saved.error} Nothing was changed.`);
        return textResult(
          `Saved. The team’s members’ chats and bots carry it from now on; it is read and edited on ${markdownLink(context, team.name, `/teams/${team.id}`)}.`
        );
      },
    },
  ];
}
