import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';
import { ANN, BOB, CAT, at, uid } from '../chats/fixtures';

const PROJECT = { portal: uid(1), move: uid(2), bobs: uid(3) };
const STEP = { charter: uid(11), design: uid(12), floor: uid(13) };
const BOT = { writer: uid(41), watcher: uid(42), bobs: uid(43) };
const RUN = { first: uid(51), second: uid(52), other: uid(53) };
const CHARTER = { first: uid(31), second: uid(32), moves: uid(33) };
const ASK = { open: uid(61), taken: uid(62), moves: uid(63) };
const NOTE = { first: uid(81), draft: uid(82), moves: uid(83) };
const FAQ = { history: uid(111), phones: uid(112), moves: uid(113) };
const CALL = { spanish: uid(121), sso: uid(122), moves: uid(123) };
const RISK = { staging: uid(101), budget: uid(102), moves: uid(103) };
const FILE = { brief: uid(71), notes: uid(72) };
const MOVE = uid(95);
const DOC = { brief: uid(91), plan: uid(92), moves: uid(93) };
const WORK = { list: uid(21), flow: uid(22), emails: uid(23), plan: uid(24) };

function project(id: string, owner: string, name: string, minute: number) {
  return {
    id,
    owner_subject: owner,
    name,
    goal: `${name} goal`,
    target_date: '2027-03-12',
    created_at: at(0),
    updated_at: at(minute),
  };
}

function member(projectId: string, subject: string, role: string, minute: number) {
  return {
    project_id: projectId,
    subject,
    role,
    note: role === 'stakeholder' ? 'Sponsor' : null,
    sponsor: role === 'stakeholder',
    added_by: ANN,
    created_at: at(minute),
  };
}

function milestone(id: string, projectId: string, name: string, position: number) {
  return {
    id,
    project_id: projectId,
    name,
    due_date: `2026-12-1${position}`,
    position,
    done_at: position === 0 ? at(30) : null,
    created_at: at(0),
  };
}

function deliverable(
  id: string,
  milestoneId: string,
  name: string,
  position: number,
  owner: string | null,
  status = 'not_started'
) {
  return {
    id,
    project_id: milestoneId === STEP.floor ? PROJECT.move : PROJECT.portal,
    milestone_id: milestoneId,
    name,
    owner_subject: owner,
    status,
    due_date: null,
    position,
    created_at: at(0),
    updated_at: at(0),
  };
}

function charter(id: string, projectId: string, version: number, status: string) {
  return {
    id,
    project_id: projectId,
    version,
    status,
    body: `sealed body ${version}`,
    summary: version === 1 ? null : 'sealed summary',
    author_subject: ANN,
    sent_at: at(10 * version),
    decided_by: status === 'approved' ? CAT : null,
    decided_at: status === 'approved' ? at(10 * version + 5) : null,
    note: null,
    created_at: at(version),
    updated_at: at(version),
  };
}

function bot(id: string, owner: string, name: string) {
  return {
    id,
    owner_subject: owner,
    name,
    instructions: `do ${name}`,
    tools: [],
    enabled: true,
    created_at: at(1),
    updated_at: at(1),
  };
}

function request(id: string, projectId: string, minute: number, status = 'open') {
  return {
    id,
    project_id: projectId,
    asked_by: CAT,
    body: `sealed request ${minute}`,
    status,
    answered_by: status === 'open' ? null : ANN,
    answered_at: status === 'open' ? null : at(minute + 5),
    note: status === 'open' ? null : 'sealed note',
    deliverable_id: status === 'accepted' ? WORK.emails : null,
    created_at: at(minute),
  };
}

function update(id: string, projectId: string, minute: number, status = 'posted') {
  return {
    id,
    project_id: projectId,
    status,
    body: `sealed update ${minute}`,
    period_start: '2026-12-07',
    period_end: '2026-12-13',
    drafted_by: ANN,
    drafted_by_agent_id: status === 'draft' ? BOT.watcher : null,
    posted_by: status === 'posted' ? ANN : null,
    posted_at: status === 'posted' ? at(minute + 1) : null,
    created_at: at(minute),
    updated_at: at(minute),
  };
}

function file(id: string, minute: number) {
  return {
    id,
    owner_subject: BOB,
    blob_key: `blob/${id}`,
    filename: `file-${minute}.txt`,
    content_type: 'text/plain',
    size_bytes: '100',
    created_at: at(minute),
    updated_at: at(minute),
  };
}

function ask(runId: string, deliverableId: string, agentId: string, minute: number) {
  return {
    run_id: runId,
    project_id: PROJECT.portal,
    deliverable_id: deliverableId,
    agent_id: agentId,
    asked_by: BOB,
    task: `sealed task ${minute}`,
    created_at: at(minute),
  };
}

const FOLDER = {
  driveId: 'drive-1',
  folderId: 'folder-1',
  siteName: 'Intranet',
  libraryName: 'Documents',
  folderPath: 'Projects/Portal',
  webUrl: 'https://contoso.sharepoint.com/sites/intranet/Shared%20Documents/Projects/Portal',
};

function document(id: string, projectId: string, itemId: string, minute: number) {
  return {
    id,
    project_id: projectId,
    drive_id: 'drive-1',
    item_id: itemId,
    filename: `${itemId}.docx`,
    content_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    size_bytes: '2048',
    web_url: `https://contoso.sharepoint.com/${itemId}`,
    added_by: BOB,
    created_at: at(minute),
  };
}

function ticket(projectId: string, deliverableId: string, key: string, minute: number) {
  return {
    project_id: projectId,
    deliverable_id: deliverableId,
    ticket_key: key,
    added_by: BOB,
    created_at: at(minute),
  };
}

