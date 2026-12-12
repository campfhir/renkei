import {
  NO_TASKS,
  RECENT_WINDOW,
  TASK_ROWS,
  botStatus,
  botTabs,
  showsAbout,
  canStartByHand,
  messageButton,
  needsOlderTasks,
  tabForHash,
  tabForKey,
  tabFromParam,
  tabQuery,
  tasksView,
  usesOf,
} from './bot-page.model';

const owner = botTabs(true);
const colleague = botTabs(false);

/** `count` pieces of work with this status, ids counting up from `from`. */
const work = (status: string, count: number, from = 0) =>
  Array.from({ length: count }, (_, index) => ({ id: `${status}-${from + index}`, status }));

describe('a bot page’s tabs', () => {
  it('the owner has Tasks, Watches, What it knows, What it may do, Usage and Shared with', () => {
    expect(owner.map((tab) => tab.label)).toEqual([
      'Tasks',
      'Watches',
      'What it knows',
      'What it may do',
      'Usage',
      'Shared with',
    ]);
  });

  it('a colleague it was shared with has no Shared with tab', () => {
    expect(colleague.map((tab) => tab.id)).toEqual(['tasks', 'watches', 'knows', 'may', 'usage']);
  });

  it('opens on Tasks unless the address names another tab', () => {
    expect(tabFromParam(null, owner)).toBe('tasks');
    expect(tabFromParam('knows', owner)).toBe('knows');
    expect(tabFromParam('may', colleague)).toBe('may');
  });

  it('opens on Tasks for a tab nobody has, or one this viewer lacks', () => {
    expect(tabFromParam('runs', owner)).toBe('tasks');
    expect(tabFromParam('shared', colleague)).toBe('tasks');
  });

  it('a pressed tab is named in the address, and Tasks is not', () => {
    expect(tabQuery('knows', '')).toBe('?tab=knows');
    expect(tabQuery('tasks', '?tab=knows')).toBe('');
  });

  it('pressing a tab keeps the rest of the address', () => {
    expect(tabQuery('may', '?tour=agent-detail')).toBe('?tour=agent-detail&tab=may');
    expect(tabQuery('tasks', '?tour=agent-detail&tab=may')).toBe('?tour=agent-detail');
  });

  it('the arrows step through the tabs and wrap at the ends', () => {
    expect(tabForKey('ArrowRight', 'tasks', owner)).toBe('watches');
    expect(tabForKey('ArrowRight', 'shared', owner)).toBe('tasks');
    expect(tabForKey('ArrowLeft', 'tasks', owner)).toBe('shared');
    expect(tabForKey('ArrowLeft', 'tasks', colleague)).toBe('usage');
  });

  it('Home and End go to the first and last tab; other keys go nowhere', () => {
    expect(tabForKey('Home', 'may', owner)).toBe('tasks');
    expect(tabForKey('End', 'tasks', owner)).toBe('shared');
    expect(tabForKey('Enter', 'tasks', owner)).toBeNull();
  });
});

describe('a link to a place on a bot’s page', () => {
  it('a link to the Improve report opens What it knows, where the report is', () => {
    expect(tabForHash('#improve', owner)).toBe('knows');
    expect(tabForHash('#improve', colleague)).toBe('knows');
  });

  it('an address that names no place, or an unknown one, changes no tab', () => {
    expect(tabForHash('', owner)).toBeNull();
    expect(tabForHash('#elsewhere', owner)).toBeNull();
  });
});

describe('the line under a bot’s name', () => {
  it('a bot with nothing in hand is Free', () => {
    expect(botStatus(true, [])).toEqual({ tone: 'free', line: 'Free' });
  });

  it('says how many tasks it is working on, what is up next included', () => {
    expect(botStatus(true, [{ status: 'running', count: 1 }]).line).toBe('Working on 1 task');
    expect(
      botStatus(true, [
        { status: 'running', count: 1 },
        { status: 'queued', count: 2 },
      ])
    ).toEqual({ tone: 'working', line: 'Working on 3 tasks' });
  });

  it('a task waiting for the person comes before the work in hand', () => {
    expect(
      botStatus(true, [
        { status: 'running', count: 4 },
        { status: 'waiting', count: 1 },
      ])
    ).toEqual({ tone: 'waiting', line: 'Waiting for you' });
  });

  it('a bot that is off says Off, whatever is left in its queue', () => {
    expect(botStatus(false, [{ status: 'queued', count: 3 }])).toEqual({
      tone: 'off',
      line: 'Off',
    });
  });
});

describe('the Message button', () => {
  it('opens a new chat with the bot', () => {
    expect(messageButton('a1', true)).toEqual({ href: '/chat/new?agent=a1', reason: null });
  });

  it('cannot be pressed while the bot is off, and says why', () => {
    const button = messageButton('a1', false);
    expect(button.href).toBeNull();
    expect(button.reason).toBe('It is off. Turn it on to message it.');
  });
});

