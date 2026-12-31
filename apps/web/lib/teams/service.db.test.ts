/* eslint-disable @typescript-eslint/consistent-type-assertions -- a fake model, and a bare context for tools that read only who is asking and where */
/**
 * Teams of people, against a real database: anyone forms a team and leads
 * it; people are asked and say yes or no; a member leaves and can be asked
 * again; only a leader — or an administrator, who is on no list — manages
 * people and writes the context; and what a member's chats and bots carry
 * of a team is its shorter version, once for everyone, until the context
 * changes.
 */

import { randomBytes, randomUUID } from 'node:crypto';
import { ok } from '@campfhir/safe-functions/helpers';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import type { ResolvedLlm } from '@renkei/agent-llm';
import {
  readTeamContext,
  teamsForPrompt,
  writeCondensedTeamContext,
} from '@renkei/agents/team-context';
import { ROLE_OPERATOR, ROLE_USER } from '@/lib/access';
import { upsertIdentity } from '@/lib/identity';
import { condenseContext } from '@/lib/context/condense';
import { createLocalToolSet, type LocalToolContext } from '@/lib/chat/local-tools';
import {
  GET_TEAM_CONTEXT_TOOL,
  LIST_MY_TEAMS_TOOL,
  SET_TEAM_CONTEXT_TOOL,
  teamTools,
} from '@/lib/chat/platform-tools/teams';
import { DEFAULT_TEAM_CONDENSE_PROMPT, teamCondensePrompt } from './context';
import {
  answerInvitation,
  createTeam,
  deleteTeam,
  inviteToTeam,
  listTeams,
  removeFromTeam,
  renameTeam,
  setTeamRole,
  teamDetail,
  writeContextOfTeam,
  type Actor,
} from './service';

useTestDataStore({ per: 'file' });

const CONTEXT =
  '# What we do\nWe close the books.\n\n# How we work\nNumbers first, then the story.';

