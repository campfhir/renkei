import {
  askBotRefusal,
  botDeliverableRefusal,
  botTask,
  leadCandidates,
  leadChoice,
  leadPrompt,
  bringBotRefusal,
  helperOptions,
  helperRefusal,
  removeBotRefusal,
  workIsLive,
} from './bots';

const writer = { agentId: 'writer', broughtBy: 'bob', enabled: true, focus: null };
const watcher = { agentId: 'watcher', broughtBy: 'ann', enabled: true, focus: null };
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

  it('is handed the work by the person it was given to, and by nobody else', () => {
    const bobs = { ownerSubject: 'bob' };
    expect(helperRefusal('bob', bobs, bots, 'writer')).toBeNull();
    expect(helperRefusal('ann', bobs, bots, 'writer')).toMatch(/person it was given to/);
    expect(helperRefusal('bob', bobs, bots, 'watcher')).toMatch(/brought it in/);
    expect(helperRefusal('ann', { ownerSubject: null }, bots, 'watcher')).toMatch(/owner first/);
  });

  it('is taken back by that person', () => {
    expect(helperRefusal('bob', { ownerSubject: 'bob' }, bots, null)).toBeNull();
    expect(helperRefusal('ann', { ownerSubject: 'bob' }, bots, null)).toMatch(/given to/);
  });

  it('changes only the work handed to it, unless its person changes the plan', () => {
    expect(botDeliverableRefusal('contributor', { helperAgentId: 'writer' }, 'writer')).toBeNull();
    expect(botDeliverableRefusal('contributor', { helperAgentId: null }, 'writer')).toMatch(
      /not handed to you/
    );
    expect(botDeliverableRefusal('manager', { helperAgentId: null }, 'watcher')).toBeNull();
    expect(
      botDeliverableRefusal('product_owner', { helperAgentId: 'writer' }, 'watcher')
    ).toBeNull();
  });
});

describe("a person's bots taking the lead", () => {
  const reader = { agentId: 'reader', broughtBy: 'bob', enabled: false, focus: 'Research' };

  it('is among their own bots that are switched on', () => {
    expect(leadCandidates([writer, watcher, reader], 'bob')).toEqual([writer]);
    expect(leadCandidates([writer, watcher], 'cat')).toEqual([]);
  });

  it('shows the model the work and what each bot is for', () => {
    expect(
      leadPrompt(
        {
          name: 'Welcome emails',
          milestone: 'Design',
          doneWhen: [{ text: 'Three drafted', met: false }],
        },
        [
          { agentId: 'writer', name: 'Writer', description: 'Drafts text', focus: 'Emails' },
          { agentId: 'reader', name: 'Reader', description: null, focus: null },
        ]
      )
    ).toBe(
      [
        'Work to hand out: Welcome emails (milestone: Design)',
        'It is done when:',
        '- Three drafted',
        '',
        'The bots that could take it:',
        '- writer: Writer — here for: Emails — Drafts text',
        '- reader: Reader',
      ].join('\n')
    );
  });

  it('takes the choice only when it is one of them', () => {
    expect(leadChoice([writer], 'writer')).toBe('writer');
    expect(leadChoice([writer], 'watcher')).toBeNull();
    expect(leadChoice([writer], undefined)).toBeNull();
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

  const emails = {
    ask: '  Draft the welcome email. ',
    person: 'Bob',
    focus: 'Emails and copy',
    project: { id: 'p1', name: 'Client portal', goal: 'Onboard clients in a day' },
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
      id: 'd1',
      name: 'Welcome emails',
      dueDate: '2027-03-12',
      doneWhen: [
        { text: 'Three emails drafted', met: false },
        { text: 'Tone agreed', met: true },
      ],
    },
  };

  it('hands the bot the ask and what it is part of', () => {
    expect(botTask(emails).split('\n').slice(0, 13)).toEqual([
      'Draft the welcome email.',
      '',
      'This is a deliverable on a project. It was given to Bob, who handed it to you and stays answerable for it.',
      'Project: Client portal — Onboard clients in a day (projectId p1)',
      'Deliverable: Welcome emails (deliverableId d1; milestone: Design, due 2027-03-12)',
      'It is done when:',
      '- Three emails drafted',
      '- Tone agreed (already met)',
      'Why the project exists: Onboarding takes weeks',
      'In scope:',
      '- Welcome emails',
      'Not in scope:',
      '- Billing',
    ]);
  });

  it('tells the bot what it is there for, to leave alone what does not suit it, and that sign-off is a person’s', () => {
    const how = botTask(emails).split('How to work on it:\n')[1];
    expect(how).toContain('you are there for: Emails and copy');
    expect(how).toMatch(/outside what you are for.*do not attempt it.*stays with Bob/);
    expect(how).toMatch(/hand it in \(status in_review\). A person signs it off/);
    expect(botTask({ ...emails, focus: null })).not.toContain('you are there for');
  });

  it('says only what there is to say', () => {
    const task = botTask({
      ask: 'Find the client list',
      person: 'Ann',
      focus: null,
      project: { id: 'p2', name: 'Move', goal: null },
      charter: null,
      milestone: 'Prep',
      deliverable: { id: 'd2', name: 'List', dueDate: null, doneWhen: [] },
    });
    expect(task.split('\n').slice(3, 6)).toEqual([
      'Project: Move (projectId p2)',
      'Deliverable: List (deliverableId d2; milestone: Prep)',
      '',
    ]);
  });
});