describe('Start a task now', () => {
  it('is offered for a bot that watches nothing, or has a schedule or another way in', () => {
    expect(canStartByHand([])).toBe(true);
    expect(canStartByHand(['schedule'])).toBe(true);
    expect(canStartByHand(['event', 'api'])).toBe(true);
  });

  it('is not offered for a bot that only starts from what it watches', () => {
    expect(canStartByHand(['event'])).toBe(false);
    expect(canStartByHand(['event', 'event'])).toBe(false);
  });
});

describe('the Tasks tab', () => {
  it('a bot that has done nothing has no rows and no quiet line', () => {
    expect(tasksView([])).toEqual({ rows: [], line: null, more: false });
    expect(NO_TASKS).toBe('No tasks yet. Message it, or give it something to watch.');
  });

  it('lists the tasks in the order they came, newest first', () => {
    const recent = [...work('running', 1), ...work('succeeded', 2), ...work('failed', 1)];
    const view = tasksView(recent);
    expect(view.rows).toEqual(recent);
    expect(view.line).toBeNull();
    expect(view.more).toBe(false);
  });

  it('leaves out what needed nothing, and counts it in one quiet line', () => {
    const view = tasksView([
      ...work('stopped', 2),
      ...work('succeeded', 1),
      ...work('stopped', 3, 2),
      ...work('waiting', 1),
    ]);
    expect(view.rows.map((run) => run.status)).toEqual(['succeeded', 'waiting']);
    expect(view.line).toBe('It looked at 7 things and found 2 tasks in them; 5 needed nothing.');
  });

  it('a bot that only ever found nothing to do has the line and no rows', () => {
    const view = tasksView(work('stopped', 4));
    expect(view.rows).toEqual([]);
    expect(view.line).toBe('It looked at 4 things and found nothing to do; 4 needed nothing.');
  });

  it(`shows ${TASK_ROWS} tasks and says there are more`, () => {
    const view = tasksView(work('succeeded', TASK_ROWS + 3));
    expect(view.rows).toHaveLength(TASK_ROWS);
    expect(view.rows[0]).toEqual({ id: 'succeeded-0', status: 'succeeded' });
    expect(view.more).toBe(true);
  });

  it('a full window of mostly nothing-to-do asks for the latest tasks by themselves', () => {
    const quiet = [...work('succeeded', 2), ...work('stopped', RECENT_WINDOW - 2)];
    expect(needsOlderTasks(quiet)).toBe(true);
    expect(needsOlderTasks(work('stopped', 5))).toBe(false);
    expect(needsOlderTasks(work('succeeded', RECENT_WINDOW))).toBe(false);
  });

  it('the latest tasks fill the rows; the quiet line still counts the window', () => {
    const quiet = [...work('succeeded', 2), ...work('stopped', RECENT_WINDOW - 2)];
    const latest = work('succeeded', 6);
    const view = tasksView(quiet, latest);
    expect(view.rows).toEqual(latest);
    expect(view.line).toBe(
      `It looked at ${RECENT_WINDOW} things and found 2 tasks in them; ${RECENT_WINDOW - 2} needed nothing.`
    );
    expect(view.more).toBe(true);
  });
});

describe('what the About card says a bot uses', () => {
  const catalog = [
    { label: 'Jira', toolPrefix: 'jira_*', userConnectable: true },
    { label: 'Jira administration', toolPrefix: 'jira_admin_*', userConnectable: true },
    { label: 'Outlook', toolPrefix: 'outlook_*', userConnectable: true },
    { label: 'Renkei cards', toolPrefix: 'card_*', userConnectable: false },
    { label: 'Knowledge', toolPrefix: 'search_knowledge, knowledge_*', userConnectable: false },
    { label: 'Web search', toolPrefix: 'web_search', userConnectable: true },
  ];

  it('names each connector once, in the catalog’s order', () => {
    expect(usesOf(['outlook_send', 'jira_search', 'outlook_list', 'jira_get'], catalog)).toEqual([
      'Jira',
      'Outlook',
    ]);
  });

  it('a tool belongs to the connector whose prefix claims most of its name', () => {
    expect(usesOf(['jira_admin_list_users'], catalog)).toEqual(['Jira administration']);
  });

  it('a pattern with no star is one tool by its whole name', () => {
    expect(usesOf(['web_search'], catalog)).toEqual(['Web search']);
    expect(usesOf(['web_search_more'], catalog)).toEqual([]);
  });

  it('leaves out Renkei’s own surfaces', () => {
    expect(usesOf(['card_create', 'search_knowledge', 'knowledge_add'], catalog)).toEqual([]);
  });

  it('names an added server’s tools by the server, after the rest', () => {
    expect(usesOf(['crm__find', 'crm__update', 'outlook_send'], catalog)).toEqual([
      'Outlook',
      'crm',
    ]);
  });

  it('a bot with no tools uses nothing', () => {
    expect(usesOf([], catalog)).toEqual([]);
  });
});

describe('the About card', () => {
  it('sits beside every tab but Usage, which takes the whole width', () => {
    expect(owner.filter((tab) => !showsAbout(tab.id)).map((tab) => tab.id)).toEqual(['usage']);
  });
});
