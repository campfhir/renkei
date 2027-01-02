/**
 * @jest-environment node
 *
 * The ceiling a person's roles in the organization put on what they can
 * be inside a project or a space, on a database of the test's own: what
 * a project manager or a space's owner may give, and what a role taken
 * back in the organization does to someone already there.
 */

jest.mock('@/lib/projects/project-keys', () => ({
  ...jest.requireActual<object>('@/lib/projects/project-keys'),
  shareProjectKey: jest.fn(async () => true),
}));

import { randomUUID } from 'node:crypto';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { grantResourceAccess, resolveResourceAccess } from '@/lib/chat/access';
import { changeProject, putMember } from '@/lib/projects/acting';
import { projectAccess } from '@/lib/projects/projects';
import { givePersonPermissions, givePersonRoles } from '@/lib/roles';

useTestDataStore();

const NOW = new Date('2030-01-01T00:00:00Z');
const by = { by: 'root', at: NOW };
const PARTNER = [
  'projects.use',
  'project.read',
  'project.ask',
  'project.vote',
  'project.deliverables',
  'project.risks',
  'project.files',
];

async function person(subject: string, permissions: string[]) {
  const store = getDataStore();
  const email = `${subject}@example.test`;
  await store.identities.upsert({ subject, email, displayName: subject, idpGroups: [] });
  await store.identities.setEmailVerified(subject, email, NOW);
  const id = randomUUID();
  await store.roles.create({ id, name: `Role of ${subject}`, permissions, ...by });
  await givePersonRoles({ subject, roleIds: [id], ...by });
  return id;
}

describe('a project', () => {
  let projectId: string;
  const manager = async () => {
    const access = (await projectAccess('dana', projectId))!;
    return { subject: 'dana', role: access.role, project: access.project, bot: null };
  };

  beforeEach(async () => {
    const administrator = (await getDataStore().roles.administrator())!;
    await person('dana', []);
    await givePersonRoles({ subject: 'dana', roleIds: [administrator.id], ...by });
    await person('priya', PARTNER);
    projectId = await getDataStore().projects.create({
      ownerSubject: 'dana',
      name: 'Website relaunch',
      goal: null,
      targetDate: null,
      members: [{ subject: 'dana', role: 'manager', note: null }],
      milestones: [],
    });
  });

  it('takes a person in a role their permissions allow', async () => {
    const added = await putMember(await manager(), { subject: 'priya', role: 'contributor' });
    expect(added).toMatchObject({ ok: true, role: 'contributor' });
    expect((await projectAccess('priya', projectId))?.role).toBe('contributor');
  });

  it('refuses a role beyond them, saying what is missing, and adds nobody', async () => {
    const refused = await putMember(await manager(), { subject: 'priya', role: 'product_owner' });
    expect(refused).toMatchObject({ ok: false, status: 403, code: 'ceiling' });
    expect(refused.ok ? '' : refused.error).toContain('Change the plan');
    expect(await getDataStore().projects.member(projectId, 'priya')).toBeNull();
  });

  it('allows the role once an administrator gives the person what it needs', async () => {
    await givePersonPermissions({
      subject: 'priya',
      permissions: ['project.plan', 'project.updates', 'project.decide', 'project.sign_off'],
      ...by,
    });
    expect(
      await putMember(await manager(), { subject: 'priya', role: 'product_owner' })
    ).toMatchObject({ ok: true });
  });

  it('someone whose permissions are taken back acts as the most they may, then not at all', async () => {
    const role = await person('omar', PARTNER);
    await putMember(await manager(), { subject: 'omar', role: 'contributor' });
    const roles = getDataStore().roles;
    const narrowed = ['projects.use', 'project.read', 'project.ask'];
    await roles.update({ id: role, name: 'Narrowed', permissions: narrowed, ...by });
    expect((await projectAccess('omar', projectId))?.role).toBe('follower');
    // The role they were given stays on the project, for when it is theirs again.
    expect(await roles.permissionsOf('omar')).toEqual([
      'project.ask',
      'project.read',
      'projects.use',
    ]);
    expect(await getDataStore().projects.member(projectId, 'omar')).toMatchObject({
      role: 'contributor',
    });
    await roles.update({ id: role, name: 'Narrowed', permissions: ['projects.use'], ...by });
    expect(await projectAccess('omar', projectId)).toBeNull();
  });

  it('is opened to the whole organization only by a manager who may', async () => {
    const running = [
      ...PARTNER,
      'project.plan',
      'project.updates',
      'project.decide',
      'project.sign_off',
      'project.bots',
      'project.people',
    ];
    await givePersonRoles({ subject: 'dana', roleIds: [], ...by });
    await givePersonPermissions({ subject: 'dana', permissions: running, ...by });
    expect(await changeProject(await manager(), { visibility: 'public' })).toMatchObject({
      ok: false,
      status: 403,
    });
    await givePersonPermissions({
      subject: 'dana',
      permissions: [...running, 'projects.public'],
      ...by,
    });
    expect(await changeProject(await manager(), { visibility: 'public' })).toMatchObject({
      ok: true,
    });
  });

  it('someone deactivated is on no project', async () => {
    await putMember(await manager(), { subject: 'priya', role: 'contributor' });
    await getDataStore().identities.deactivate('priya', 'root', NOW);
    expect(await projectAccess('priya', projectId)).toBeNull();
  });
});

describe('a shared space', () => {
  let spaceId: string;
  const share = (granteeSubject: string, role: 'viewer' | 'editor') =>
    grantResourceAccess('dana', 'space', spaceId, { granteeSubject, role, expiresAt: null });

  beforeEach(async () => {
    await person('dana', ['spaces.use', 'spaces.start', 'space.people']);
    await person('reader', ['spaces.use', 'space.read']);
    spaceId = await getDataStore().spaces.create({
      ownerSubject: 'dana',
      name: 'Research',
      description: null,
      toolConfig: null,
    });
  });

  it('is shared to read with someone who may read one, and not to edit', async () => {
    expect(await share('reader', 'editor')).toBe('CEILING');
    expect(await share('reader', 'viewer')).toBe('OK');
    expect((await resolveResourceAccess('reader', 'space', spaceId))?.role).toBe('viewer');
  });

  it('is not shared by an owner who may not manage a space’s people', async () => {
    await givePersonRoles({ subject: 'dana', roleIds: [], ...by });
    await givePersonPermissions({ subject: 'dana', permissions: ['spaces.use'], ...by });
    expect(await share('reader', 'viewer')).toBe('NOT_ALLOWED');
  });

  it('stops being theirs when what let them read it is taken back', async () => {
    await share('reader', 'viewer');
    await givePersonRoles({ subject: 'reader', roleIds: [], ...by });
    expect(await resolveResourceAccess('reader', 'space', spaceId)).toBeNull();
    // The owner keeps their own space whatever they hold.
    expect((await resolveResourceAccess('dana', 'space', spaceId))?.role).toBe('owner');
  });
});
