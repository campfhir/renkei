/**
 * The platform's own context in a chat's request: which parts of the
 * system prompt are the platform's and which are the person's (their
 * space's instructions, memory, files, the conversation's summary), whose
 * a piece of user-role text is, and a ceiling on how much the platform
 * says unasked. The ceiling is there to be argued with: raise it in the
 * change that needs the room, and say what the tokens buy.
 */

import { splitSections } from '@renkei/agent-llm';
import { lastContextBreakdown } from './chat-view';
import {
  buildSystemPrompt,
  buildSystemSections,
  toolsNamedInPrompts,
  userTextOrigin,
} from './request-builder';
import type { StoredMessage } from './messages';

jest.mock('@renkei/db', () => ({ getDataStore: jest.fn() }));

type Input = Parameters<typeof buildSystemSections>[0];

const base: Input = {
  personName: 'Dana',
  orgName: 'Acme',
  space: null,
  userMemoryText: null,
  chatSummary: null,
  chatFiles: [],
  hasTools: true,
  hasDiscoverableTools: true,
  hasKnowledge: true,
  hasSandbox: true,
  filesAllowed: true,
  now: new Date('2026-09-04T10:00:00Z'),
};

const codeSpace: Input = {
  ...base,
  space: {
    name: 'Billing',
    instructions: null,
    memoryText: null,
    files: [],
    code: {
      repoFullName: 'acme/billing',
      branch: 'main',
      ready: true,
      notReady: null,
      envNames: ['NPM_TOKEN'],
      servicesEnabled: true,
      watchPullRequests: true,
    },
  },
};

function chars(input: Input, origin: string): number {
  return buildSystemSections(input)
    .filter((section) => section.origin === origin)
    .reduce((sum, section) => sum + section.text.length, 0);
}

function row(patch: Partial<StoredMessage>): StoredMessage {
  return {
    id: 'm',
    chatId: 'c',
    turnId: null,
    seq: 1,
    role: 'user',
    kind: 'prompt',
    status: 'complete',
    blocks: [],
    llmModelId: null,
    provider: null,
    model: null,
    stopReason: null,
    usage: null,
    timing: null,
    error: null,
    summaryId: null,
    createdAt: new Date('2026-09-04T10:00:00Z'),
    updatedAt: new Date('2026-09-04T10:00:00Z'),
    ...patch,
  };
}

describe('the system prompt in its parts', () => {
  it('sends what holds first and what changes after it, and loses nothing', () => {
    for (const input of [base, codeSpace]) {
      const sections = buildSystemSections(input);
      const { system, systemTail } = splitSections(sections);
      expect(buildSystemPrompt(input)).toBe(`${system}\n\n${systemTail}`);
      for (const section of sections) {
        expect(section.changes ? systemTail : system).toContain(section.text);
      }
    }
  });

  it('keeps the hour, memory, file lists and the checkout’s state out of the cached part', () => {
    const at = (hour: number): Input => ({
      ...codeSpace,
      now: new Date(Date.UTC(2026, 8, 4, hour)),
      userMemoryText: null,
      chatSummary: `Summary written at ${hour}.`,
      chatFiles: [
        {
          id: `f${hour}`,
          filename: `notes-${hour}.md`,
          contentType: 'text/markdown',
          sizeBytes: 1,
        },
      ],
      space: codeSpace.space && {
        ...codeSpace.space,
        memoryText: `- noted at ${hour}`,
        files: [
          {
            id: `s${hour}`,
            filename: `spec-${hour}.pdf`,
            contentType: 'application/pdf',
            sizeBytes: 1,
          },
        ],
        code: codeSpace.space.code && {
          ...codeSpace.space.code,
          clonedNow: hour === 10,
          envNames: hour === 10 ? ['NPM_TOKEN'] : ['NPM_TOKEN', 'API_URL'],
        },
      },
    });
    const first = splitSections(buildSystemSections(at(10)));
    const later = splitSections(buildSystemSections(at(15)));
    expect(later.system).toBe(first.system);
    expect(later.systemTail).not.toBe(first.systemTail);
    // The cached part is the bulk of it.
    expect(first.system.length).toBeGreaterThan((first.systemTail ?? '').length * 4);
  });

  it("counts a space's instructions, memory, pinned files and the summary apart from the platform's own words", () => {
    const sections = buildSystemSections({
      ...base,
      space: {
        name: 'Launch',
        instructions: 'Be brief.',
        memoryText: '- Ship date is Friday',
        files: [],
        alwaysFiles: [{ id: 'f1', filename: 'plan.md', text: 'The plan, in full.' }],
      },
      chatSummary: 'Earlier: the launch moved a week.',
    });
    const textOf = (origin: string) =>
      sections
        .filter((section) => section.origin === origin)
        .map((section) => section.text)
        .join('\n');
    expect(textOf('instructions')).toContain('Be brief.');
    expect(textOf('memory')).toContain('Ship date is Friday');
    expect(textOf('files')).toContain('The plan, in full.');
    expect(textOf('summary')).toContain('the launch moved a week');
    for (const mine of ['Be brief.', 'Ship date is Friday', 'The plan, in full.']) {
      expect(textOf('platform')).not.toContain(mine);
    }
  });

  it('keeps what the platform says unasked under a ceiling', () => {
    // Characters, about four to a token. An ordinary chat with every
    // capability on, and a code space with services and pull-request
    // watching on: the two largest standing prompts.
    expect(chars(base, 'platform')).toBeLessThan(9_000);
    expect(chars(codeSpace, 'platform')).toBeLessThan(20_000);
  });
});

