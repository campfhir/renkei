import {
  askBotRefusal,
  botTask,
  bringBotRefusal,
  helperOptions,
  helperRefusal,
  removeBotRefusal,
  workIsLive,
} from './bots';

const writer = { agentId: 'writer', broughtBy: 'bob', enabled: true };
const watcher = { agentId: 'watcher', broughtBy: 'ann', enabled: true };
const bots = [writer, watcher];

describe('bringing a bot in', () => {
  it('is for people who do work, with a bot of their own', () => {
    expect(bringBotRefusal('contributor', 'bob', { ownerSubject: 'bob' })).toBeNull();
    expect(bringBotRefusal('manager', 'ann', { ownerSubject: 'ann' })).toBeNull();
    expect(bringBotRefusal('contributor', 'bob', { ownerSubject: 'ann' })).toMatch(/your own/);
    expect(bringBotRefusal('contributor', 'bob', null)).toMatch(/your own/);
    expect(bringBotRefusal('stakeholder', 'sue', { ownerSubject: 'sue' })).toMatch(/Stakeholders/);
  });

  it('is undone by whoever brought it, or the project manager', () => {
    expect(removeBotRefusal('contributor', 'bob', writer)).toBeNull();
    expect(removeBotRefusal('manager', 'ann', writer)).toBeNull();
    expect(removeBotRefusal('product_owner', 'cat', writer)).toMatch(/whoever brought it/);
  });
});

describe('a bot helping with a deliverable', () => {
  it("is one of its owner's", () => {
    expect(helperOptions(bots, { ownerSubject: 'bob' })).toEqual([writer]);
    expect(helperOptions(bots, { ownerSubject: null })).toEqual([]);
  });

  it('is chosen by its owner or whoever changes the plan', () => {
    const bobs = { ownerSubject: 'bob' };
    expect(helperRefusal('contributor', 'bob', bobs, bots, 'writer')).toBeNull();
    expect(helperRefusal('manager', 'ann', bobs, bots, 'writer')).toBeNull();
    expect(helperRefusal('contributor', 'dan', bobs, bots, 'writer')).toMatch(/someone else/);
    expect(helperRefusal('contributor', 'bob', bobs, bots, 'watcher')).toMatch(/brought it in/);
    expect(helperRefusal('manager', 'ann', { ownerSubject: null }, bots, 'watcher')).toMatch(
      /owner first/
    );
  });

  it('can always be taken off by them', () => {
    expect(helperRefusal('contributor', 'bob', { ownerSubject: 'bob' }, bots, null)).toBeNull();
    expect(helperRefusal('manager', 'ann', { ownerSubject: null }, bots, null)).toBeNull();
  });
});

describe('asking the bot for work', () => {
  const flow = { helperAgentId: 'writer', status: 'in_progress' };

  it('is for the person who brought it in', () => {
    expect(askBotRefusal('bob', flow, bots)).toBeNull();
    expect(askBotRefusal('ann', flow, bots)).toMatch(/brought it in/);
  });

  it('needs a bot on the deliverable, switched on, and work still open', () => {
    expect(askBotRefusal('bob', { ...flow, helperAgentId: null }, bots)).toMatch(/No bot/);
    expect(askBotRefusal('bob', flow, [{ ...writer, enabled: false }])).toMatch(/switched off/);
    expect(askBotRefusal('bob', { ...flow, status: 'done' }, bots)).toMatch(/signed off/);
  });

  it('is looked at again while any of it can still move', () => {
    expect(workIsLive([{ phase: 'replied' }, { phase: 'working' }])).toBe(true);
    expect(workIsLive([{ phase: 'replied' }, { phase: 'failed' }])).toBe(false);
    expect(workIsLive([])).toBe(false);
  });

  it('hands the bot the ask and what it is part of', () => {
    const task = botTask({
      ask: '  Draft the welcome email. ',
      project: { name: 'Client portal', goal: 'Onboard clients in a day' },
      charter: {
        why: 'Onboarding takes weeks',
        done: [],
        inScope: ['Welcome emails'],
        outOfScope: ['Billing'],
        decides: [],
        risks: [],
      },
      milestone: 'Design',
      deliverable: {
        name: 'Welcome emails',
        dueDate: '2027-03-12',
        doneWhen: [
          { text: 'Three emails drafted', met: false },
          { text: 'Tone agreed', met: true },
        ],
      },
    });
    expect(task).toBe(
      [
        'Draft the welcome email.',
        '',
        'This is for a deliverable on a project. What it is part of:',
        'Project: Client portal — Onboard clients in a day',
        'Deliverable: Welcome emails (milestone: Design, due 2027-03-12)',
        'It is done when:',
        '- Three emails drafted',
        '- Tone agreed (already met)',
        'Why the project exists: Onboarding takes weeks',
        'In scope:',
        '- Welcome emails',
        'Not in scope:',
        '- Billing',
      ].join('\n')
    );
  });

  it('says only what there is to say', () => {
    const task = botTask({
      ask: 'Find the client list',
      project: { name: 'Move', goal: null },
      charter: null,
      milestone: 'Prep',
      deliverable: { name: 'List', dueDate: null, doneWhen: [] },
    });
    expect(task.split('\n').slice(3)).toEqual([
      'Project: Move',
      'Deliverable: List (milestone: Prep)',
    ]);
  });
});