const fixture = {
  agents: [
    bot(BOT.writer, BOB, 'writer'),
    bot(BOT.watcher, ANN, 'watcher'),
    bot(BOT.bobs, BOB, 'bobs'),
  ],
  projects: [
    project(PROJECT.portal, ANN, 'Portal', 5),
    project(PROJECT.move, ANN, 'Move', 5),
    project(PROJECT.bobs, BOB, 'Bobs', 9),
  ],
  project_members: [
    member(PROJECT.portal, ANN, 'manager', 0),
    member(PROJECT.portal, CAT, 'stakeholder', 1),
    member(PROJECT.portal, BOB, 'contributor', 1),
    member(PROJECT.move, ANN, 'manager', 0),
    member(PROJECT.bobs, BOB, 'manager', 0),
  ],
  project_milestones: [
    milestone(STEP.design, PROJECT.portal, 'Design signed off', 1),
    milestone(STEP.charter, PROJECT.portal, 'Charter approved', 0),
    milestone(STEP.floor, PROJECT.move, 'Floor plan agreed', 0),
  ],
  project_deliverables: [
    {
      ...deliverable(WORK.flow, STEP.design, 'Onboarding flow design', 1, BOB, 'in_review'),
      helper_agent_id: BOT.writer,
    },
    deliverable(WORK.list, STEP.design, 'Pilot client list', 0, ANN, 'done'),
    deliverable(WORK.emails, STEP.design, 'Welcome emails', 2, null),
    deliverable(WORK.plan, STEP.floor, 'Floor plan', 0, BOB),
  ],
  project_bots: [
    { project_id: PROJECT.portal, agent_id: BOT.writer, brought_by: BOB, created_at: at(8) },
    { project_id: PROJECT.portal, agent_id: BOT.watcher, brought_by: ANN, created_at: at(7) },
    { project_id: PROJECT.move, agent_id: BOT.writer, brought_by: BOB, created_at: at(7) },
  ],
  project_requests: [
    request(ASK.taken, PROJECT.portal, 30, 'accepted'),
    request(ASK.open, PROJECT.portal, 31),
    request(ASK.moves, PROJECT.move, 32),
  ],
  artifacts: [file(FILE.brief, 40), file(FILE.notes, 41)],
  project_updates: [
    update(NOTE.first, PROJECT.portal, 50),
    update(NOTE.draft, PROJECT.portal, 52, 'draft'),
    update(NOTE.moves, PROJECT.move, 51),
  ],
  project_faqs: [
    faq(FAQ.phones, PROJECT.portal, 71, null),
    faq(FAQ.history, PROJECT.portal, 70, ASK.taken),
    faq(FAQ.moves, PROJECT.move, 72, null),
  ],
  project_decisions: [
    decision(CALL.spanish, PROJECT.portal, 80, ASK.open),
    {
      ...decision(CALL.sso, PROJECT.portal, 81, null),
      status: 'accepted',
      rule: 'unanimous',
      stakeholders_vote: false,
      reason: 'sealed reason',
      decided_by: ANN,
      decided_at: at(85),
      deliverable_id: WORK.emails,
    },
    decision(CALL.moves, PROJECT.move, 82, null),
  ],
  project_decision_votes: [
    { decision_id: CALL.spanish, subject: BOB, vote: 'against', voted_at: at(84) },
    { decision_id: CALL.spanish, subject: ANN, vote: 'for', voted_at: at(83) },
    { decision_id: CALL.spanish, subject: CAT, vote: 'abstain', voted_at: at(84) },
    { decision_id: CALL.sso, subject: ANN, vote: 'for', voted_at: at(82) },
  ],
  project_risks: [
    risk(RISK.staging, PROJECT.portal, 'Staging not ready', 3, 3, 60),
    {
      ...risk(RISK.budget, PROJECT.portal, 'Budget not confirmed', 2, 1, 61),
      status: 'resolved',
      resolution: 'sealed how it ended',
      resolved_by: ANN,
      resolved_at: at(65),
    },
    risk(RISK.moves, PROJECT.move, 'Lift out of order', 1, 2, 62),
  ],
  project_risk_milestones: [{ risk_id: RISK.staging, milestone_id: STEP.design }],
  project_risk_deliverables: [
    { risk_id: RISK.staging, deliverable_id: WORK.emails },
    { risk_id: RISK.staging, deliverable_id: WORK.flow },
  ],
  project_files: [
    { project_id: PROJECT.portal, artifact_id: FILE.notes, added_by: BOB, created_at: at(42) },
    { project_id: PROJECT.portal, artifact_id: FILE.brief, added_by: ANN, created_at: at(41) },
    { project_id: PROJECT.move, artifact_id: FILE.brief, added_by: BOB, created_at: at(43) },
  ],
  file_transfers: [
    {
      id: MOVE,
      owner_subject: ANN,
      artifact_id: FILE.brief,
      destination_kind: 'drive',
      destination: { driveId: 'drive-1', parentItemId: 'folder-1', path: 'brief.pdf' },
      filename: 'brief.pdf',
      size_bytes: '2048',
      created_at: at(44),
      updated_at: at(44),
    },
  ],
  project_sharepoint_folders: [
    {
      project_id: PROJECT.portal,
      drive_id: FOLDER.driveId,
      folder_id: FOLDER.folderId,
      site_name: FOLDER.siteName,
      library_name: FOLDER.libraryName,
      folder_path: FOLDER.folderPath,
      web_url: FOLDER.webUrl,
      set_by: ANN,
      set_at: at(48),
    },
  ],
  project_sharepoint_files: [
    document(DOC.plan, PROJECT.portal, 'item-plan', 50),
    document(DOC.brief, PROJECT.portal, 'item-brief', 49),
    document(DOC.moves, PROJECT.move, 'item-plan', 51),
  ],
  project_deliverable_tickets: [
    ticket(PROJECT.portal, WORK.flow, 'ENG-12', 46),
    ticket(PROJECT.portal, WORK.flow, 'HELP-7', 45),
    ticket(PROJECT.portal, WORK.list, 'ENG-3', 44),
    ticket(PROJECT.move, WORK.plan, 'ENG-12', 47),
  ],
  project_bot_asks: [
    ask(RUN.second, WORK.flow, BOT.writer, 22),
    ask(RUN.first, WORK.flow, BOT.writer, 21),
    ask(RUN.other, WORK.emails, BOT.writer, 20),
  ],
  project_charters: [
    charter(CHARTER.second, PROJECT.portal, 2, 'approved'),
    charter(CHARTER.first, PROJECT.portal, 1, 'approved'),
    charter(CHARTER.moves, PROJECT.move, 1, 'waiting'),
  ],
  project_charter_approvals: [
    { charter_id: CHARTER.moves, subject: BOB, created_at: at(12) },
    { charter_id: CHARTER.moves, subject: ANN, created_at: at(11) },
    { charter_id: CHARTER.second, subject: CAT, created_at: at(25) },
  ],
};

const ids = (rows: { id: string }[]) => rows.map((row) => row.id);
/** A project less what the database's clock wrote. */
const settled = <T extends { id?: string; createdAt?: Date; updatedAt?: Date }>(row: T | null) => {
  if (!row) return null;
  const { id: _id, createdAt: _created, updatedAt: _updated, ...rest } = row;
  return rest;
};
/** Whether a write moved the project up: its `updatedAt` is no longer the fixture's. */
function faq(id: string, projectId: string, minute: number, requestId: string | null) {
  return {
    id,
    project_id: projectId,
    question: `sealed question ${minute}`,
    answer: `sealed answer ${minute}`,
    answered_by: ANN,
    request_id: requestId,
    created_at: at(minute),
    updated_at: at(minute),
  };
}

function decision(id: string, projectId: string, minute: number, requestId: string | null) {
  return {
    id,
    project_id: projectId,
    title: `sealed decision ${minute}`,
    detail: null,
    request_id: requestId,
    rule: 'majority',
    stakeholders_vote: true,
    raised_by: BOB,
    created_at: at(minute),
    updated_at: at(minute),
  };
}

function risk(
  id: string,
  projectId: string,
  title: string,
  severity: number,
  likelihood: number,
  minute: number
) {
  return {
    id,
    project_id: projectId,
    title,
    severity,
    likelihood,
    plan: null,
    owner_subject: BOB,
    raised_by: ANN,
    created_at: at(minute),
    updated_at: at(minute),
  };
}
/** A risk without the moment the database last wrote it. */
const risksOf = async (store: DataStore, projectId: string) =>
  (await store.projects.listRisks([projectId])).map(({ updatedAt: _updatedAt, ...row }) => row);

const touched = async (store: DataStore, projectId: string) =>
  (await store.projects.get(projectId))?.updatedAt.getTime() !== at(5).getTime();
const named = (rows: { name: string; position: number }[]) =>
  rows.map((row) => `${row.position} ${row.name}`);