describe('teams of people', () => {
  const previousKey = process.env.CONTENT_ENCRYPTION_KEY;
  beforeAll(() => {
    process.env.CONTENT_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  });
  afterAll(() => {
    if (previousKey === undefined) delete process.env.CONTENT_ENCRYPTION_KEY;
    else process.env.CONTENT_ENCRYPTION_KEY = previousKey;
  });

  const person = async (name: string, roles: string[] = [ROLE_USER]): Promise<Actor> => {
    const subject = `${name.toLowerCase()}-${randomUUID().slice(0, 8)}`;
    await upsertIdentity(subject, {
      email: `${subject}@example.test`,
      displayName: name,
      idpGroups: [],
    });
    return { subject, roles };
  };
  const teamNamed = async (leader: Actor) => {
    const made = await createTeam(leader, `Finance ${randomUUID().slice(0, 6)}`);
    if (!made.ok) throw new Error(made.error);
    return made;
  };
  /** A team with a leader and one member who has said yes. */
  const staffed = async () => {
    const [ann, bob] = [await person('Ann'), await person('Bob')];
    const team = await teamNamed(ann);
    await inviteToTeam(ann, team.id, bob.subject);
    await answerInvitation(bob, team.id, true);
    return { ann, bob, team };
  };
  const none = () => {};

  it('whoever forms a team leads it; a name is one team’s', async () => {
    const ann = await person('Ann');
    const team = await teamNamed(ann);
    expect((await listTeams(ann)).teams).toEqual([
      { id: team.id, name: team.name, members: 1, role: 'leader' },
    ]);
    expect(await createTeam(await person('Bob'), team.name.toUpperCase())).toMatchObject({
      ok: false,
      status: 409,
    });
    expect(await createTeam(ann, '   ')).toMatchObject({ ok: false, status: 400 });
  });

  it('someone asked is not a member until they accept, and hears of it', async () => {
    const [ann, bob] = [await person('Ann'), await person('Bob')];
    const team = await teamNamed(ann);
    expect(await inviteToTeam(ann, team.id, bob.subject)).toEqual({ ok: true });

    const asked = await listTeams(bob);
    expect(asked.teams).toEqual([]);
    expect(asked.invitations).toEqual([
      { id: team.id, name: team.name, members: 1, invitedBy: 'Ann' },
    ]);
    // Asked, they see nothing of the team but its name.
    expect(await teamDetail(bob, team.id)).toMatchObject({ ok: false, status: 404 });
    expect(await teamsForPrompt(bob.subject)).toBeNull();

    expect(await answerInvitation(bob, team.id, true)).toEqual({ ok: true });
    expect((await listTeams(bob)).teams).toEqual([
      { id: team.id, name: team.name, members: 2, role: 'member' },
    ]);
    // Asking twice, or answering twice, is refused.
    expect(await inviteToTeam(ann, team.id, bob.subject)).toMatchObject({ ok: false, status: 409 });
    expect(await answerInvitation(bob, team.id, true)).toMatchObject({ ok: false, status: 404 });

    // The notification is written without holding up the answer.
    await new Promise((resolve) => setImmediate(resolve));
    const told = await getDataStore().notifications.list(bob.subject, { limit: 5 });
    expect(told.map((row) => row.kind)).toContain('team_invite');
  });

  it('a declined invitation leaves them out, and they can be asked again', async () => {
    const [ann, bob] = [await person('Ann'), await person('Bob')];
    const team = await teamNamed(ann);
    await inviteToTeam(ann, team.id, bob.subject);
    expect(await answerInvitation(bob, team.id, false)).toEqual({ ok: true });
    expect(await listTeams(bob)).toMatchObject({ teams: [], invitations: [] });
    expect(await inviteToTeam(ann, team.id, bob.subject)).toEqual({ ok: true });
    expect((await listTeams(bob)).invitations).toHaveLength(1);
  });

  it('a member leaves when they like, and can be asked back', async () => {
    const { ann, bob, team } = await staffed();
    expect(await removeFromTeam(bob, team.id, bob.subject)).toEqual({ ok: true });
    expect((await listTeams(bob)).teams).toEqual([]);
    expect(await teamDetail(bob, team.id)).toMatchObject({ ok: false, status: 404 });
    expect(await inviteToTeam(ann, team.id, bob.subject)).toEqual({ ok: true });
    expect(await answerInvitation(bob, team.id, true)).toEqual({ ok: true });
    expect((await listTeams(bob)).teams).toHaveLength(1);
  });

  it('only a leader asks people in, takes them off, makes leaders, renames and deletes', async () => {
    const { ann, bob, team } = await staffed();
    const cat = await person('Cat');
    for (const refused of [
      await inviteToTeam(bob, team.id, cat.subject),
      await removeFromTeam(bob, team.id, ann.subject),
      await setTeamRole(bob, team.id, bob.subject, 'leader'),
      await renameTeam(bob, team.id, 'Bob’s team'),
      await deleteTeam(bob, team.id),
      await writeContextOfTeam(bob, team.id, CONTEXT, none),
    ]) {
      expect(refused).toMatchObject({ ok: false, status: 403 });
    }
    // Someone outside the team is told there is no such team.
    expect(await inviteToTeam(cat, team.id, cat.subject)).toMatchObject({ ok: false, status: 404 });

    expect(await setTeamRole(ann, team.id, bob.subject, 'leader')).toEqual({ ok: true });
    expect(await inviteToTeam(bob, team.id, cat.subject)).toEqual({ ok: true });
    expect(await removeFromTeam(bob, team.id, cat.subject)).toEqual({ ok: true });
  });

  it('a team keeps a leader: the only one neither leaves nor steps down', async () => {
    const { ann, bob, team } = await staffed();
    expect(await removeFromTeam(ann, team.id, ann.subject)).toMatchObject({
      ok: false,
      status: 409,
    });
    expect(await setTeamRole(ann, team.id, ann.subject, 'member')).toMatchObject({
      ok: false,
      status: 409,
    });
    await setTeamRole(ann, team.id, bob.subject, 'leader');
    expect(await removeFromTeam(ann, team.id, ann.subject)).toEqual({ ok: true });
  });

  it('an administrator leads every team without being listed on it', async () => {
    const { ann, bob, team } = await staffed();
    const admin = await person('Root', [ROLE_USER, ROLE_OPERATOR]);
    const seen = await listTeams(admin);
    expect(seen.teams).toEqual([]);
    expect(seen.others.find((row) => row.id === team.id)).toMatchObject({ role: null, members: 2 });

    const detail = await teamDetail(admin, team.id);
    expect(detail).toMatchObject({ role: null, canManage: true, canLeave: false });
    expect('members' in detail && detail.members.map((row) => row.name)).toEqual(['Ann', 'Bob']);

    expect(await setTeamRole(admin, team.id, bob.subject, 'leader')).toEqual({ ok: true });
    expect(await removeFromTeam(admin, team.id, ann.subject)).toEqual({ ok: true });
    expect(await writeContextOfTeam(admin, team.id, CONTEXT, none)).toMatchObject({ ok: true });
    // A plain person who is on no team sees no others.
    expect((await listTeams(await person('Dee'))).others).toEqual([]);
  });

  describe('its context', () => {
    const deferred = () => {
      const tasks: (() => Promise<void>)[] = [];
      return { defer: (task: () => Promise<void>) => void tasks.push(task), tasks };
    };
    const modelAnswering = (text: string) => {
      const complete = jest.fn(async () =>
        ok({
          usage: { inputTokens: 700, outputTokens: 40 },
          content: [{ type: 'text' as const, text }],
        })
      );
      return {
        llm: {
          provider: { complete },
          providerName: 'stub',
          model: 'stub-1',
        } as unknown as ResolvedLlm,
        complete,
      };
    };

    it('is kept encrypted, bound to its team, and read back as written by its members', async () => {
      const { ann, bob, team } = await staffed();
      const { defer, tasks } = deferred();
      expect(await writeContextOfTeam(ann, team.id, `  ${CONTEXT}\r\n`, defer)).toEqual({
        ok: true,
        markdown: CONTEXT,
      });
      // Every change has a shorter version written, after the answer has gone back.
      expect(tasks).toHaveLength(1);

      const row = await getDataStore().teams.get(team.id);
      expect(row?.context).not.toContain('close the books');
      const detail = await teamDetail(bob, team.id);
      expect('context' in detail && detail.context.markdown).toBe(CONTEXT);

      // One team's envelope does not open as another's.
      const other = await teamNamed(ann);
      await getDataStore().teams.saveContext(other.id, row?.context ?? null, ann.subject);
      expect((await readTeamContext(other.id)).unavailable).toBe(true);
    });

    it('goes with every member as its shorter version, until the context changes', async () => {
      const { ann, bob, team } = await staffed();
      const saved = await writeContextOfTeam(ann, team.id, CONTEXT, none);
      if (!saved.ok) throw new Error(saved.error);
      // Until the shorter version is written, the context itself is carried.
      expect(await teamsForPrompt(bob.subject)).toBe(`Team “${team.name}”:\n${CONTEXT}`);

      const { llm, complete } = modelAnswering('Closes the books; numbers first.');
      const ledger = jest.spyOn(getDataStore().usage, 'recordLlmCall');
      const condensed = await condenseContext({
        markdown: saved.markdown,
        ledger: { purpose: 'team_context' },
        prompt: await teamCondensePrompt(),
        llm,
      });
      // Under the built-in wording while the organization has none of its own.
      expect(complete).toHaveBeenCalledWith(
        expect.objectContaining({ system: DEFAULT_TEAM_CONDENSE_PROMPT })
      );
      // On the ledger as the organization's, under no person's name.
      expect(ledger).toHaveBeenCalledWith(
        expect.objectContaining({ purpose: 'team_context', agentId: null })
      );
      expect(ledger.mock.calls.at(-1)?.[0].subject).not.toBe(ann.subject);
      ledger.mockRestore();

      expect(await writeCondensedTeamContext(team.id, 1, condensed ?? '')).toBe(true);
      const carried = `Team “${team.name}”:\nCloses the books; numbers first.`;
      // Written once, read by every member.
      expect(await teamsForPrompt(bob.subject)).toBe(carried);
      expect(await teamsForPrompt(ann.subject)).toBe(carried);

      await writeContextOfTeam(ann, team.id, `${CONTEXT}\nAlso payroll.`, none);
      expect(await teamsForPrompt(bob.subject)).toContain('Also payroll.');
      expect(await writeCondensedTeamContext(team.id, 1, 'stale')).toBe(false);

      // Someone who leaves stops carrying it.
      await removeFromTeam(bob, team.id, bob.subject);
      expect(await teamsForPrompt(bob.subject)).toBeNull();
    });

    describe('from a chat', () => {
      const tools = createLocalToolSet(teamTools());
      const inChat = (actor: Actor, where: Partial<LocalToolContext> = {}) =>
        ({
          subject: actor.subject,
          roles: [...actor.roles],
          chatId: randomUUID(),
          spaceId: null,
          temporary: false,
          ...where,
        }) as LocalToolContext;
      const said = (result: { content: { text?: string }[] }) => result.content[0]?.text ?? '';

      it('a leader has the model write the context; a member reads it and cannot', async () => {
        const { ann, bob, team } = await staffed();
        const set = await tools.run(
          SET_TEAM_CONTEXT_TOOL,
          { team: team.name.toLowerCase(), markdown: CONTEXT },
          inChat(ann)
        );
        expect(set.isError).toBeFalsy();
        expect(said(await tools.run(LIST_MY_TEAMS_TOOL, {}, inChat(bob)))).toContain(
          `${team.name} (member, 2 in it)`
        );
        expect(
          said(await tools.run(GET_TEAM_CONTEXT_TOOL, { team: team.id }, inChat(bob)))
        ).toContain('Numbers first, then the story.');
        const refused = await tools.run(
          SET_TEAM_CONTEXT_TOOL,
          { team: team.name, markdown: 'Mine now.' },
          inChat(bob)
        );
        expect(refused.isError).toBe(true);
        expect((await readTeamContext(team.id)).markdown).toBe(CONTEXT);
      });

      it('writing asks the person first; reading does not; neither works in a space or a temporary chat', async () => {
        const byName = new Map(teamTools().map((tool) => [tool.def.name, tool]));
        expect(byName.get(LIST_MY_TEAMS_TOOL)?.readOnly).toBe(true);
        expect(byName.get(GET_TEAM_CONTEXT_TOOL)?.readOnly).toBe(true);
        expect(byName.get(SET_TEAM_CONTEXT_TOOL)?.readOnly).toBeFalsy();

        const { ann, team } = await staffed();
        for (const where of [{ spaceId: randomUUID() }, { temporary: true }]) {
          const set = await tools.run(
            SET_TEAM_CONTEXT_TOOL,
            { team: team.name, markdown: CONTEXT },
            inChat(ann, where)
          );
          expect(set.isError).toBe(true);
          expect((await tools.run(LIST_MY_TEAMS_TOOL, {}, inChat(ann, where))).isError).toBe(true);
        }
        expect((await readTeamContext(team.id)).markdown).toBe('');
      });
    });
  });
});
