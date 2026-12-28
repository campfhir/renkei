import type { ChatBlock, ChatMessageView } from './views';
import { segment, type ToolResult } from './segment';

function assistantMessage(id: string, blocks: ChatBlock[]): ChatMessageView {
  return {
    id,
    turnId: 't1',
    seq: 1,
    role: 'assistant',
    kind: 'assistant',
    status: 'complete',
    blocks,
    llmModelId: null,
    provider: null,
    model: null,
    stopReason: null,
    usage: null,
    error: null,
    createdAt: new Date(0).toISOString(),
    attachments: [],
  };
}

function toolUse(id: string, name: string, input: Record<string, unknown>): ChatBlock {
  return { type: 'tool_use', id, name, input };
}

function toolResult(toolUseId: string, text: string): ToolResult {
  return { type: 'tool_result', toolUseId, content: text };
}

describe('segment', () => {
  it('gives a code_delegate call one helper bot card', () => {
    const messages = [assistantMessage('m1', [toolUse('d1', 'code_delegate', { task: 'go' })])];
    const out = segment(messages, new Map());
    expect(out.filter((part) => part.kind === 'subagent')).toHaveLength(1);
  });

  it('gives a tool script one card of its own too: its steps are kept as a run', () => {
    const messages = [
      assistantMessage('m1', [toolUse('s1', 'execute_tools', { summary: 'Counting', code: '1' })]),
    ];
    const out = segment(messages, new Map());
    expect(out.filter((part) => part.kind === 'subagent')).toHaveLength(1);
    expect(out.filter((part) => part.kind === 'work')).toHaveLength(0);
  });

  it('gives an ordinary chat’s chat_delegate call the same helper bot card', () => {
    const messages = [
      assistantMessage('m1', [toolUse('d1', 'chat_delegate', { task: 'read the tickets' })]),
    ];
    const out = segment(messages, new Map());
    expect(out.filter((part) => part.kind === 'subagent')).toHaveLength(1);
    expect(out.filter((part) => part.kind === 'work')).toHaveLength(0);
  });

  it('folds a second sighting of the same call id into the first card', () => {
    // The same tool_use id at two positions — the shape a streaming index
    // that does not line up with the final response's would produce: a
    // stale, still-empty copy beside the one the stream finished parsing.
    const messages = [
      assistantMessage('m1', [
        toolUse('d1', 'code_delegate', {}),
        toolUse('d1', 'code_delegate', { task: 'go' }),
      ]),
    ];
    const out = segment(messages, new Map());
    const cards = out.filter((part) => part.kind === 'subagent');
    expect(cards).toHaveLength(1);
    expect(cards[0]?.kind === 'subagent' && cards[0].step.block.input).toEqual({ task: 'go' });
  });

  it('updates the one card once the report arrives, across two messages', () => {
    const messages = [
      assistantMessage('m1', [toolUse('d1', 'code_delegate', { task: 'go' })]),
      assistantMessage('m2', [toolUse('d1', 'code_delegate', { task: 'go' })]),
    ];
    const results = new Map([['d1', toolResult('d1', 'Helper bot done.')]]);
    const out = segment(messages, results);
    const cards = out.filter((part) => part.kind === 'subagent');
    expect(cards).toHaveLength(1);
    expect(cards[0]?.kind === 'subagent' && cards[0].step.result?.content).toBe('Helper bot done.');
  });

  it('folds a repeated milestone call id the same way', () => {
    const messages = [
      assistantMessage('m1', [
        toolUse('p1', 'code_git_push', {}),
        toolUse('p1', 'code_git_push', { branch: 'main' }),
      ]),
    ];
    const out = segment(messages, new Map(), { codeSpace: true });
    expect(out.filter((part) => part.kind === 'milestone')).toHaveLength(1);
  });

  it('lifts a host act on a pull request, a commit or a branch as a milestone in a code chat', () => {
    const messages = [
      assistantMessage('m1', [
        toolUse('b1', 'bitbucket_create_branch', { name: 'feat/x' }),
        toolUse('c1', 'github_commit_files', { branch: 'feat/x' }),
        toolUse('p1', 'github_create_pull_request', { title: 'Fix' }),
      ]),
    ];
    const out = segment(messages, new Map(), { codeSpace: true });
    expect(out.filter((part) => part.kind === 'milestone')).toHaveLength(3);
    expect(out.filter((part) => part.kind === 'work')).toHaveLength(0);
  });

  it('outside a code space, a word to the host folds like any other call', () => {
    const messages = [
      assistantMessage('m1', [
        toolUse('p1', 'github_create_pull_request', { title: 'Fix' }),
        toolUse('c1', 'bitbucket_commit_files', { branch: 'feat/x' }),
        toolUse('r1', 'jira_get_issue', { key: 'OPS-1' }),
      ]),
    ];
    const out = segment(messages, new Map());
    expect(out.filter((part) => part.kind === 'milestone')).toHaveLength(0);
    const work = out.filter((part) => part.kind === 'work');
    expect(work).toHaveLength(1);
    expect(work[0]?.kind === 'work' && work[0].steps).toHaveLength(3);
  });

  it('folds the host’s reads and quieter acts with the rest of the work, in a code chat too', () => {
    const messages = [
      assistantMessage('m1', [
        toolUse('r1', 'bitbucket_read_file', { path: 'a.ts' }),
        toolUse('r2', 'github_list_branches', {}),
        toolUse('r3', 'bitbucket_list_pipelines', {}),
        toolUse('r4', 'github_add_pr_comment', { body: 'ok' }),
        toolUse('r5', 'jira_get_issue', { key: 'OPS-1' }),
      ]),
    ];
    const out = segment(messages, new Map(), { codeSpace: true });
    expect(out.filter((part) => part.kind === 'milestone')).toHaveLength(0);
    const work = out.filter((part) => part.kind === 'work');
    expect(work).toHaveLength(1);
    expect(work[0]?.kind === 'work' && work[0].steps).toHaveLength(5);
  });

  it('gives two genuinely different calls two cards', () => {
    const messages = [
      assistantMessage('m1', [
        toolUse('d1', 'code_delegate', { task: 'first' }),
        toolUse('d2', 'code_delegate', { task: 'second' }),
      ]),
    ];
    const out = segment(messages, new Map());
    expect(out.filter((part) => part.kind === 'subagent')).toHaveLength(2);
  });

  describe('forms the model asked (chat_ask_form)', () => {
    const input = {
      intro: 'Two things first.',
      questions: [
        { question: 'Which file?' },
        { question: 'How urgent?', type: 'choice', options: ['low', 'high'] },
      ],
    };
    const done = new Map([['f1', toolResult('f1', 'Asked the person 2 questions.')]]);

    it('lifts a finished call out of the fold as a card with its intro and questions', () => {
      const out = segment([assistantMessage('m1', [toolUse('f1', 'chat_ask_form', input)])], done);
      const cards = out.filter((part) => part.kind === 'form');
      expect(cards).toHaveLength(1);
      expect(cards[0]).toMatchObject({ request: { intro: 'Two things first.' } });
      expect(out.filter((part) => part.kind === 'work')).toHaveLength(0);
    });

    it('stays in the fold while pending, when refused, and when its questions do not parse', () => {
      const call = [assistantMessage('m1', [toolUse('f1', 'chat_ask_form', input)])];
      expect(segment(call, new Map()).some((part) => part.kind === 'form')).toBe(false);
      const refused = new Map([['f1', { ...toolResult('f1', 'no'), isError: true }]]);
      expect(segment(call, refused).some((part) => part.kind === 'form')).toBe(false);
      const broken = [assistantMessage('m1', [toolUse('f1', 'chat_ask_form', { questions: [] })])];
      expect(segment(broken, done).some((part) => part.kind === 'form')).toBe(false);
    });
  });

  describe('connectors the model offered (chat_offer_connectors)', () => {
    const done = new Map([['c1', toolResult('c1', 'Offered in a card in the chat: Jira.')]]);
    const call = (input: Record<string, unknown>) => [
      assistantMessage('m1', [toolUse('c1', 'chat_offer_connectors', input)]),
    ];

    it('lifts a finished call out of the fold as a card naming what was offered', () => {
      const out = segment(call({ connectors: ['jira'] }), done);
      expect(out.filter((part) => part.kind === 'connectors')).toMatchObject([
        { request: { connectors: ['jira'] } },
      ]);
      expect(out.filter((part) => part.kind === 'work')).toHaveLength(0);
    });

    it('stays in the fold while pending, when refused, and when it names nothing', () => {
      const offered = call({ connectors: ['jira'] });
      expect(segment(offered, new Map()).some((part) => part.kind === 'connectors')).toBe(false);
      const refused = new Map([['c1', { ...toolResult('c1', 'no'), isError: true }]]);
      expect(segment(offered, refused).some((part) => part.kind === 'connectors')).toBe(false);
      expect(segment(call({}), done).some((part) => part.kind === 'connectors')).toBe(false);
    });
  });

  describe('mockups', () => {
    const input = { title: 'Login', format: 'html', source: '<p>hi</p>' };

    it('lifts a finished chat_show_chart call out as a live card', () => {
      const chart = {
        kind: 'line',
        title: 'Orders',
        columns: ['Month', 'Orders'],
        rows: [
          ['Jan', 3],
          ['Feb', 5],
        ],
      };
      const messages = [assistantMessage('m1', [toolUse('k1', 'chat_show_chart', chart)])];
      const out = segment(messages, new Map([['k1', toolResult('k1', 'Showed it.')]]));
      const cards = out.filter((part) => part.kind === 'mockup');
      expect(cards).toHaveLength(1);
      expect(cards[0]).toMatchObject({ request: { title: 'Orders', interactive: true } });
    });

    it('draws a Power BI visual from the rows in the tool’s result', () => {
      const chart = {
        kind: 'bar',
        title: 'Sales by region',
        columns: ['Region', 'Total'],
        rows: [['North', 1200]],
      };
      const call = { workspace: 'Sales', model: 'Sales model', query: 'EVALUATE …' };
      const messages = [assistantMessage('m1', [toolUse('k1', 'powerbi_show_visual', call)])];
      const shown = { ...toolResult('k1', 'Showed it.'), structuredContent: { chart } };
      const cards = segment(messages, new Map([['k1', shown]])).filter(
        (part) => part.kind === 'mockup'
      );
      expect(cards).toHaveLength(1);
      expect(cards[0]).toMatchObject({ request: { title: 'Sales by region', interactive: true } });
      // A result with no chart in it stays an ordinary step in the fold.
      const plain = segment(messages, new Map([['k1', toolResult('k1', 'Showed it.')]]));
      expect(plain.some((part) => part.kind === 'mockup')).toBe(false);
    });

    it('lifts a finished chat_show_mockup call out of the fold as a card', () => {
      const messages = [assistantMessage('m1', [toolUse('k1', 'chat_show_mockup', input)])];
      const out = segment(messages, new Map([['k1', toolResult('k1', 'Showed it.')]]));
      const cards = out.filter((part) => part.kind === 'mockup');
      expect(cards).toHaveLength(1);
      expect(cards[0]).toMatchObject({ request: { title: 'Login', format: 'html', width: 1024 } });
      expect(out.filter((part) => part.kind === 'work')).toHaveLength(0);
    });

    it('leaves a call still pending in the fold', () => {
      const messages = [assistantMessage('m1', [toolUse('k1', 'chat_show_mockup', input)])];
      const out = segment(messages, new Map());
      expect(out.filter((part) => part.kind === 'mockup')).toHaveLength(0);
      expect(out.filter((part) => part.kind === 'work')).toHaveLength(1);
    });

    it('folds a call the tool refused, so no card claims a broken mockup', () => {
      const messages = [assistantMessage('m1', [toolUse('k1', 'chat_show_mockup', input)])];
      const results = new Map([['k1', { ...toolResult('k1', 'did not compile'), isError: true }]]);
      const out = segment(messages, results);
      expect(out.filter((part) => part.kind === 'mockup')).toHaveLength(0);
    });

    it('updates the one card when the same call is seen twice', () => {
      const messages = [
        assistantMessage('m1', [toolUse('k1', 'chat_show_mockup', input)]),
        assistantMessage('m2', [toolUse('k1', 'chat_show_mockup', input)]),
      ];
      const out = segment(messages, new Map([['k1', toolResult('k1', 'ok')]]));
      expect(out.filter((part) => part.kind === 'mockup')).toHaveLength(1);
    });
  });

  describe("the person's own rows", () => {
    function userRow(kind: ChatMessageView['kind'], text: string): ChatMessageView {
      return { ...assistantMessage('u1', [{ type: 'text', text }]), role: 'user', kind };
    }

    it("draws a code-pane note as the person's line", () => {
      const out = segment([userRow('note', 'You edited a.ts')], new Map());
      expect(out).toEqual([{ kind: 'person', text: 'You edited a.ts' }]);
    });

    it("draws nothing for a preview card's decision: the card's receipt already shows it", () => {
      const out = segment(
        [userRow('decision', 'The user confirmed "Create Jira issue" on the preview card.')],
        new Map()
      );
      expect(out).toEqual([]);
    });
  });
});
