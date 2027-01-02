/**
 * Sharing with a team, against a real database: each member is given
 * access as if shared with by name; someone who joins later gets it then;
 * someone who leaves loses it, unless another team of theirs has it or it
 * was given to them by name; and only the owner shares, with a team they
 * are on.
 */

// The ceiling a person's roles put on projects and spaces is its own test (lib/ceilings.db.test.ts).
jest.mock('@/lib/held', () => ({ heldBy: async () => ['*'] }));

import { randomUUID } from 'node:crypto';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { ROLE_OPERATOR, ROLE_USER } from '@/lib/access';
import { resolveAgentUse } from '@/lib/agents/access-grants';
import { activeGrant, grantResourceAccess } from '@/lib/chat/access';
import { createSpace } from '@/lib/chat/spaces';
import { upsertIdentity } from '@/lib/identity';
import {
  answerInvitation,
  createTeam,
  deleteTeam,
  inviteToTeam,
  removeFromTeam,
  type Actor,
} from './service';
import { listTeamShares, shareTerms, shareWithTeam, unshareFromTeam } from './shares';

useTestDataStore({ per: 'file' });

describe('sharing with a team', () => {
  const person = async (name: string, roles: string[] = [ROLE_USER]): Promise<Actor> => {
    const subject = `${name.toLowerCase()}-${randomUUID().slice(0, 8)}`;
    await upsertIdentity(subject, {
      email: `${subject}@example.test`,
      displayName: name,
      idpGroups: [],
    });
    return { subject, roles };
  };
  /** A team led by `leader` with `members` already in. */
  const teamOf = async (leader: Actor, ...members: Actor[]) => {
    const made = await createTeam(leader, `Team ${randomUUID().slice(0, 6)}`);
    if (!made.ok) throw new Error(made.error);
    for (const member of members) {
      await inviteToTeam(leader, made.id, member.subject);
      await answerInvitation(member, made.id, true);
    }
    return made.id;
  };
  const spaceOf = async (owner: Actor) => {
    const id = await createSpace({
      ownerSubject: owner.subject,
      name: `Space ${randomUUID().slice(0, 6)}`,
      description: null,
      instructions: null,
      toolConfig: null,
    });
    if (!id) throw new Error('no space');
    return id;
  };
  const botOf = async (owner: Actor) => {
    const id = randomUUID();
    await getDataStore().agents.create({
      id,
      ownerSubject: owner.subject,
      name: `Bot ${id.slice(0, 6)}`,
      instructions: 'Help.',
      tools: [],
      llmModelId: null,
      enabled: true,
      guardrails: null,
      canAskQuestions: false,
      allowedActions: [],
    });
    return id;
  };
  const role = async (who: Actor, spaceId: string) => activeGrant('space', spaceId, who.subject);

  it('gives every member access, and a joiner theirs when they accept', async () => {
    const [ann, bob, cat] = [await person('Ann'), await person('Bob'), await person('Cat')];
    const team = await teamOf(ann, bob);
    const space = await spaceOf(ann);

    expect(await shareWithTeam(ann, team, 'space', space, { access: 'editor' })).toEqual({
      ok: true,
      granted: 1,
    });
    expect(await role(bob, space)).toBe('editor');

    // Asked is not in: nothing is theirs until they accept.
    await inviteToTeam(ann, team, cat.subject);
    expect(await role(cat, space)).toBeNull();
    await answerInvitation(cat, team, true);
    expect(await role(cat, space)).toBe('editor');

    const listed = await listTeamShares(ann, 'space', space);
    expect(listed.ok && listed.shares).toMatchObject([
      { teamId: team, members: 3, access: 'editor' },
    ]);
  });

  it('a bot is shared the same way, on the careful terms unless said', async () => {
    const [ann, bob] = [await person('Ann'), await person('Bob')];
    const team = await teamOf(ann, bob);
    const bot = await botOf(ann);
    expect(await shareWithTeam(ann, team, 'agent', bot, {})).toEqual({ ok: true, granted: 1 });
    expect((await resolveAgentUse(bob.subject, bot))?.grant).toMatchObject({
      access: 'ask',
      changes: 'ask',
    });
    expect(await unshareFromTeam(ann, team, 'agent', bot)).toEqual({ ok: true });
    expect(await resolveAgentUse(bob.subject, bot)).toBeNull();
  });

  it('someone who leaves loses it; taken off, the same; the team deleted, everyone', async () => {
    const [ann, bob, cat] = [await person('Ann'), await person('Bob'), await person('Cat')];
    const team = await teamOf(ann, bob, cat);
    const space = await spaceOf(ann);
    await shareWithTeam(ann, team, 'space', space, {});

    await removeFromTeam(bob, team, bob.subject);
    expect(await role(bob, space)).toBeNull();
    expect(await role(cat, space)).toBe('viewer');

    await deleteTeam(ann, team);
    expect(await role(cat, space)).toBeNull();
  });

  it('what they were given by name, or hold through another team, stays', async () => {
    const [ann, bob, cat] = [await person('Ann'), await person('Bob'), await person('Cat')];
    const [first, second] = [await teamOf(ann, bob, cat), await teamOf(ann, bob)];
    const space = await spaceOf(ann);
    // Cat has it by name before any team does.
    await grantResourceAccess(ann.subject, 'space', space, {
      granteeSubject: cat.subject,
      role: 'editor',
      expiresAt: null,
    });
    await shareWithTeam(ann, first, 'space', space, {});
    await shareWithTeam(ann, second, 'space', space, {});
    // A grant by name is kept as it was, not lowered to the team's terms.
    expect(await role(cat, space)).toBe('editor');

    await removeFromTeam(bob, first, bob.subject);
    expect(await role(bob, space)).toBe('viewer');
    await removeFromTeam(cat, first, cat.subject);
    expect(await role(cat, space)).toBe('editor');

    // Stopping the share takes the team's grants, and only those.
    await unshareFromTeam(ann, second, 'space', space);
    expect(await role(bob, space)).toBeNull();
    expect(await role(cat, space)).toBe('editor');
  });

  it('only the owner shares, and with a team they are on, an administrator like anyone', async () => {
    const [ann, bob, dee] = [await person('Ann'), await person('Bob'), await person('Dee')];
    const team = await teamOf(ann, bob);
    const [annSpace, deeSpace] = [await spaceOf(ann), await spaceOf(dee)];

    // Someone else's thing is not there to share.
    expect(await shareWithTeam(bob, team, 'space', annSpace, {})).toMatchObject({ status: 404 });
    expect(await listTeamShares(bob, 'space', annSpace)).toMatchObject({ status: 404 });
    // Dee is on no team: hers stays shared by name.
    expect(await shareWithTeam(dee, team, 'space', deeSpace, {})).toMatchObject({ status: 403 });
    const listed = await listTeamShares(dee, 'space', deeSpace);
    expect(listed.ok && listed.teams).toEqual([]);

    const admin = await person('Root', [ROLE_USER, ROLE_OPERATOR]);
    const adminSpace = await spaceOf(admin);
    expect(await shareWithTeam(admin, team, 'space', adminSpace, {})).toMatchObject({
      status: 403,
    });
    const offered = await listTeamShares(admin, 'space', adminSpace);
    expect(offered.ok && offered.teams).toEqual([]);
  });

  it('a chat and a file are shared to read; a bot’s terms are checked', () => {
    expect(shareTerms('chat', { access: 'editor' })).toBeNull();
    expect(shareTerms('artifact', {})).toEqual({ access: 'viewer', changes: null });
    expect(shareTerms('prompt_library', { access: 'editor' })).toEqual({
      access: 'editor',
      changes: null,
    });
    expect(shareTerms('agent', { access: 'manage', changes: 'allow' })).toEqual({
      access: 'manage',
      changes: 'allow',
    });
    expect(shareTerms('agent', { access: 'viewer' })).toBeNull();
  });
});
