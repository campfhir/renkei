/* eslint-disable @typescript-eslint/consistent-type-assertions -- a bare context for tools that read only who is asking and where */
/**
 * Teams of people, against a real database: anyone forms a team and leads
 * it; people are asked and say yes or no; a member leaves and can be asked
 * again; only a leader — or an administrator, who is on no list — manages
 * people and writes the context; and what a member's chats and bots carry
 * is one summary of all their teams, rewritten when a change makes it due.
 */

import { randomBytes, randomUUID } from 'node:crypto';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import {
  buildTeamSummary,
  readTeamContext,
  teamsCarried,
  teamsForPrompt,
  writeTeamNotes,
} from '@renkei/agents/team-context';
import { ROLE_OPERATOR, ROLE_USER } from '@/lib/access';
import { upsertIdentity } from '@/lib/identity';
import { createLocalToolSet, type LocalToolContext } from '@/lib/chat/local-tools';
import {
  GET_TEAM_CONTEXT_TOOL,
  LIST_MY_TEAMS_TOOL,
  SET_TEAM_CONTEXT_TOOL,
  teamTools,
} from '@/lib/chat/platform-tools/teams';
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

  it('someone asked in as a leader leads once they accept, not before', async () => {
    const [ann, bob, cat] = [await person('Ann'), await person('Bob'), await person('Cat')];
    const team = await teamNamed(ann);
    expect(await inviteToTeam(ann, team.id, bob.subject, 'leader')).toEqual({ ok: true });
    // Asked is not in: they manage nothing yet.
    expect(await inviteToTeam(bob, team.id, cat.subject)).toMatchObject({ ok: false });
    await answerInvitation(bob, team.id, true);
    expect(await inviteToTeam(bob, team.id, cat.subject)).toEqual({ ok: true });
    expect((await listTeams(bob)).teams).toMatchObject([{ id: team.id, role: 'leader' }]);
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
      await writeContextOfTeam(bob, team.id, CONTEXT),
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
    expect(await writeContextOfTeam(admin, team.id, CONTEXT)).toMatchObject({ ok: true });
    // A plain person who is on no team sees no others.
    expect((await listTeams(await person('Dee'))).others).toEqual([]);
  });

  describe('its context', () => {
    it('is kept encrypted, bound to its team, and read back as written by its members', async () => {
      const { ann, bob, team } = await staffed();
      expect(await writeContextOfTeam(ann, team.id, `  ${CONTEXT}\r\n`)).toEqual({
        ok: true,
        markdown: CONTEXT,
      });
      // Every member's summary of their teams is due a rewrite.
      for (const member of [ann, bob]) {
        expect((await getDataStore().teams.summaryOf(member.subject))?.staleSince).not.toBeNull();
      }

      const row = await getDataStore().teams.get(team.id);
      expect(row?.context).not.toContain('close the books');
      const detail = await teamDetail(bob, team.id);
      expect('context' in detail && detail.context.markdown).toBe(CONTEXT);

      // One team's envelope does not open as another's.
      const other = await teamNamed(ann);
      await getDataStore().teams.saveContext(other.id, row?.context ?? null, ann.subject);
      expect((await readTeamContext(other.id)).unavailable).toBe(true);
    });

    it('goes with a member as one summary of all their teams, rewritten when it is due', async () => {
      const { ann, bob, team } = await staffed();
      await writeContextOfTeam(ann, team.id, CONTEXT);
      const first = `Team “${team.name}”:\nMembers: Ann (leader), Bob (you)\n${CONTEXT}`;
      // Before a summary is written, the team itself is carried: who is in it, and its context.
      expect(await teamsForPrompt(bob.subject)).toBe(first);

      const due = async () => {
        const since = (await getDataStore().teams.summaryOf(bob.subject))?.staleSince;
        if (!since) throw new Error('not due');
        return since;
      };
      const summarize = jest.fn(async (_contexts: string) => 'Closes the books; ships the ledger.');
      // What fits is carried as it is: no model is asked.
      expect(await buildTeamSummary(bob.subject, await due(), new Date(), summarize)).toBe(
        'copied'
      );
      expect(summarize).not.toHaveBeenCalled();
      expect(await teamsForPrompt(bob.subject)).toBe(first);

      // A second team with a long context: until the rewrite, what they had.
      const second = await teamNamed(ann);
      await inviteToTeam(ann, second.id, bob.subject);
      await answerInvitation(bob, second.id, true);
      await writeContextOfTeam(ann, second.id, `We ship the ledger. ${'Detail. '.repeat(250)}`);
      expect(await teamsForPrompt(bob.subject)).toBe(first);
      expect(await buildTeamSummary(bob.subject, await due(), new Date(), summarize)).toBe(
        'written'
      );
      // One call for the person, with every team of theirs in it.
      expect(summarize).toHaveBeenCalledTimes(1);
      expect(summarize.mock.calls[0]?.[0]).toContain(team.name);
      expect(summarize.mock.calls[0]?.[0]).toContain(second.name);
      // Each team lists its people, the reader marked, for the model to name colleagues once.
      expect(
        summarize.mock.calls[0]?.[0]?.match(/Members: Ann \(leader\), Bob \(you\)/g)
      ).toHaveLength(2);
      expect(await teamsForPrompt(bob.subject)).toBe('Closes the books; ships the ledger.');
      // Another's summary does not open as theirs.
      const sealed = (await getDataStore().teams.summaryOf(bob.subject))?.summary ?? null;
      expect(sealed).not.toContain('ledger');

      // No model to ask: it stays due, and they keep what they had.
      await writeContextOfTeam(ann, team.id, `${CONTEXT}\nAlso payroll.`);
      expect(await buildTeamSummary(bob.subject, await due(), new Date(), async () => null)).toBe(
        'deferred'
      );
      expect(await teamsForPrompt(bob.subject)).toBe('Closes the books; ships the ledger.');

      // Someone who leaves stops carrying it at once: what is left is their other team's.
      await removeFromTeam(bob, second.id, bob.subject);
      expect(await teamsForPrompt(bob.subject)).toBe(`${first}\nAlso payroll.`);
      // Ann's summary is due too: who she works with changed.
      expect((await getDataStore().teams.summaryOf(ann.subject))?.staleSince).not.toBeNull();
      await removeFromTeam(bob, team.id, bob.subject);
      expect(await teamsForPrompt(bob.subject)).toBeNull();
      expect(await buildTeamSummary(bob.subject, await due(), new Date(), summarize)).toBe('empty');
    });

    it('a person’s own notes go into their prompts as written, and into the next rewrite', async () => {
      const { ann, bob, team } = await staffed();
      await writeContextOfTeam(ann, team.id, `We close the books. ${'Detail. '.repeat(250)}`);
      const summarize = jest.fn(async (_contexts: string) => 'Closes the books.');
      const due = async () => {
        const since = (await getDataStore().teams.summaryOf(bob.subject))?.staleSince;
        if (!since) throw new Error('not due');
        return since;
      };
      await buildTeamSummary(bob.subject, await due(), new Date(), summarize);
      expect(await teamsForPrompt(bob.subject)).toBe('Closes the books.');

      expect(await writeTeamNotes(bob.subject, '  I only cover payroll.\r\n')).toBe(
        'I only cover payroll.'
      );
      // Kept sealed, shown apart from the summary, and carried as written.
      const row = await getDataStore().teams.summaryOf(bob.subject);
      expect(row?.notes).not.toContain('payroll');
      expect(await teamsCarried(bob.subject)).toEqual({
        summary: 'Closes the books.',
        notes: 'I only cover payroll.',
      });
      expect(await teamsForPrompt(bob.subject)).toBe(
        'Closes the books.\n\nTheir own notes on their teams, in their words:\nI only cover payroll.'
      );
      // Nobody else carries them.
      expect(await teamsForPrompt(ann.subject)).not.toContain('payroll');

      // Saving them made the summary due, and the rewrite reads them.
      await buildTeamSummary(bob.subject, await due(), new Date(), summarize);
      expect(summarize.mock.calls.at(-1)?.[0]).toContain(
        'The person’s own notes:\nI only cover payroll.'
      );

      // Cleared, they are gone from the prompt.
      expect(await writeTeamNotes(bob.subject, '')).toBe('');
      expect(await teamsForPrompt(bob.subject)).toBe('Closes the books.');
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