describe('the tools a prompt tells the model to call', () => {
  it('are found by name, so they are never left behind find_tools', () => {
    const named = toolsNamedInPrompts();
    for (const tool of [
      'find_tools',
      'resolve_date',
      'chat_write_file',
      'chat_sleep',
      'chat_task_wait',
      'chat_delegate',
      'code_edit_file',
      'code_git_commit',
      'code_delegate',
      'code_preview_start',
      'renkei_link',
      'task_complete',
    ]) {
      expect([tool, named.has(tool)]).toEqual([tool, true]);
    }
    // A family named with a star names no tool in particular.
    expect(named.has('code_git')).toBe(false);
    expect(named.has('chat_task')).toBe(false);
  });

  it('says so when some of the chat’s own tools wait behind find_tools', () => {
    expect(buildSystemPrompt({ ...base, hasDeferredBuiltIns: true })).toContain(
      "Not every tool of Renkei's own is listed here either"
    );
    expect(buildSystemPrompt(base)).not.toContain("Not every tool of Renkei's own");
  });
});

describe('whose a piece of user-role text is', () => {
  const rows = [
    row({ kind: 'prompt', blocks: [{ type: 'text', text: 'Fix the login bug.' }] }),
    row({ kind: 'nudge', blocks: [{ type: 'text', text: 'Auto mode: carry on.' }] }),
    row({ kind: 'note', blocks: [{ type: 'text', text: 'Update on pull request #4.' }] }),
  ];
  const origin = userTextOrigin(rows, ['A nudge this turn may add.']);

  it('what the person typed is theirs', () => {
    expect(origin('Fix the login bug.')).toBe('userMessages');
  });

  it("a row the platform wrote into the thread, and a nudge the turn may add, are the platform's", () => {
    expect(origin('Auto mode: carry on.')).toBe('platform');
    expect(origin('Update on pull request #4.')).toBe('platform');
    expect(origin('A nudge this turn may add.')).toBe('platform');
  });

  it("a file's text put beside a message is the file's", () => {
    expect(origin('<attachment filename="plan.pdf">…</attachment>')).toBe('files');
  });
});

describe('what the last request carried', () => {
  const breakdown = {
    input: {
      platform: 10,
      toolDefinitions: 20,
      instructions: 0,
      memory: 0,
      files: 0,
      summary: 0,
      userMessages: 5,
      toolResults: 0,
      replies: 0,
    },
    output: { response: 3, thinking: 0, toolCalls: 0 },
  };

  it('is the newest finished reply that was broken down, with its cached share', () => {
    const view = lastContextBreakdown([
      row({
        role: 'assistant',
        kind: 'assistant',
        usage: {
          inputTokens: 35,
          outputTokens: 3,
          cacheReadInputTokens: 30,
          cacheWriteInputTokens: 4,
          breakdown,
        },
      }),
      row({ role: 'assistant', kind: 'assistant', status: 'failed', usage: null }),
    ]);
    expect(view).toEqual({
      input: breakdown.input,
      outputTokens: 3,
      cacheReadInputTokens: 30,
      cacheWriteInputTokens: 4,
    });
  });

  it('is nothing once the conversation was compacted after that reply', () => {
    const reply = row({
      role: 'assistant',
      kind: 'assistant',
      usage: { inputTokens: 35, outputTokens: 3, breakdown },
    });
    expect(lastContextBreakdown([reply], new Date('2026-09-04T11:00:00Z'))).toBeNull();
    expect(lastContextBreakdown([reply], new Date('2026-09-04T09:00:00Z'))).not.toBeNull();
  });

  it('is nothing for a chat whose replies were never broken down', () => {
    expect(
      lastContextBreakdown([
        row({ role: 'assistant', kind: 'assistant', usage: { inputTokens: 35, outputTokens: 3 } }),
      ])
    ).toBeNull();
  });
});
