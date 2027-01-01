/**
 * A chat's Export: the title, each prompt and reply in order; tool calls
 * only when asked for; never the thinking or the rows the thread draws no
 * bubble for.
 */

import { chatMarkdown, exportFilename } from './export-markdown';
import type { ChatBlock, ChatMessageView } from './views';

let seq = 0;
const row = (
  kind: ChatMessageView['kind'],
  blocks: ChatBlock[],
  more: Partial<ChatMessageView> = {}
): ChatMessageView => ({
  id: `m${++seq}`,
  turnId: 't1',
  seq,
  role: kind === 'assistant' ? 'assistant' : 'user',
  kind,
  status: 'complete',
  blocks,
  llmModelId: null,
  provider: null,
  model: null,
  stopReason: null,
  usage: null,
  error: null,
  createdAt: '2026-12-31T00:00:00.000Z',
  attachments: [],
  ...more,
});
const text = (value: string): ChatBlock => ({ type: 'text', text: value });

const thread: ChatMessageView[] = [
  row('prompt', [text('Find the login bug.')]),
  row('assistant', [
    { type: 'thinking', thinking: 'secret scratch work' },
    text('Looking it up.'),
    { type: 'tool_use', id: 'a', name: 'jira_search', input: { jql: 'project = OPS' } },
  ]),
  row('tool_results', [{ type: 'tool_result', toolUseId: 'a', content: 'OPS-1 Fix login' }]),
  row('assistant', [text('Found OPS-1.')]),
  row('nudge', [text('Carry on.')]),
  row('prompt', [text('Thanks.')]),
  row('assistant', [text('Any time.')]),
];

describe('a chat exported as Markdown', () => {
  it('is the title, then each prompt and each reply in order, prose only', () => {
    expect(chatMarkdown('Login bug', thread)).toBe(
      [
        '# Login bug',
        '## Prompt\n\nFind the login bug.',
        '## Reply\n\nLooking it up.\n\nFound OPS-1.',
        '## Prompt\n\nThanks.',
        '## Reply\n\nAny time.',
        '',
      ]
        .join('\n\n')
        .trimEnd() + '\n'
    );
  });

  it('puts each call between the prose with tool calls on, and still no thinking', () => {
    const markdown = chatMarkdown('Login bug', thread, { toolCalls: true });
    expect(markdown).toContain(
      'Looking it up.\n\nTool call: jira_search\n```json\n{\n  "jql": "project = OPS"\n}\n```\nResult:\n```\nOPS-1 Fix login\n```\n\nFound OPS-1.'
    );
    expect(markdown).not.toContain('secret scratch work');
  });

  it('names the files a prompt was sent with, not their text', () => {
    const prompt = row('prompt', [text('Summarise.\n<attachment name="a.txt">body</attachment>')], {
      attachments: [
        {
          id: 'f1',
          filename: 'a.txt',
          contentType: 'text/plain',
          sizeBytes: 4,
          extractStatus: 'ok',
        },
      ],
    });
    expect(chatMarkdown('Files', [prompt])).toBe(
      '# Files\n\n## Prompt\n\nSummarise.\n\nAttached: a.txt\n'
    );
  });

  it('links each file to its download in the app, a prompt’s and a reply’s alike', () => {
    const file = (id: string, filename: string, messageId?: string) => ({
      id,
      filename,
      contentType: 'image/png',
      sizeBytes: 4,
      extractStatus: 'none',
      messageId,
    });
    const asked = row('prompt', [text('Draw the chart.')], {
      attachments: [file('f1', 'data.csv')],
    });
    const drew = row('assistant', [
      { type: 'tool_use', id: 'd', name: 'chat_generate_image', input: { filename: 'chart.png' } },
    ]);
    const kept = row('tool_results', [{ type: 'tool_result', toolUseId: 'd', content: 'Drawn.' }]);
    const said = row('assistant', [text('Here it is.')]);
    const markdown = chatMarkdown('Chart', [asked, drew, kept, said], {
      origin: 'https://renkei.test',
      artifacts: [
        file('f2', 'chart [v2].png', kept.id),
        file('f3', 'elsewhere.png', 'another-row'),
      ],
    });
    expect(markdown).toBe(
      [
        '# Chart',
        '## Prompt\n\nDraw the chart.\n\nAttached: [data.csv](https://renkei.test/api/chat/attachments/f1)',
        '## Reply\n\nHere it is.\n\nFiles: [chart \\[v2\\].png](https://renkei.test/api/chat/attachments/f2)\n',
      ].join('\n\n')
    );
  });

  it('says why a reply failed', () => {
    const failed = row('assistant', [], { status: 'failed', error: 'The model timed out' });
    expect(chatMarkdown('Oops', [row('prompt', [text('Hi')]), failed])).toContain(
      '## Reply\n\n_The reply failed: The model timed out_'
    );
  });

  it('calls a chat with no title Untitled chat, in the heading and the file name', () => {
    expect(chatMarkdown(null, [])).toBe('# Untitled chat\n');
    expect(exportFilename(null)).toBe('Untitled chat.md');
  });

  it('names the file after the chat, without what a file name cannot hold', () => {
    expect(exportFilename('Q4: plan / budget?')).toBe('Q4 plan budget.md');
  });
});