export const projectScenarios: Scenario<DataStore>[] = [
  {
    method: 'projects.get',
    name: 'one; missing',
    fixture,
    run: async (store) => [
      await store.projects.get(PROJECT.portal),
      await store.projects.get(uid(999)),
    ],
  },
  {
    method: 'projects.listForMember',
    name: 'the ones a person is on, newest first with id ties',
    fixture,
    run: async (store) => [
      ids(await store.projects.listForMember(ANN)),
      ids(await store.projects.listForMember(BOB)),
      ids(await store.projects.listForMember(CAT)),
      ids(await store.projects.listForMember('nobody')),
    ],
  },
  {
    method: 'projects.create',
    name: 'with its people and first plan; bare',
    run: async (store) => {
      const full = await store.projects.create({
        ownerSubject: ANN,
        name: 'Portal',
        goal: 'One place for new clients',
        targetDate: '2027-03-12',
        members: [
          { subject: ANN, role: 'manager', note: null },
          { subject: BOB, role: 'stakeholder', note: 'Sponsor' },
        ],
        milestones: [
          {
            name: 'Charter approved',
            dueDate: '2026-11-20',
            deliverables: [
              { name: 'Project charter', ownerSubject: ANN, dueDate: null },
              { name: 'Stakeholder list', ownerSubject: null, dueDate: '2026-11-18' },
            ],
          },
          { name: 'Launch', dueDate: null, deliverables: [] },
        ],
      });
      const bare = await store.projects.create({
        ownerSubject: BOB,
        name: 'Bare',
        goal: null,
        targetDate: null,
        members: [],
        milestones: [],
      });
      const steps = await store.projects.listMilestones([full]);
      return [
        settled(await store.projects.get(full)),
        (await store.projects.listMembers([full])).map(
          (row) => `${row.subject} ${row.role} ${row.note} by ${row.addedBy}`
        ),
        named(steps),
        (await store.projects.listDeliverables([full])).map(
          (row) =>
            `${steps.findIndex((step) => step.id === row.milestoneId)}.${row.position} ${row.name} ${row.ownerSubject} ${row.status} ${row.dueDate}`
        ),
        settled(await store.projects.get(bare)),
        await store.projects.listMembers([bare]),
      ];
    },
  },
  {
    method: 'projects.update',
    name: 'given fields only; missing',
    fixture,
    run: async (store) => [
      await store.projects.update(PROJECT.portal, { name: 'Client portal', targetDate: null }),
      await store.projects.update(PROJECT.portal, { charterApproval: 'all', ownerSubject: BOB }),
      settled(await store.projects.get(PROJECT.portal)),
      // Closed with a note and put away, then opened again.
      await store.projects.update(PROJECT.portal, {
        closedAs: 'cancelled',
        closedAt: at(80),
        closedBy: BOB,
        closingNote: 'sealed closing note',
        archivedAt: at(81),
      }),
      settled(await store.projects.get(PROJECT.portal)),
      await store.projects.update(PROJECT.portal, {
        closedAs: null,
        closedAt: null,
        closedBy: null,
        closingNote: null,
        archivedAt: null,
      }),
      settled(await store.projects.get(PROJECT.portal)),
      await touched(store, PROJECT.portal),
      await store.projects.update(uid(999), { name: 'x' }),
    ],
  },
  {
    method: 'projects.delete',
    name: 'takes its people and plan; missing',
    fixture,
    run: async (store) => [
      await store.projects.delete(PROJECT.portal),
      await store.projects.get(PROJECT.portal),
      await store.projects.listMembers([PROJECT.portal]),
      await store.projects.listMilestones([PROJECT.portal]),
      await store.projects.listDeliverables([PROJECT.portal]),
      ids(await store.projects.listForMember(ANN)),
      await store.projects.delete(PROJECT.portal),
    ],
  },
  {
    method: 'projects.member',
    name: 'on it; not on it',
    fixture,
    run: async (store) => [
      await store.projects.member(PROJECT.portal, CAT),
      await store.projects.member(PROJECT.move, CAT),
    ],
  },
  {
    method: 'projects.listMembers',
    name: 'by project, oldest first with subject ties',
    fixture,
    run: async (store) => [
      (await store.projects.listMembers([PROJECT.move, PROJECT.portal, uid(999)])).map(
        (row) => `${row.projectId.slice(-1)} ${row.subject} ${row.role}`
      ),
      await store.projects.listMembers([]),
    ],
  },
  {
    method: 'projects.putMember',
    name: 'adds; changes role and note, keeping who added them',
    fixture,
    run: async (store) => {
      await store.projects.putMember(PROJECT.move, {
        subject: CAT,
        role: 'contributor',
        note: 'Training',
        addedBy: ANN,
      });
      await store.projects.putMember(PROJECT.portal, {
        subject: CAT,
        role: 'product_owner',
        note: null,
        addedBy: BOB,
      });
      const cat = await store.projects.member(PROJECT.portal, CAT);
      return [
        settled(await store.projects.member(PROJECT.move, CAT)),
        cat,
        await touched(store, PROJECT.move),
        await touched(store, PROJECT.portal),
      ];
    },
  },
  {
    method: 'projects.removeMember',
    name: "their deliverables become nobody's and their yes to a waiting charter goes; not on it",
    fixture,
    run: async (store) => [
      await store.projects.removeMember(PROJECT.move, ANN),
      (await store.projects.listCharters([PROJECT.move, PROJECT.portal])).map(
        (row) => `${row.version}: ${row.approvedBy.join(' ')}`
      ),
      await store.projects.removeMember(PROJECT.portal, BOB),
      (await store.projects.listBots([PROJECT.portal, PROJECT.move])).map(
        (row) => `${row.projectId === PROJECT.portal ? 'portal' : 'move'} ${row.broughtBy}`
      ),
      (await store.projects.listDeliverables([PROJECT.portal])).map((row) => row.helperAgentId),
      await store.projects.member(PROJECT.portal, BOB),
      (await store.projects.listDeliverables([PROJECT.portal, PROJECT.move])).map(
        (row) => `${row.name}: ${row.ownerSubject}`
      ),
      await touched(store, PROJECT.portal),
      await store.projects.removeMember(PROJECT.portal, BOB),
      await touched(store, PROJECT.move),
    ],
  },
  {
    method: 'projects.setSponsors',
    name: 'exactly these, of the people on it; none',
    fixture,
    run: async (store) => {
      const sponsors = async () =>
        (await store.projects.listMembers([PROJECT.portal, PROJECT.move]))
          .filter((row) => row.sponsor)
          .map((row) => `${row.projectId === PROJECT.portal ? 'portal' : 'move'} ${row.subject}`);
      await store.projects.setSponsors(PROJECT.portal, [ANN, BOB, 'nobody']);
      const two = await sponsors();
      await store.projects.setSponsors(PROJECT.portal, []);
      return [two, await sponsors(), await touched(store, PROJECT.portal)];
    },
  },
  {
    method: 'projects.listMilestones',
    name: 'by project, in plan order',
    fixture,
    run: async (store) => [
      await store.projects.listMilestones([PROJECT.portal, PROJECT.move]),
      await store.projects.listMilestones([]),
    ],
  },
  {
    method: 'projects.addMilestone',
    name: 'goes last; first of an empty plan',
    fixture,
    run: async (store) => {
      await store.projects.addMilestone(PROJECT.portal, { name: 'Launch', dueDate: '2027-03-12' });
      await store.projects.addMilestone(PROJECT.bobs, { name: 'Start', dueDate: null });
      return [
        named(await store.projects.listMilestones([PROJECT.portal])),
        named(await store.projects.listMilestones([PROJECT.bobs])),
        await touched(store, PROJECT.portal),
      ];
    },
  },
  {
    method: 'projects.updateMilestone',
    name: "given fields only; done and open again; a colour, and none; another project's",
    fixture,
    run: async (store) => {
      const design = async () =>
        (await store.projects.listMilestones([PROJECT.portal])).find(
          (row) => row.id === STEP.design
        );
      const renamed = await store.projects.updateMilestone(PROJECT.portal, STEP.design, {
        name: 'Design agreed',
        doneAt: at(90),
      });
      const afterDone = await design();
      await store.projects.updateMilestone(PROJECT.portal, STEP.design, { doneAt: null });
      const opened = await design();
      await store.projects.updateMilestone(PROJECT.portal, STEP.design, { color: 3 });
      const coloured = await design();
      await store.projects.updateMilestone(PROJECT.portal, STEP.design, { color: null });
      return [
        renamed,
        afterDone,
        opened,
        coloured?.color,
        await design(),
        await touched(store, PROJECT.portal),
        await store.projects.updateMilestone(PROJECT.portal, STEP.charter, {}),
        await store.projects.updateMilestone(PROJECT.move, STEP.design, { name: 'x' }),
        await store.projects.updateMilestone(PROJECT.move, STEP.design, {}),
      ];
    },
  },
  {
    method: 'projects.moveMilestone',
    name: "to the front, past the end, where it is; another project's",
    fixture,
    run: async (store) => {
      const launch = await store.projects.addMilestone(PROJECT.portal, {
        name: 'Launch',
        dueDate: null,
      });
      const plan = async () => named(await store.projects.listMilestones([PROJECT.portal]));
      const before = await plan();
      const toFront = await store.projects.moveMilestone(PROJECT.portal, launch, 0);
      const front = await plan();
      await store.projects.moveMilestone(PROJECT.portal, STEP.charter, 99);
      const pastEnd = await plan();
      await store.projects.moveMilestone(PROJECT.portal, STEP.design, 1);
      return [
        before,
        toFront,
        front,
        pastEnd,
        await plan(),
        await touched(store, PROJECT.portal),
        await store.projects.moveMilestone(PROJECT.move, STEP.design, 0),
        named(await store.projects.listMilestones([PROJECT.move])),
      ];
    },
  },
  {
    method: 'projects.deleteMilestone',
    name: "takes its deliverables; another project's",
    fixture,
    run: async (store) => [
      await store.projects.deleteMilestone(PROJECT.move, STEP.design),
      await store.projects.deleteMilestone(PROJECT.portal, STEP.design),
      named(await store.projects.listMilestones([PROJECT.portal])),
      await store.projects.listDeliverables([PROJECT.portal]),
      await touched(store, PROJECT.portal),
    ],
  },
  {
    method: 'projects.listDeliverables',
    name: 'by project and milestone, in order',
    fixture,
    run: async (store) => [
      await store.projects.listDeliverables([PROJECT.portal, PROJECT.move]),
      await store.projects.listDeliverables([]),
    ],
  },
  {
    method: 'projects.addDeliverable',
    name: "goes last under its milestone; another project's milestone",
    fixture,
    run: async (store) => {
      const added = await store.projects.addDeliverable(PROJECT.portal, STEP.design, {
        name: 'Security checklist',
        ownerSubject: null,
        dueDate: '2026-12-18',
      });
      const first = await store.projects.addDeliverable(PROJECT.portal, STEP.charter, {
        name: 'Project charter',
        ownerSubject: ANN,
        dueDate: null,
      });
      return [
        typeof added,
        typeof first,
        (await store.projects.listDeliverables([PROJECT.portal])).map(
          (row) =>
            `${row.milestoneId.slice(-2)}.${row.position} ${row.name} ${row.ownerSubject} ${row.status} ${row.dueDate}`
        ),
        await touched(store, PROJECT.portal),
        await store.projects.addDeliverable(PROJECT.move, STEP.design, {
          name: 'x',
          ownerSubject: null,
          dueDate: null,
        }),
      ];
    },
  },
  {
    method: 'projects.updateDeliverable',
    name: "given fields only; another project's",
    fixture,
    run: async (store) => {
      const updated = await store.projects.updateDeliverable(PROJECT.portal, WORK.emails, {
        ownerSubject: BOB,
        status: 'in_progress',
        dueDate: '2026-12-16',
        doneWhen: 'sealed list',
        handedInAt: at(40),
        reviewedBy: CAT,
        reviewedAt: at(50),
        reviewNote: 'sealed note',
        helperAgentId: BOT.watcher,
        blockedReason: 'sealed reason',
      });
      const emails = (await store.projects.listDeliverables([PROJECT.portal])).find(
        (row) => row.id === WORK.emails
      );
      return [
        updated,
        settled(emails ?? null),
        emails?.updatedAt.getTime() !== at(0).getTime(),
        await touched(store, PROJECT.portal),
        await store.projects.updateDeliverable(PROJECT.move, WORK.emails, { status: 'done' }),
      ];
    },
  },
  {
    method: 'projects.moveDeliverable',
    name: "within its milestone; to another; not to another project's milestone",
    fixture,
    run: async (store) => {
      const plan = async () =>
        (await store.projects.listDeliverables([PROJECT.portal])).map(
          (row) =>
            `${row.milestoneId === STEP.design ? 'design' : 'charter'} ${row.position} ${row.name}`
        );
      const first = await store.projects.moveDeliverable(PROJECT.portal, WORK.emails, {
        milestoneId: STEP.design,
        position: 0,
      });
      const within = await plan();
      await store.projects.moveDeliverable(PROJECT.portal, WORK.flow, {
        milestoneId: STEP.charter,
        position: 5,
      });
      return [
        first,
        within,
        await plan(),
        await touched(store, PROJECT.portal),
        await store.projects.moveDeliverable(PROJECT.portal, WORK.list, {
          milestoneId: STEP.floor,
          position: 0,
        }),
        await store.projects.moveDeliverable(PROJECT.move, WORK.list, {
          milestoneId: STEP.floor,
          position: 0,
        }),
      ];
    },
  },
  {
    method: 'projects.deleteDeliverable',
    name: "one; another project's",
    fixture,
    run: async (store) => [
      await store.projects.deleteDeliverable(PROJECT.move, WORK.emails),
      await store.projects.deleteDeliverable(PROJECT.portal, WORK.emails),
      (await store.projects.listDeliverables([PROJECT.portal])).map((row) => row.name),
      await touched(store, PROJECT.portal),
    ],
  },
  {
    method: 'projects.listBots',
    name: 'by project, in the order they came',
    fixture,
    run: async (store) => [
      await store.projects.listBots([PROJECT.move, PROJECT.portal]),
      await store.projects.listBots([PROJECT.bobs]),
      await store.projects.listBots([]),
    ],
  },
  {
    method: 'projects.setBotsLead',
    name: 'on for one person; not on the project',
    fixture,
    run: async (store) => [
      await store.projects.setBotsLead(PROJECT.portal, BOB, true),
      (await store.projects.listMembers([PROJECT.portal])).map(
        (row) => `${row.subject} ${row.botsLead}`
      ),
      await store.projects.setBotsLead(PROJECT.move, BOB, true),
    ],
  },
  {
    method: 'projects.setBotFocus',
    name: 'said, then taken back; not on the project',
    fixture,
    run: async (store) => {
      const focus = async () =>
        (await store.projects.listBots([PROJECT.portal])).map(
          (row) => `${row.agentId.slice(-2)} ${row.focus}`
        );
      return [
        await store.projects.setBotFocus(PROJECT.portal, BOT.writer, 'Drafts and emails'),
        await focus(),
        await store.projects.setBotFocus(PROJECT.portal, BOT.writer, null),
        await focus(),
        await store.projects.setBotFocus(PROJECT.portal, BOT.bobs, 'Nothing'),
      ];
    },
  },
  {
    method: 'projects.addBot',
    name: 'one new to the project; one already on it',
    fixture,
    run: async (store) => [
      await store.projects.addBot(PROJECT.portal, BOT.bobs, BOB, 'Research'),
      await store.projects.addBot(PROJECT.portal, BOT.writer, ANN),
      (await store.projects.listBots([PROJECT.portal])).map(
        (row) => `${row.agentId.slice(-2)} ${row.broughtBy} ${row.focus}`
      ),
      await touched(store, PROJECT.portal),
      await touched(store, PROJECT.move),
    ],
  },
  {
    method: 'projects.removeBot',
    name: 'off the project and the deliverables it helped with; not on it',
    fixture,
    run: async (store) => [
      await store.projects.removeBot(PROJECT.portal, BOT.writer),
      (await store.projects.listBots([PROJECT.portal, PROJECT.move])).map(
        (row) => `${row.projectId === PROJECT.portal ? 'portal' : 'move'} ${row.agentId.slice(-2)}`
      ),
      (await store.projects.listDeliverables([PROJECT.portal])).map((row) => row.helperAgentId),
      await touched(store, PROJECT.portal),
      await store.projects.removeBot(PROJECT.portal, BOT.bobs),
    ],
  },
  {
    method: 'projects.recordBotAsk',
    name: 'kept with its deliverable',
    fixture,
    run: async (store) => {
      await store.projects.recordBotAsk({
        runId: uid(59),
        projectId: PROJECT.portal,
        deliverableId: WORK.emails,
        agentId: BOT.watcher,
        askedBy: ANN,
        task: 'sealed new task',
      });
      return (await store.projects.listBotAsks(PROJECT.portal, WORK.emails)).map(
        ({ createdAt: _at, ...row }) => row
      );
    },
  },
  {
    method: 'projects.listBotAsks',
    name: "one deliverable's, oldest first; another project's",
    fixture,
    run: async (store) => [
      await store.projects.listBotAsks(PROJECT.portal, WORK.flow),
      await store.projects.listBotAsks(PROJECT.move, WORK.flow),
    ],
  },
  {
    method: 'projects.addRequest',
    name: 'recorded open, newest first in the list',
    fixture,
    run: async (store) => {
      const id = await store.projects.addRequest(PROJECT.portal, {
        askedBy: BOB,
        body: 'sealed new request',
      });
      const [newest, ...rest] = await store.projects.listRequests(PROJECT.portal);
      return [
        newest?.id === id,
        newest && { askedBy: newest.askedBy, body: newest.body, status: newest.status },
        rest.map((row) => row.id),
      ];
    },
  },
  {
    method: 'projects.listRequests',
    name: "one project's, newest first; none",
    fixture,
    run: async (store) => [
      await store.projects.listRequests(PROJECT.portal),
      (await store.projects.listRequests(PROJECT.move)).map((row) => row.id),
      await store.projects.listRequests(PROJECT.bobs),
    ],
  },
  {
    method: 'projects.answerRequest',
    name: "an open one is answered once; not another project's",
    fixture,
    run: async (store) => {
      const answer = {
        status: 'accepted',
        answeredBy: ANN,
        answeredAt: at(50),
        note: 'sealed answer',
        deliverableId: WORK.list,
      };
      return [
        await store.projects.answerRequest(PROJECT.move, ASK.open, answer),
        await store.projects.answerRequest(PROJECT.portal, ASK.open, answer),
        await store.projects.answerRequest(PROJECT.portal, ASK.open, {
          ...answer,
          status: 'declined',
        }),
        await store.projects.answerRequest(PROJECT.portal, ASK.taken, answer),
        (await store.projects.listRequests(PROJECT.portal)).find((row) => row.id === ASK.open),
      ];
    },
  },
  {
    method: 'projects.listUpdates',
    name: "one project's, newest first; none",
    fixture,
    run: async (store) => [
      await store.projects.listUpdates(PROJECT.portal),
      (await store.projects.listUpdates(PROJECT.move)).map((row) => row.id),
      await store.projects.listUpdates(PROJECT.bobs),
    ],
  },
  {
    method: 'projects.saveUpdateDraft',
    name: 'replaces the one draft; the first draft of a project without one',
    fixture,
    run: async (store) => {
      const draft = {
        body: 'sealed new draft',
        periodStart: '2026-12-14',
        periodEnd: '2026-12-20',
        draftedBy: BOB,
        draftedByAgentId: null,
      };
      const replaced = await store.projects.saveUpdateDraft(PROJECT.portal, draft);
      const first = await store.projects.saveUpdateDraft(PROJECT.move, draft);
      const shape = async (projectId: string) =>
        (await store.projects.listUpdates(projectId)).map(
          ({ status, body, periodStart, draftedBy, draftedByAgentId }) => ({
            status,
            body,
            periodStart,
            draftedBy,
            draftedByAgentId,
          })
        );
      return [
        replaced === NOTE.draft,
        first !== NOTE.moves,
        await shape(PROJECT.portal),
        await shape(PROJECT.move),
      ];
    },
  },
  {
    method: 'projects.postUpdate',
    name: "a draft is posted once, with its text; not another project's, not a posted one",
    fixture,
    run: async (store) => {
      const posted = { body: 'sealed as posted', postedBy: BOB, postedAt: at(60) };
      return [
        await store.projects.postUpdate(PROJECT.move, NOTE.draft, posted),
        await store.projects.postUpdate(PROJECT.portal, NOTE.first, posted),
        await store.projects.postUpdate(PROJECT.portal, NOTE.draft, posted),
        await store.projects.postUpdate(PROJECT.portal, NOTE.draft, posted),
        (await store.projects.listUpdates(PROJECT.portal)).map(
          ({ id, status, body, postedBy, postedAt }) => ({ id, status, body, postedBy, postedAt })
        ),
      ];
    },
  },
  {
    method: 'projects.discardUpdateDraft',
    name: 'a draft goes; a posted update stays',
    fixture,
    run: async (store) => [
      await store.projects.discardUpdateDraft(PROJECT.portal, NOTE.first),
      await store.projects.discardUpdateDraft(PROJECT.portal, NOTE.draft),
      await store.projects.discardUpdateDraft(PROJECT.portal, NOTE.draft),
      (await store.projects.listUpdates(PROJECT.portal)).map((row) => row.id),
    ],
  },
  {
    method: 'projects.editPostedUpdate',
    name: "a posted update is corrected; not a draft, not another project's",
    fixture,
    run: async (store) => {
      const edited = { body: 'sealed as corrected', editedAt: at(70) };
      return [
        await store.projects.editPostedUpdate(PROJECT.move, NOTE.first, edited),
        await store.projects.editPostedUpdate(PROJECT.portal, NOTE.draft, edited),
        await store.projects.editPostedUpdate(PROJECT.portal, NOTE.first, edited),
        (await store.projects.listUpdates(PROJECT.portal)).map(
          ({ id, status, body, editedAt }) => ({
            id,
            status,
            body,
            editedAt,
          })
        ),
        await touched(store, PROJECT.portal),
      ];
    },
  },
  {
    method: 'projects.deletePostedUpdate',
    name: "a posted update goes; a draft stays; not another project's",
    fixture,
    run: async (store) => [
      await store.projects.deletePostedUpdate(PROJECT.move, NOTE.first),
      await store.projects.deletePostedUpdate(PROJECT.portal, NOTE.draft),
      await store.projects.deletePostedUpdate(PROJECT.portal, NOTE.first),
      (await store.projects.listUpdates(PROJECT.portal)).map((row) => row.id),
      await touched(store, PROJECT.portal),
    ],
  },
  {
    method: 'projects.listRisks',
    name: 'by project, oldest first, each with what it touches in plan order',
    fixture,
    run: async (store) => [
      await store.projects.listRisks([PROJECT.portal, PROJECT.move]),
      await store.projects.listRisks([PROJECT.bobs]),
      await store.projects.listRisks([]),
    ],
  },
  {
    method: 'projects.addRisk',
    name: "tied to the project's own milestones and deliverables only; to none",
    fixture,
    run: async (store) => {
      const about = {
        title: 'sealed title',
        severity: 2,
        likelihood: 3,
        plan: 'sealed plan',
        ownerSubject: BOB,
        raisedBy: ANN,
      };
      const tied = await store.projects.addRisk(PROJECT.portal, {
        ...about,
        milestoneIds: [STEP.charter, STEP.floor],
        deliverableIds: [WORK.list, WORK.plan],
      });
      const whole = await store.projects.addRisk(PROJECT.portal, {
        ...about,
        plan: null,
        ownerSubject: null,
        milestoneIds: [],
        deliverableIds: [],
      });
      return [
        (await store.projects.listRisks([PROJECT.portal]))
          .filter((row) => row.id === tied || row.id === whole)
          .map(({ id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...row }) => row),
        await touched(store, PROJECT.portal),
      ];
    },
  },
  {
    method: 'projects.updateRisk',
    name: "given fields only; ties replaced when given; not another project's",
    fixture,
    run: async (store) => [
      await store.projects.updateRisk(PROJECT.move, RISK.staging, { title: 'x' }),
      await store.projects.updateRisk(PROJECT.portal, RISK.staging, {
        likelihood: 1,
        ownerSubject: null,
      }),
      await risksOf(store, PROJECT.portal),
      await store.projects.updateRisk(PROJECT.portal, RISK.staging, {
        status: 'resolved',
        resolution: 'sealed how it ended',
        resolvedBy: ANN,
        resolvedAt: at(70),
        ties: { milestoneIds: [STEP.charter, STEP.floor], deliverableIds: [] },
      }),
      (await risksOf(store, PROJECT.portal)).filter((row) => row.id === RISK.staging),
      await touched(store, PROJECT.portal),
    ],
  },
  {
    method: 'projects.deleteRisk',
    name: "goes with what it touched; not another project's",
    fixture,
    run: async (store) => [
      await store.projects.deleteRisk(PROJECT.move, RISK.staging),
      await store.projects.deleteRisk(PROJECT.portal, RISK.staging),
      (await store.projects.listRisks([PROJECT.portal])).map((row) => row.id),
      await touched(store, PROJECT.portal),
      // A milestone that goes takes its ties, not the risk.
      await store.projects.deleteMilestone(PROJECT.portal, STEP.design),
      (await store.projects.listRisks([PROJECT.portal])).map((row) => row.id),
    ],
  },
  {
    method: 'projects.listFiles',
    name: 'by project, oldest first',
    fixture,
    run: async (store) => [
      await store.projects.listFiles([PROJECT.move, PROJECT.portal, PROJECT.bobs]),
      await store.projects.listFiles([]),
    ],
  },
  {
    method: 'projects.addFile',
    name: 'once per project',
    fixture,
    run: async (store) => [
      await store.projects.addFile(PROJECT.move, FILE.notes, ANN),
      await store.projects.addFile(PROJECT.move, FILE.notes, BOB),
      (await store.projects.listFiles([PROJECT.move])).map((row) => [row.artifactId, row.addedBy]),
    ],
  },
  {
    method: 'projects.removeFile',
    name: 'off one project, kept on the other',
    fixture,
    run: async (store) => [
      await store.projects.removeFile(PROJECT.portal, FILE.brief),
      await store.projects.removeFile(PROJECT.portal, FILE.brief),
      await store.projects.listFileProjects(FILE.brief),
    ],
  },
  {
    method: 'projects.setFileMove',
    name: 'on the project’s own file',
    fixture,
    run: async (store) => [
      await store.projects.setFileMove(PROJECT.portal, FILE.brief, MOVE),
      await store.projects.setFileMove(PROJECT.bobs, FILE.brief, MOVE),
      (await store.projects.listFiles([PROJECT.portal, PROJECT.move])).map((row) => [
        row.projectId,
        row.artifactId,
        row.moveTransferId,
      ]),
    ],
  },
  {
    method: 'projects.fileMoved',
    name: 'the pointer takes the file’s place, under who added it and when',
    fixture,
    run: async (store) => {
      const arrived = {
        driveId: 'drive-1',
        itemId: 'item-moved',
        filename: 'brief.pdf',
        contentType: 'application/pdf',
        sizeBytes: 2048,
        webUrl: 'https://contoso.sharepoint.com/item-moved',
      };
      const moved = await store.projects.fileMoved(PROJECT.portal, FILE.brief, arrived);
      return [
        typeof moved,
        // Already moved, and a project that never held it: nothing changes.
        await store.projects.fileMoved(PROJECT.portal, FILE.brief, arrived),
        await store.projects.fileMoved(PROJECT.bobs, FILE.brief, arrived),
        (await store.projects.listFiles([PROJECT.portal])).map((row) => row.artifactId),
        (await store.projects.listSharePointFiles([PROJECT.portal])).map((row) => [
          row.filename,
          row.itemId,
          row.addedBy,
          row.createdAt,
        ]),
        await store.projects.listFileProjects(FILE.brief),
      ];
    },
  },
  {
    method: 'projects.listFileProjects',
    name: 'every project that holds it',
    fixture,
    run: async (store) => [
      await store.projects.listFileProjects(FILE.brief),
      await store.projects.listFileProjects(FILE.notes),
      await store.projects.listFileProjects(uid(79)),
    ],
  },
  {
    method: 'projects.listFolders',
    name: 'the projects that have one',
    fixture,
    run: async (store) => [
      await store.projects.listFolders([PROJECT.move, PROJECT.portal]),
      await store.projects.listFolders([]),
    ],
  },
  {
    method: 'projects.setFolder',
    name: 'a first folder, and another in its place',
    fixture,
    run: async (store) => {
      await store.projects.setFolder(PROJECT.move, { ...FOLDER, setBy: ANN });
      await store.projects.setFolder(PROJECT.portal, {
        ...FOLDER,
        folderId: 'folder-2',
        folderPath: '',
        setBy: BOB,
      });
      return (await store.projects.listFolders([PROJECT.portal, PROJECT.move])).map(
        ({ setAt: _setAt, ...folder }) => folder
      );
    },
  },
  {
    method: 'projects.clearFolder',
    name: 'once; the files it put there stay listed',
    fixture,
    run: async (store) => [
      await store.projects.clearFolder(PROJECT.portal),
      await store.projects.clearFolder(PROJECT.portal),
      await store.projects.listFolders([PROJECT.portal]),
      (await store.projects.listSharePointFiles([PROJECT.portal])).length,
    ],
  },
  {
    method: 'projects.listSharePointFiles',
    name: 'by project, oldest first',
    fixture,
    run: async (store) => [
      await store.projects.listSharePointFiles([PROJECT.move, PROJECT.portal]),
      await store.projects.listSharePointFiles([]),
    ],
  },
  {
    method: 'projects.claimFileDetails',
    name: 'a pending file once, and a running one only when it was left behind',
    fixture,
    run: async (store) => [
      await store.projects.claimFileDetails(DOC.brief, at(60), at(50)),
      // Running since 60: taken already, until that is long enough ago.
      await store.projects.claimFileDetails(DOC.brief, at(61), at(50)),
      await store.projects.claimFileDetails(DOC.brief, at(80), at(70)),
      (await store.projects.listSharePointFiles([PROJECT.portal])).map((row) => [
        row.filename,
        row.detailsStatus,
        row.detailsAt,
      ]),
    ],
  },
  {
    method: 'projects.setFileDetails',
    name: 'what the file is about, and where describing it ended',
    fixture,
    run: async (store) => {
      const details = {
        title: 'Portal brief',
        description: 'What the portal is for.',
        tags: ['portal', 'brief'],
      };
      return [
        await store.projects.setFileDetails(PROJECT.portal, DOC.brief, {
          status: 'done',
          details,
          now: at(60),
        }),
        // A failure keeps what was there; another project's file is not this one's.
        await store.projects.setFileDetails(PROJECT.portal, DOC.brief, {
          status: 'failed',
          now: at(61),
        }),
        await store.projects.setFileDetails(PROJECT.move, DOC.brief, {
          status: 'done',
          details,
          now: at(62),
        }),
        (await store.projects.listSharePointFiles([PROJECT.portal, PROJECT.move])).map((row) => [
          row.filename,
          row.title,
          row.description,
          row.tags,
          row.detailsStatus,
          row.detailsAt,
        ]),
      ];
    },
  },
  {
    method: 'projects.addSharePointFile',
    name: 'an item once per project',
    fixture,
    run: async (store) => {
      const file = {
        driveId: 'drive-1',
        itemId: 'item-notes',
        filename: 'Notes.pdf',
        contentType: 'application/pdf',
        sizeBytes: 512,
        webUrl: 'https://contoso.sharepoint.com/item-notes',
        addedBy: ANN,
      };
      const added = await store.projects.addSharePointFile(PROJECT.move, file);
      return [
        typeof added,
        await store.projects.addSharePointFile(PROJECT.move, file),
        (await store.projects.listSharePointFiles([PROJECT.move])).map((row) => [
          row.filename,
          row.sizeBytes,
          row.addedBy,
        ]),
      ];
    },
  },
  {
    method: 'projects.removeSharePointFile',
    name: 'one of the project’s own, once',
    fixture,
    run: async (store) => [
      await store.projects.removeSharePointFile(PROJECT.move, DOC.brief),
      await store.projects.removeSharePointFile(PROJECT.portal, DOC.brief),
      await store.projects.removeSharePointFile(PROJECT.portal, DOC.brief),
      (await store.projects.listSharePointFiles([PROJECT.portal, PROJECT.move])).map(
        (row) => row.id
      ),
    ],
  },
  {
    method: 'projects.listTickets',
    name: 'by project and deliverable, oldest first',
    fixture,
    run: async (store) => [
      await store.projects.listTickets([PROJECT.move, PROJECT.portal, PROJECT.bobs]),
      await store.projects.listTickets([]),
    ],
  },
  {
    method: 'projects.addTicket',
    name: 'once per deliverable, and only on a deliverable of the project',
    fixture,
    run: async (store) => [
      await store.projects.addTicket(PROJECT.portal, WORK.emails, 'ENG-12', ANN),
      await store.projects.addTicket(PROJECT.portal, WORK.emails, 'ENG-12', BOB),
      await store.projects.addTicket(PROJECT.move, WORK.emails, 'ENG-40', ANN),
      (await store.projects.listTickets([PROJECT.portal]))
        .filter((row) => row.deliverableId === WORK.emails)
        .map((row) => [row.key, row.addedBy]),
    ],
  },
  {
    method: 'projects.removeTicket',
    name: 'off one deliverable, kept on the other',
    fixture,
    run: async (store) => [
      await store.projects.removeTicket(PROJECT.portal, WORK.flow, 'ENG-12'),
      await store.projects.removeTicket(PROJECT.portal, WORK.flow, 'ENG-12'),
      await store.projects.removeTicket(PROJECT.move, WORK.flow, 'HELP-7'),
      (await store.projects.listTickets([PROJECT.portal, PROJECT.move])).map((row) => row.key),
    ],
  },
  {
    method: 'projects.listCharters',
    name: 'by project, oldest version first',
    fixture,
    run: async (store) => [
      await store.projects.listCharters([PROJECT.portal]),
      (await store.projects.listCharters([PROJECT.move, PROJECT.portal, PROJECT.bobs])).map(
        (row) => `${row.projectId === PROJECT.portal ? 'portal' : 'move'} ${row.version}`
      ),
      await store.projects.listCharters([]),
    ],
  },
  {
    method: 'projects.addCharter',
    name: 'the next version, as a draft; the first; refused while one is open',
    fixture,
    run: async (store) => {
      const third = await store.projects.addCharter(PROJECT.portal, {
        authorSubject: BOB,
        body: 'sealed body 3',
        summary: 'sealed summary 3',
      });
      const first = await store.projects.addCharter(PROJECT.bobs, {
        authorSubject: BOB,
        body: 'sealed first',
        summary: null,
      });
      const charters = await store.projects.listCharters([PROJECT.portal, PROJECT.bobs]);
      return [
        settled(charters.find((row) => row.id === third) ?? null),
        settled(charters.find((row) => row.id === first) ?? null),
        await touched(store, PROJECT.portal),
        await store.projects.addCharter(PROJECT.portal, {
          authorSubject: ANN,
          body: 'x',
          summary: null,
        }),
        await store.projects.addCharter(PROJECT.move, {
          authorSubject: ANN,
          body: 'x',
          summary: null,
        }),
        await touched(store, PROJECT.move),
      ];
    },
  },
  {
    method: 'projects.approveCharter',
    name: "a yes, once however often it is said; another project's",
    fixture,
    run: async (store) => [
      await store.projects.approveCharter(PROJECT.move, CHARTER.moves, CAT),
      await store.projects.approveCharter(PROJECT.move, CHARTER.moves, ANN),
      (await store.projects.listCharters([PROJECT.move]))[0]?.approvedBy,
      await touched(store, PROJECT.move),
      await store.projects.approveCharter(PROJECT.portal, CHARTER.moves, CAT),
      await touched(store, PROJECT.portal),
    ],
  },
  {
    method: 'projects.updateCharter',
    name: "given fields only, a draft again loses its yeses; another project's",
    fixture,
    run: async (store) => {
      const updated = await store.projects.updateCharter(PROJECT.move, CHARTER.moves, {
        status: 'draft',
        decidedBy: CAT,
        decidedAt: at(60),
        note: 'sealed note',
        override: true,
      });
      const [moves] = await store.projects.listCharters([PROJECT.move]);
      return [
        updated,
        settled(moves ?? null),
        moves?.updatedAt.getTime() !== at(1).getTime(),
        await touched(store, PROJECT.move),
        await store.projects.updateCharter(PROJECT.portal, CHARTER.moves, { status: 'approved' }),
        await touched(store, PROJECT.portal),
      ];
    },
  },
  {
    method: 'projects.deleteCharter',
    name: "one; another project's",
    fixture,
    run: async (store) => [
      await store.projects.deleteCharter(PROJECT.portal, CHARTER.moves),
      await store.projects.deleteCharter(PROJECT.move, CHARTER.moves),
      await store.projects.listCharters([PROJECT.move]),
      await touched(store, PROJECT.move),
      await touched(store, PROJECT.portal),
    ],
  },
  {
    method: 'projects.listRunningNames',
    name: 'every running project by name; a closed one is left out',
    fixture,
    run: async (store) => {
      await store.projects.update(PROJECT.bobs, { closedAs: 'completed' });
      return (await store.projects.listRunningNames()).map((row) => row.name);
    },
  },
  {
    method: 'projects.listPublic',
    name: 'the running public ones, newest first; a closed one is left out',
    fixture,
    run: async (store) => {
      const none = ids(await store.projects.listPublic(10));
      await store.projects.update(PROJECT.portal, { visibility: 'public' });
      await store.projects.update(PROJECT.move, { visibility: 'public' });
      await store.projects.update(PROJECT.bobs, { visibility: 'public', closedAs: 'completed' });
      const both = await store.projects.listPublic(10);
      return [
        none,
        new Set(ids(both)).size === 2 && both.every((row) => row.visibility === 'public'),
        both.some((row) => row.id === PROJECT.bobs),
        (await store.projects.listPublic(1)).length,
      ];
    },
  },
  {
    method: 'projects.listFaqs',
    name: "one project's, oldest first; none",
    fixture,
    run: async (store) => [
      await store.projects.listFaqs(PROJECT.portal),
      (await store.projects.listFaqs(PROJECT.move)).map((row) => row.id),
      await store.projects.listFaqs(PROJECT.bobs),
    ],
  },
  {
    method: 'projects.addFaq',
    name: 'from an ask, and written by hand',
    fixture,
    run: async (store) => {
      const about = { question: 'sealed q', answer: 'sealed a', answeredBy: BOB };
      const asked = await store.projects.addFaq(PROJECT.bobs, { ...about, requestId: null });
      const tied = await store.projects.addFaq(PROJECT.move, { ...about, requestId: ASK.moves });
      const shape = async (projectId: string, id: string) =>
        (await store.projects.listFaqs(projectId))
          .filter((row) => row.id === id)
          .map(({ id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...row }) => row);
      return [await shape(PROJECT.bobs, asked), await shape(PROJECT.move, tied)];
    },
  },
  {
    method: 'projects.updateFaq',
    name: "rewords the project's own; the other half stays",
    fixture,
    run: async (store) => [
      await store.projects.updateFaq(PROJECT.move, FAQ.phones, { answer: 'no' }),
      await store.projects.updateFaq(PROJECT.portal, FAQ.phones, {
        answer: 'sealed better answer',
      }),
      await store.projects.updateFaq(PROJECT.portal, FAQ.history, { question: 'sealed better q' }),
      (await store.projects.listFaqs(PROJECT.portal)).map((row) => ({
        id: row.id,
        question: row.question,
        answer: row.answer,
        reworded: row.updatedAt.getTime() !== row.createdAt.getTime(),
      })),
    ],
  },
  {
    method: 'projects.deleteFaq',
    name: "the project's own, once",
    fixture,
    run: async (store) => [
      await store.projects.deleteFaq(PROJECT.move, FAQ.phones),
      await store.projects.deleteFaq(PROJECT.portal, FAQ.phones),
      await store.projects.deleteFaq(PROJECT.portal, FAQ.phones),
      (await store.projects.listFaqs(PROJECT.portal)).map((row) => row.id),
    ],
  },
  {
    method: 'projects.listDecisions',
    name: "one project's, newest first, each with its votes oldest first; none",
    fixture,
    run: async (store) => [
      await store.projects.listDecisions(PROJECT.portal),
      (await store.projects.listDecisions(PROJECT.move)).map((row) => row.id),
      await store.projects.listDecisions(PROJECT.bobs),
    ],
  },
  {
    method: 'projects.addDecision',
    name: 'opens with the rule it is given and no votes',
    fixture,
    run: async (store) => {
      const id = await store.projects.addDecision(PROJECT.bobs, {
        title: 'sealed title',
        detail: 'sealed detail',
        requestId: null,
        rule: 'plurality',
        stakeholdersVote: false,
        raisedBy: BOB,
      });
      return (await store.projects.listDecisions(PROJECT.bobs)).map(
        ({ id: rowId, createdAt: _createdAt, updatedAt: _updatedAt, ...row }) => ({
          ...row,
          isNew: rowId === id,
        })
      );
    },
  },
  {
    method: 'projects.decideDecision',
    name: 'an open one is deferred, then decided for good; not another project’s',
    fixture,
    run: async (store) => {
      const outcome = {
        status: 'deferred',
        reason: 'sealed why',
        overrideNote: null,
        deferredUntil: 'after UAT',
        decidedBy: ANN,
        decidedAt: at(90),
        deliverableId: null,
      };
      const accepted = {
        ...outcome,
        status: 'accepted',
        overrideNote: 'sealed override',
        deferredUntil: null,
        deliverableId: WORK.list,
      };
      const one = async () =>
        (await store.projects.listDecisions(PROJECT.portal))
          .filter((row) => row.id === CALL.spanish)
          .map(({ votes: _votes, createdAt: _createdAt, updatedAt: _updatedAt, ...row }) => row);
      const wrong = await store.projects.decideDecision(PROJECT.move, CALL.spanish, outcome);
      const deferred = await store.projects.decideDecision(PROJECT.portal, CALL.spanish, outcome);
      const then = await one();
      return [
        wrong,
        deferred,
        then,
        await store.projects.decideDecision(PROJECT.portal, CALL.spanish, accepted),
        await store.projects.decideDecision(PROJECT.portal, CALL.spanish, outcome),
        await store.projects.decideDecision(PROJECT.portal, CALL.sso, outcome),
        await one(),
      ];
    },
  },
  {
    method: 'projects.castVote',
    name: 'a vote is cast and changed while it is open; not once decided, not another project’s',
    fixture,
    run: async (store) => {
      const votes = async () =>
        (await store.projects.listDecisions(PROJECT.portal))
          .filter((row) => row.id === CALL.spanish)
          .flatMap((row) => row.votes.map((vote) => `${vote.subject} ${vote.vote}`))
          .sort();
      return [
        await store.projects.castVote(PROJECT.move, CALL.spanish, ANN, 'against'),
        await store.projects.castVote(PROJECT.portal, CALL.sso, BOB, 'for'),
        await store.projects.castVote(PROJECT.portal, CALL.spanish, BOB, 'for'),
        await store.projects.castVote(PROJECT.portal, CALL.spanish, 'dee', 'abstain'),
        await votes(),
      ];
    },
  },
];
