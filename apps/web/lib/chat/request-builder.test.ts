import { ELIDED_PICTURE_NOTE, buildHistory, buildSystemPrompt } from './request-builder';
import type { StoredMessage } from './messages';

function row(
  partial: Partial<StoredMessage> & Pick<StoredMessage, 'seq' | 'role' | 'blocks'>
): StoredMessage {
  return {
    id: `m${partial.seq}`,
    chatId: 'c',
    turnId: 'old',
    kind: partial.role === 'assistant' ? 'assistant' : 'prompt',
    status: 'complete',
    llmModelId: 'model-1',
    provider: 'anthropic',
    model: 'x',
    stopReason: null,
    usage: null,
    timing: null,
    error: null,
    summaryId: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...partial,
  };
}

const target = { turnId: 'now', llmModelId: 'model-1', providerName: 'anthropic' };

describe('buildHistory', () => {
  it('strips thinking from earlier turns and keeps it within the current one', () => {
    const history = buildHistory(
      [
        row({ seq: 1, role: 'user', blocks: [{ type: 'text', text: 'hi' }] }),
        row({
          seq: 2,
          role: 'assistant',
          blocks: [
            { type: 'thinking', thinking: 'old', signature: 's' },
            { type: 'text', text: 'hello' },
          ],
        }),
        row({ seq: 3, role: 'user', turnId: 'now', blocks: [{ type: 'text', text: 'more' }] }),
        row({
          seq: 4,
          role: 'assistant',
          turnId: 'now',
          blocks: [
            { type: 'thinking', thinking: 'new', signature: 's2' },
            { type: 'tool_use', id: 't1', name: 'x', input: {} },
          ],
        }),
        row({
          seq: 5,
          role: 'user',
          turnId: 'now',
          kind: 'tool_results',
          blocks: [{ type: 'tool_result', toolUseId: 't1', content: 'r' }],
        }),
        row({ seq: 6, role: 'assistant', turnId: 'now', status: 'streaming', blocks: [] }),
      ],
      target,
      'm6'
    );
    expect(history).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'hi' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'hello' }] },
      { role: 'user', content: [{ type: 'text', text: 'more' }] },
      {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'new', signature: 's2' },
          { type: 'tool_use', id: 't1', name: 'x', input: {} },
        ],
      },
      { role: 'user', content: [{ type: 'tool_result', toolUseId: 't1', content: 'r' }] },
    ]);
  });

  it('strips thinking after a model switch and on non-Anthropic providers', () => {
    const rows = [
      row({ seq: 1, role: 'user', turnId: 'now', blocks: [{ type: 'text', text: 'hi' }] }),
      row({
        seq: 2,
        role: 'assistant',
        turnId: 'now',
        llmModelId: 'model-2',
        blocks: [
          { type: 'thinking', thinking: 'x', signature: 's' },
          { type: 'text', text: 'a' },
        ],
      }),
    ];
    expect(buildHistory(rows, target, null)[1].content).toEqual([{ type: 'text', text: 'a' }]);
    expect(
      buildHistory(
        rows.map((r) => ({ ...r, llmModelId: 'model-1' })),
        { ...target, providerName: 'openai' },
        null
      )[1].content
    ).toEqual([{ type: 'text', text: 'a' }]);
  });

  it('drops a dangling tool_use, an orphan tool_result, empty blocks and failed rows', () => {
    const history = buildHistory(
      [
        row({ seq: 1, role: 'user', blocks: [{ type: 'text', text: 'hi' }] }),
        row({
          seq: 2,
          role: 'assistant',
          status: 'interrupted',
          blocks: [
            { type: 'text', text: 'calling' },
            { type: 'tool_use', id: 'lost', name: 'x', input: {} },
          ],
        }),
        row({ seq: 3, role: 'user', blocks: [{ type: 'text', text: '  ' }] }),
        row({
          seq: 4,
          role: 'assistant',
          status: 'failed',
          blocks: [{ type: 'text', text: 'nope' }],
        }),
        row({
          seq: 5,
          role: 'user',
          kind: 'tool_results',
          blocks: [{ type: 'tool_result', toolUseId: 'nobody', content: 'r' }],
        }),
        row({ seq: 6, role: 'user', blocks: [{ type: 'text', text: 'again' }] }),
      ],
      target,
      null
    );
    expect(history).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'hi' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'calling' }] },
      { role: 'user', content: [{ type: 'text', text: 'again' }] },
    ]);
  });

  it('never opens with an assistant message', () => {
    const history = buildHistory(
      [row({ seq: 1, role: 'assistant', blocks: [{ type: 'text', text: 'orphan' }] })],
      target,
      null
    );
    expect(history).toEqual([]);
  });

  it('settles the head after a compaction boundary: no leading assistant, no orphaned tool result', () => {
    // The fold cut between an assistant's tool calls (now in the summary)
    // and their results: the first unfolded rows are the results, a text
    // reply, and only then the person's next prompt. Sent as they are,
    // the request opens with a tool result answering no call — the 400
    // the OpenAI dialect gives as "role 'tool' must be a response to a
    // preceding message with 'tool_calls'".
    const history = buildHistory(
      [
        row({
          seq: 1,
          role: 'assistant',
          summaryId: 'sum',
          blocks: [{ type: 'tool_use', id: 't1', name: 'code_read_file', input: {} }],
        }),
        row({
          seq: 2,
          role: 'user',
          kind: 'tool_results',
          blocks: [{ type: 'tool_result', toolUseId: 't1', content: 'file text' }],
        }),
        row({ seq: 3, role: 'assistant', blocks: [{ type: 'text', text: 'I read it.' }] }),
        row({ seq: 4, role: 'user', blocks: [{ type: 'text', text: 'now change it' }] }),
        row({
          seq: 5,
          role: 'assistant',
          blocks: [{ type: 'tool_use', id: 't2', name: 'code_edit_file', input: {} }],
        }),
        row({
          seq: 6,
          role: 'user',
          kind: 'tool_results',
          blocks: [{ type: 'tool_result', toolUseId: 't2', content: 'edited' }],
        }),
      ],
      target,
      null
    );
    expect(history.map((message) => message.role)).toEqual(['user', 'assistant', 'user']);
    expect(history[0].content).toEqual([{ type: 'text', text: 'now change it' }]);
    expect(history[2].content).toEqual([
      { type: 'tool_result', toolUseId: 't2', content: 'edited' },
    ]);
  });

  it('keeps the person’s text when only the tool results beside it are orphaned', () => {
    const history = buildHistory(
      [
        row({
          seq: 1,
          role: 'assistant',
          summaryId: 'sum',
          blocks: [{ type: 'tool_use', id: 't1', name: 'x', input: {} }],
        }),
        row({
          seq: 2,
          role: 'user',
          kind: 'tool_results',
          blocks: [{ type: 'tool_result', toolUseId: 't1', content: 'r' }],
        }),
        row({ seq: 3, role: 'user', blocks: [{ type: 'text', text: 'hello again' }] }),
        row({ seq: 4, role: 'assistant', blocks: [{ type: 'text', text: 'hi' }] }),
      ],
      target,
      null
    );
    expect(history).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'hello again' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'hi' }] },
    ]);
  });

  it('excludes messages folded into a compaction summary', () => {
    const history = buildHistory(
      [
        row({ seq: 1, role: 'user', summaryId: 's1', blocks: [{ type: 'text', text: 'old' }] }),
        row({
          seq: 2,
          role: 'assistant',
          summaryId: 's1',
          blocks: [{ type: 'text', text: 'old reply' }],
        }),
        row({ seq: 3, role: 'user', blocks: [{ type: 'text', text: 'recent' }] }),
      ],
      target,
      null
    );
    expect(history).toEqual([{ role: 'user', content: [{ type: 'text', text: 'recent' }] }]);
  });

  it('merges consecutive same-role rows into one wire message (a paste split across several prompt rows)', () => {
    const history = buildHistory(
      [
        row({ seq: 1, role: 'user', blocks: [{ type: 'text', text: 'part one' }] }),
        row({ seq: 2, role: 'user', blocks: [{ type: 'text', text: 'part two' }] }),
        row({ seq: 3, role: 'assistant', blocks: [{ type: 'text', text: 'ok' }] }),
      ],
      target,
      null
    );
    expect(history).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'part one' },
          { type: 'text', text: 'part two' },
        ],
      },
      { role: 'assistant', content: [{ type: 'text', text: 'ok' }] },
    ]);
  });
});

describe('buildSystemPrompt', () => {
  it('mentions the space, its memory and files, and the person', () => {
    const prompt = buildSystemPrompt({
      personName: 'Dana',
      orgName: null,
      space: {
        name: 'Launch',
        instructions: 'Be brief.',
        memoryText: '- [2026-09-01 10:00] Ship date is Friday',
        files: [
          { id: 'f1', filename: 'plan.pdf', contentType: 'application/pdf', sizeBytes: 2048 },
        ],
      },
      userMemoryText: null,
      chatSummary: null,
      chatFiles: [],
      hasTools: true,
      hasDiscoverableTools: false,
      hasKnowledge: false,
      hasSandbox: true,
      filesAllowed: true,
      now: new Date('2026-09-04T10:00:00Z'),
    });
    expect(prompt).toContain('Dana');
    expect(prompt).toContain('space "Launch"');
    expect(prompt).toContain('Be brief.');
    expect(prompt).toContain('Ship date is Friday');
    expect(prompt).toContain('plan.pdf');
    expect(prompt).toContain('sandbox_*');
    expect(prompt).toContain('2026-09-04T10:00Z');
  });

  it('tells a code chat to read the checkout with code_* tools, never the git host APIs', () => {
    const prompt = buildSystemPrompt({
      personName: null,
      orgName: null,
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
          envNames: [],
        },
      },
      userMemoryText: null,
      chatSummary: null,
      chatFiles: [],
      hasTools: true,
      hasDiscoverableTools: true,
      hasKnowledge: false,
      hasSandbox: true,
      filesAllowed: false,
      now: new Date('2026-09-04T10:00:00Z'),
    });
    expect(prompt).toContain('the repository is already checked out here');
    expect(prompt).toContain('never through the Bitbucket or GitHub file');
  });

  it('stamps the hour, not the second, so the cache prefix survives from turn to turn', () => {
    const base = {
      personName: null,
      orgName: null,
      space: null,
      userMemoryText: null,
      chatSummary: null,
      chatFiles: [],
      hasTools: false,
      hasDiscoverableTools: false,
      hasKnowledge: false,
      hasSandbox: false,
      filesAllowed: false,
    };
    const first = buildSystemPrompt({ ...base, now: new Date('2026-09-04T10:00:07Z') });
    const later = buildSystemPrompt({ ...base, now: new Date('2026-09-04T10:59:59Z') });
    expect(later).toBe(first);
    expect(first).toContain('2026-09-04T10:00Z');
    expect(first).toContain('a Friday in UTC');
    expect(first).not.toContain('10:00:07');
  });

  it("reads now in the person's browser zone and points at resolve_date with it", () => {
    const base = {
      personName: null,
      orgName: null,
      space: null,
      userMemoryText: null,
      chatSummary: null,
      chatFiles: [],
      hasTools: true,
      hasDiscoverableTools: false,
      hasKnowledge: false,
      hasSandbox: false,
      filesAllowed: false,
    };
    // 00:41Z on Monday the 19th is still Sunday afternoon in Los Angeles.
    const now = new Date('2026-10-19T00:41:00Z');
    const local = buildSystemPrompt({ ...base, timeZone: 'America/Los_Angeles', now });
    expect(local).toContain(
      'for them it is Sunday 2026-10-18 17:00 (UTC-07:00), also rounded down to the hour'
    );
    expect(local).toContain('call resolve_date with timezone "America/Los_Angeles"');
    // Still the same text all hour: the prompt cache keeps its prefix.
    expect(
      buildSystemPrompt({
        ...base,
        timeZone: 'America/Los_Angeles',
        now: new Date('2026-10-19T00:59:00Z'),
      })
    ).toBe(local);

    // They chose Los Angeles and are in Tokyo: both clocks are told, neither passes for the other.
    const away = buildSystemPrompt({
      ...base,
      timeZone: 'America/Los_Angeles',
      seenTimeZone: 'Asia/Tokyo',
      now,
    });
    expect(away).toContain('for them it is Sunday 2026-10-18 17:00 (UTC-07:00)');
    expect(away).toContain(
      'are in Asia/Tokyo at the moment, where it is Monday 2026-10-19 09:00 (UTC+09:00)'
    );
    expect(
      buildSystemPrompt({
        ...base,
        timeZone: 'America/Los_Angeles',
        seenTimeZone: 'America/Los_Angeles',
        now,
      })
    ).toBe(local);

    // The working day is said beside the zone it is in, and not without one.
    const workday = { from: 480, to: 1200 };
    expect(buildSystemPrompt({ ...base, timeZone: 'America/Los_Angeles', workday, now })).toContain(
      'Their working day runs 08:00 to 20:00 in that zone'
    );
    expect(local).not.toContain('working day');
    expect(buildSystemPrompt({ ...base, timeZone: null, workday, now })).not.toContain(
      'working day'
    );

    const unknown = buildSystemPrompt({ ...base, timeZone: null, now });
    expect(unknown).toContain("The person's timezone is not known");
    expect(unknown).toContain('call resolve_date with timezone "UTC"');
    // No tools, no instruction to call one.
    expect(buildSystemPrompt({ ...base, hasTools: false, now })).not.toContain('resolve_date');
  });

  it('asks a voice turn to say what it is doing before each call, and only a voice turn', () => {
    const base = {
      personName: null,
      orgName: null,
      space: null,
      userMemoryText: null,
      chatSummary: null,
      chatFiles: [],
      hasTools: true,
      hasDiscoverableTools: false,
      hasKnowledge: false,
      hasSandbox: false,
      filesAllowed: false,
      now: new Date('2026-09-04T10:00:00Z'),
    };
    expect(buildSystemPrompt({ ...base, voice: true })).toContain('read aloud');
    expect(buildSystemPrompt({ ...base, voice: true })).toContain('Before each tool call');
    expect(buildSystemPrompt(base)).not.toContain('read aloud');
  });

  it('tells a chat with chat_delegate to keep the conversation for the conversation', () => {
    const base = {
      personName: null,
      orgName: null,
      space: null,
      userMemoryText: null,
      chatSummary: null,
      chatFiles: [],
      hasTools: true,
      hasDiscoverableTools: false,
      hasKnowledge: false,
      hasSandbox: false,
      filesAllowed: false,
      now: new Date('2026-09-04T10:00:00Z'),
    };
    const withDelegate = buildSystemPrompt({ ...base, hasDelegate: true });
    expect(withDelegate).toContain('goes to a helper bot with chat_delegate');
    expect(withDelegate).toContain('the helper bots then run side by side');
    expect(withDelegate).toContain('creates, changes or sends something, which only you do');
    expect(buildSystemPrompt(base)).not.toContain('chat_delegate');
    // A voice turn with a sub-agent to hand work to is told to keep its own
    // calls to the quick ones — the person is waiting on the line.
    const voice = buildSystemPrompt({ ...base, voice: true, hasDelegate: true });
    expect(voice).toContain('waiting on the line');
    expect(voice).toContain('hand anything that takes more than that');
    expect(buildSystemPrompt({ ...base, voice: true })).not.toContain('waiting on the line');
  });

  it('describes a code space’s repository and how to work in it', () => {
    const base = {
      personName: null,
      orgName: null,
      userMemoryText: null,
      chatSummary: null,
      chatFiles: [],
      hasTools: true,
      hasDiscoverableTools: false,
      hasKnowledge: false,
      hasSandbox: false,
      filesAllowed: false,
      now: new Date('2026-09-04T10:00:00Z'),
    };
    const ready = buildSystemPrompt({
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
        },
      },
    });
    expect(ready).toContain('code space on the repository acme/billing (branch main)');
    // Watching the pull requests it opens is said only while the person's setting has it on.
    expect(ready).not.toContain('Watch the pull requests you open');
    const watching = buildSystemPrompt({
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
          envNames: [],
          watchPullRequests: true,
        },
      },
    });
    expect(watching).toContain('Watch the pull requests you open');
    expect(watching).toContain("this space's memory, says not to watch");
    expect(ready).toContain('NPM_TOKEN');
    expect(ready).toContain('code_edit_file');
    expect(ready).toContain('code_delete_file and code_move_file');
    // Health check-ins: always on offer in a code space, never added unasked.
    expect(ready).toContain('RENKEI_HEALTH_URL');
    expect(ready).toContain('Authorization: Bearer $RENKEI_HEALTH_TOKEN');
    expect(ready).toContain('"starting" | "healthy" | "degraded" | "error" | "stopping"');
    expect(ready).toContain('always available and entirely optional');
    expect(ready).toContain('do not add it unasked');
    expect(ready).toContain('you never see or handle the token');
    expect(ready).toContain('write a script');
    expect(ready).toContain('never ask for a secret');

    const cloning = buildSystemPrompt({
      ...base,
      space: {
        name: 'Billing',
        instructions: null,
        memoryText: null,
        files: [],
        code: {
          repoFullName: 'acme/billing',
          branch: '',
          ready: false,
          notReady: 'the clone is still running',
          envNames: [],
        },
      },
    });
    expect(cloning).toContain('not usable right now (the clone is still running)');
    expect(cloning).not.toContain('code_edit_file');
    expect(cloning).not.toContain('RENKEI_HEALTH_URL');
    expect(cloning).not.toContain('chat_sleep (minutes');

    // A sandbox still starting is waited on: the model is told to sleep and look again.
    const starting = buildSystemPrompt({
      ...base,
      space: {
        name: 'Billing',
        instructions: null,
        memoryText: null,
        files: [],
        code: {
          repoFullName: 'acme/billing',
          branch: '',
          ready: false,
          notReady: 'the sandbox is still starting',
          starting: true,
          envNames: [],
        },
      },
    });
    expect(starting).toContain('Its sandbox is still starting (the sandbox is still starting)');
    expect(starting).toContain('chat_sleep (minutes 3');
    expect(starting).toContain('do not sleep again');

    // A chat outside a code space is told nothing of it.
    const plain = buildSystemPrompt({
      ...base,
      space: { name: 'Launch', instructions: null, memoryText: null, files: [] },
    });
    expect(plain).not.toContain('RENKEI_HEALTH_URL');
    expect(buildSystemPrompt({ ...base, space: null })).not.toContain('health check-in');
  });

  it('says how to hand the person a file, and which formats it can be', () => {
    const prompt = buildSystemPrompt({
      personName: null,
      orgName: null,
      space: null,
      userMemoryText: null,
      chatSummary: null,
      chatFiles: [],
      hasTools: true,
      hasDiscoverableTools: false,
      hasKnowledge: false,
      hasSandbox: false,
      filesAllowed: true,
      now: new Date('2026-09-04T10:00:00Z'),
    });
    expect(prompt).toContain('chat_write_file');
    expect(prompt).toMatch(/Artifacts/);
    expect(prompt).toMatch(/\.xlsx from CSV/);
    expect(prompt).toMatch(/never bytes or base64/);
    expect(prompt).not.toMatch(/Do not produce files/);
    expect(prompt).not.toMatch(/sandbox_run_python/);
  });

  it('sends anything but a simple document down the Python road when scripts are on', () => {
    const prompt = buildSystemPrompt({
      personName: null,
      orgName: null,
      space: null,
      userMemoryText: null,
      chatSummary: null,
      chatFiles: [],
      hasTools: true,
      hasDiscoverableTools: false,
      hasKnowledge: false,
      hasSandbox: true,
      filesAllowed: true,
      pythonAllowed: true,
      now: new Date('2026-09-04T10:00:00Z'),
    });
    expect(prompt).toMatch(/chat_write_file renders only a simple, text-only document/);
    expect(prompt).toMatch(/fonts, colours, alignment/);
    expect(prompt).toMatch(/write the document with sandbox_run_python instead/);
    expect(prompt).toMatch(/chat_attach_to_sandbox by its filename/);
    expect(prompt).toMatch(/chat_attach_from_sandbox/);
    expect(prompt).toMatch(/Prefer that road unless the document is genuinely simple/);
  });
});

describe('buildSystemPrompt with search_knowledge', () => {
  const base = {
    personName: null,
    orgName: null,
    space: null,
    userMemoryText: null,
    chatSummary: null,
    chatFiles: [],
    hasTools: true,
    hasDiscoverableTools: false,
    hasSandbox: false,
    filesAllowed: true,
    now: new Date('2026-09-04T00:00:00Z'),
  };

  it('says when a search is worth it and to search once, only when the tool is offered', () => {
    const withKnowledge = buildSystemPrompt({ ...base, hasKnowledge: true });
    expect(withKnowledge).toMatch(/search_knowledge finds what the organization has indexed/);
    expect(withKnowledge).toMatch(/Do not use it for general knowledge/);
    expect(withKnowledge).toMatch(/Make one well-aimed search/);
    expect(withKnowledge).toMatch(/not a rephrasing of the same one/);

    const without = buildSystemPrompt({ ...base, hasKnowledge: false });
    expect(without).not.toMatch(/search_knowledge/);
  });

  it('names what the chat can do in Renkei itself, and what of it waits behind find_tools, only when those tools are offered', () => {
    const withPlatform = buildSystemPrompt({
      ...base,
      hasKnowledge: false,
      hasPlatformTools: true,
    });
    expect(withPlatform).toMatch(/renkei_link/);
    expect(withPlatform).toMatch(/never write a Renkei address from memory/);
    expect(withPlatform).toMatch(/behind find_tools/);
    expect(buildSystemPrompt({ ...base, hasKnowledge: false })).not.toMatch(/renkei_/);
  });

  it('says what the person could connect only where the link tool is there to hand the way over', () => {
    const connectBrief = 'What this person could connect to Renkei and has not: Outlook.';
    const told = buildSystemPrompt({
      ...base,
      hasKnowledge: false,
      hasPlatformTools: true,
      connectBrief,
    });
    expect(told).toContain(connectBrief);
    expect(buildSystemPrompt({ ...base, hasKnowledge: false, connectBrief })).not.toContain(
      connectBrief
    );
    expect(
      buildSystemPrompt({
        ...base,
        hasKnowledge: false,
        hasPlatformTools: true,
        connectBrief: null,
      })
    ).not.toMatch(/could connect/);
  });

  it('says it runs behind live systems and is not the automatic first move, more insistently once other connectors are reachable', () => {
    const alone = buildSystemPrompt({ ...base, hasKnowledge: true, hasDiscoverableTools: false });
    expect(alone).toMatch(/runs behind the live systems it indexes/);
    expect(alone).not.toMatch(/not the automatic first move/);

    const withDiscovery = buildSystemPrompt({
      ...base,
      hasKnowledge: true,
      hasDiscoverableTools: true,
    });
    expect(withDiscovery).toMatch(/runs behind the live systems it indexes/);
    expect(withDiscovery).toMatch(/use that first/);
    expect(withDiscovery).toMatch(/not the automatic first move just because it's already active/);
  });
});

describe('buildSystemPrompt with the employee directory', () => {
  const base = {
    personName: null,
    orgName: null,
    space: null,
    userMemoryText: null,
    chatSummary: null,
    chatFiles: [],
    hasTools: true,
    hasDiscoverableTools: false,
    hasSandbox: false,
    filesAllowed: true,
    now: new Date('2026-09-04T00:00:00Z'),
  };

  it('says to prefer the directory over search_knowledge or files, to reach it via find_tools if needed, and that it takes several names at once, only when offered', () => {
    const withDirectory = buildSystemPrompt({ ...base, hasKnowledge: false, hasDirectory: true });
    expect(withDirectory).toMatch(/live employee directory: outlook_search_users/);
    expect(withDirectory).toMatch(/rather than reaching for a document, message or file/);
    expect(withDirectory).toMatch(/call find_tools first/);
    expect(withDirectory).toMatch(/several names or emails in one call/);

    const withBoth = buildSystemPrompt({ ...base, hasKnowledge: true, hasDirectory: true });
    expect(withBoth).toMatch(/rather than reaching for search_knowledge or a document/);

    const without = buildSystemPrompt({ ...base, hasKnowledge: false, hasDirectory: false });
    expect(without).not.toMatch(/live employee directory: outlook_search_users/);
  });
});

describe('buildSystemPrompt with find_tools', () => {
  const base = {
    personName: null,
    orgName: null,
    space: null,
    userMemoryText: null,
    chatSummary: null,
    chatFiles: [],
    hasTools: true,
    hasKnowledge: false,
    hasSandbox: false,
    filesAllowed: true,
    now: new Date('2026-09-04T00:00:00Z'),
  };

  it('says to search for an unoffered tool rather than ask the person or give up, only when find_tools is offered', () => {
    const withDiscovery = buildSystemPrompt({ ...base, hasDiscoverableTools: true });
    expect(withDiscovery).toMatch(/find_tools/);
    expect(withDiscovery).toMatch(/Before asking the person/);
    expect(withDiscovery).toMatch(/reaching for search_knowledge or another already-active tool/);

    const without = buildSystemPrompt({ ...base, hasDiscoverableTools: false });
    expect(without).not.toMatch(/find_tools/);
  });
});

describe('buildSystemPrompt without file storage', () => {
  it('tells the model not to produce files, and where storage is set up', () => {
    const prompt = buildSystemPrompt({
      personName: null,
      orgName: null,
      space: null,
      userMemoryText: null,
      chatSummary: null,
      chatFiles: [],
      hasTools: true,
      hasDiscoverableTools: false,
      hasKnowledge: false,
      hasSandbox: true,
      filesAllowed: false,
      now: new Date('2026-09-04T00:00:00Z'),
    });
    expect(prompt).toMatch(/no file storage set up/);
    expect(prompt).toMatch(/Do not produce files/);
    expect(prompt).toMatch(/Organization → Storage/);
  });
});

describe('buildSystemPrompt with a chat summary', () => {
  it('mentions the summary when compaction has run, and stays quiet otherwise', () => {
    const withSummary = buildSystemPrompt({
      personName: null,
      orgName: null,
      space: null,
      userMemoryText: null,
      chatSummary: 'Set up the repo and fixed the failing build.',
      chatFiles: [],
      hasTools: true,
      hasDiscoverableTools: false,
      hasKnowledge: false,
      hasSandbox: false,
      filesAllowed: true,
      now: new Date('2026-09-04T00:00:00Z'),
    });
    expect(withSummary).toContain('Set up the repo and fixed the failing build.');
    expect(withSummary).toContain('condensed to keep it within context');

    const without = buildSystemPrompt({
      personName: null,
      orgName: null,
      space: null,
      userMemoryText: null,
      chatSummary: null,
      chatFiles: [],
      hasTools: true,
      hasDiscoverableTools: false,
      hasKnowledge: false,
      hasSandbox: false,
      filesAllowed: true,
      now: new Date('2026-09-04T00:00:00Z'),
    });
    expect(without).not.toContain('condensed to keep it within context');
  });
});

describe('buildSystemPrompt with user memory', () => {
  it('mentions memory only outside a space', () => {
    const withMemory = buildSystemPrompt({
      personName: null,
      orgName: null,
      space: null,
      userMemoryText: '- [2026-09-01 10:00] Prefers concise answers',
      chatSummary: null,
      chatFiles: [],
      hasTools: true,
      hasDiscoverableTools: false,
      hasKnowledge: false,
      hasSandbox: false,
      filesAllowed: true,
      now: new Date('2026-09-04T00:00:00Z'),
    });
    expect(withMemory).toContain('Prefers concise answers');

    const inSpace = buildSystemPrompt({
      personName: null,
      orgName: null,
      space: { name: 'Launch', instructions: null, memoryText: null, files: [] },
      userMemoryText: '- [2026-09-01 10:00] Prefers concise answers',
      chatSummary: null,
      chatFiles: [],
      hasTools: true,
      hasDiscoverableTools: false,
      hasKnowledge: false,
      hasSandbox: false,
      filesAllowed: true,
      now: new Date('2026-09-04T00:00:00Z'),
    });
    expect(inSpace).not.toContain('Prefers concise answers');
  });

  it('tells the model to save notes unprompted only when it can', () => {
    const base = {
      personName: null,
      orgName: null,
      space: null,
      userMemoryText: null,
      chatSummary: null,
      chatFiles: [],
      hasTools: true,
      hasDiscoverableTools: false,
      hasKnowledge: false,
      hasSandbox: false,
      filesAllowed: true,
      now: new Date('2026-09-04T00:00:00Z'),
    };
    const own = buildSystemPrompt({ ...base, canRemember: true });
    expect(own).toContain('Without being asked, save a note with chat_memory_remember');
    expect(own).not.toContain('space_memory_remember');

    const inSpace = buildSystemPrompt({
      ...base,
      space: { name: 'Launch', instructions: null, memoryText: null, files: [] },
      canRemember: true,
    });
    expect(inSpace).toContain('Without being asked, save a note with space_memory_remember');
    expect(inSpace).not.toContain('chat_memory_remember');

    expect(buildSystemPrompt({ ...base, canRemember: false })).not.toContain('_memory_remember');
    expect(buildSystemPrompt(base)).not.toContain('_memory_remember');
  });
});

describe('buildSystemPrompt in auto mode', () => {
  const base = {
    personName: null,
    orgName: null,
    userMemoryText: null,
    chatSummary: null,
    chatFiles: [],
    hasTools: true,
    hasDiscoverableTools: false,
    hasKnowledge: false,
    hasSandbox: false,
    filesAllowed: false,
    now: new Date('2026-09-04T10:00:00Z'),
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
        envNames: [],
      },
    },
  };

  it('tells the model to work unattended and to end with task_complete, only when on', () => {
    const on = buildSystemPrompt({ ...base, autoMode: true });
    expect(on).toContain('Auto mode is on');
    expect(on).toContain('task_complete');
    expect(on.indexOf('code space on the repository')).toBeLessThan(on.indexOf('Auto mode is on'));
    const off = buildSystemPrompt(base);
    expect(off).not.toContain('Auto mode');
    expect(off).not.toContain('task_complete');
  });
});

describe('buildHistory with elideEarlierToolResults', () => {
  const long = 'x'.repeat(2_000);
  const rows = [
    row({ seq: 1, role: 'user', blocks: [{ type: 'text', text: 'hi' }] }),
    row({
      seq: 2,
      role: 'assistant',
      blocks: [
        { type: 'tool_use', id: 'r1', name: 'code_read_file', input: {} },
        { type: 'tool_use', id: 'd1', name: 'code_delegate', input: {} },
      ],
    }),
    row({
      seq: 3,
      role: 'user',
      kind: 'tool_results',
      blocks: [
        { type: 'tool_result', toolUseId: 'r1', content: long },
        { type: 'tool_result', toolUseId: 'd1', content: long },
      ],
    }),
    row({ seq: 4, role: 'assistant', blocks: [{ type: 'text', text: 'ok' }] }),
    row({ seq: 5, role: 'user', turnId: 'now', blocks: [{ type: 'text', text: 'more' }] }),
    row({
      seq: 6,
      role: 'assistant',
      turnId: 'now',
      blocks: [{ type: 'tool_use', id: 'r2', name: 'code_read_file', input: {} }],
    }),
    row({
      seq: 7,
      role: 'user',
      turnId: 'now',
      kind: 'tool_results',
      blocks: [{ type: 'tool_result', toolUseId: 'r2', content: long }],
    }),
    row({ seq: 8, role: 'assistant', turnId: 'now', status: 'streaming', blocks: [] }),
  ];

  it('trims earlier turns’ results to their head, keeps a helper bot’s report and this turn’s results whole', () => {
    const history = buildHistory(rows, target, 'm8', { elideEarlierToolResults: true });
    const blocks = history.flatMap((message) => message.content);
    const read = blocks.find((block) => block.type === 'tool_result' && block.toolUseId === 'r1');
    const delegated = blocks.find(
      (block) => block.type === 'tool_result' && block.toolUseId === 'd1'
    );
    expect(read && read.type === 'tool_result' ? read.content.length : 0).toBeLessThan(800);
    expect(read && read.type === 'tool_result' ? read.content : '').toContain(
      'trimmed from context'
    );
    expect(delegated && delegated.type === 'tool_result' ? delegated.content : '').toBe(long);
    const now = blocks.find((block) => block.type === 'tool_result' && block.toolUseId === 'r2');
    expect(now && now.type === 'tool_result' ? now.content : '').toBe(long);
  });

  it('changes nothing without the option', () => {
    const history = buildHistory(rows, target, 'm8');
    const read = history
      .flatMap((message) => message.content)
      .find((block) => block.type === 'tool_result' && block.toolUseId === 'r1');
    expect(read && read.type === 'tool_result' ? read.content : '').toBe(long);
  });
});

describe('buildHistory and what the platform wrote into earlier turns', () => {
  const nudge = (seq: number, turnId: string) =>
    row({
      seq,
      role: 'user',
      kind: 'nudge',
      turnId,
      blocks: [{ type: 'text', text: 'Carry on.' }],
    });
  const said = (seq: number, turnId: string, text: string) =>
    row({ seq, role: 'assistant', turnId, blocks: [{ type: 'text', text }] });

  it('does not send an earlier turn’s auto-mode nudges again, and keeps this turn’s where they were written', () => {
    const rows = [
      row({ seq: 1, role: 'user', turnId: 'before', blocks: [{ type: 'text', text: 'do it' }] }),
      said(2, 'before', 'Started.'),
      nudge(3, 'before'),
      said(4, 'before', 'Half way.'),
      nudge(5, 'before'),
      said(6, 'before', 'Done.'),
      row({ seq: 7, role: 'user', turnId: 'now', blocks: [{ type: 'text', text: 'and this' }] }),
      said(8, 'now', 'On it.'),
      nudge(9, 'now'),
    ];
    const texts = (message: { content: { type: string; text?: string }[] }) =>
      message.content.map((block) => block.text);
    const history = buildHistory(rows, target, null);
    expect(history.map((message) => [message.role, texts(message)])).toEqual([
      ['user', ['do it']],
      // The replies the nudges stood between read as one reply.
      ['assistant', ['Started.', 'Half way.', 'Done.']],
      ['user', ['and this']],
      ['assistant', ['On it.']],
      ['user', ['Carry on.']],
    ]);
  });

  it('leaves a line where a tool’s picture from an earlier turn was, and keeps this turn’s', () => {
    const picture = { type: 'image' as const, mediaType: 'image/png', dataBase64: 'AAAA' };
    const shot = (seq: number, turnId: string | undefined, id: string) => [
      row({
        seq,
        role: 'assistant',
        ...(turnId ? { turnId } : {}),
        blocks: [{ type: 'tool_use', id, name: 'code_screenshot', input: {} }],
      }),
      row({
        seq: seq + 1,
        role: 'user',
        kind: 'tool_results',
        ...(turnId ? { turnId } : {}),
        blocks: [{ type: 'tool_result', toolUseId: id, content: 'shot taken' }, picture],
      }),
    ];
    const rows = [
      // A picture the person attached is theirs, and stays.
      row({ seq: 1, role: 'user', blocks: [{ type: 'text', text: 'look' }, picture] }),
      ...shot(2, undefined, 's1'),
      row({ seq: 4, role: 'assistant', blocks: [{ type: 'text', text: 'ok' }] }),
      row({ seq: 5, role: 'user', turnId: 'now', blocks: [{ type: 'text', text: 'again' }] }),
      ...shot(6, 'now', 's2'),
    ];
    const history = buildHistory(rows, target, null, { elideEarlierToolResults: true });
    expect(history[0].content.map((block) => block.type)).toEqual(['text', 'image']);
    expect(history[2].content).toEqual([
      { type: 'tool_result', toolUseId: 's1', content: 'shot taken' },
      { type: 'text', text: ELIDED_PICTURE_NOTE },
    ]);
    expect(history[6].content.map((block) => block.type)).toEqual(['tool_result', 'image']);
    // Without the option, as in a chat outside a code space, nothing is trimmed.
    expect(buildHistory(rows, target, null)[2].content.map((block) => block.type)).toEqual([
      'tool_result',
      'image',
    ]);
  });
});

describe('buildHistory and an attached PDF', () => {
  const opening = '<attachment id="a1" name="plan.pdf" type="application/pdf" size="2048">';
  const document = {
    type: 'document' as const,
    mediaType: 'application/pdf',
    dataBase64: 'AAAA',
    title: 'plan.pdf',
  };
  const rows = [
    row({
      seq: 1,
      role: 'user',
      blocks: [
        { type: 'text', text: 'Summarize this.' },
        { type: 'text', text: `${opening}\nPage one of the plan.\n</attachment>` },
        document,
        // A file with no document beside it keeps its text: it is all there is.
        {
          type: 'text',
          text: '<attachment id="a2" name="notes.md" type="text/markdown" size="9">\nNotes.\n</attachment>',
        },
      ],
    }),
  ];

  it('sends the document without the excerpt of it to a model that reads documents', () => {
    const [message] = buildHistory(rows, target, null);
    expect(message.content).toEqual([
      { type: 'text', text: 'Summarize this.' },
      {
        type: 'text',
        text: `${opening}\n[the document follows in full; chat_read_attachment reads its text in pages]\n</attachment>`,
      },
      document,
      rows[0].blocks[3],
    ]);
  });

  it('keeps the excerpt for a model that cannot read the document', () => {
    const [message] = buildHistory(rows, { ...target, providerName: 'openai' }, null);
    expect(message.content).toEqual(rows[0].blocks);
  });
});

describe('buildHistory after a pass folded a round’s results but kept its call row', () => {
  it('drops the unanswered call and keeps the assistant’s text', () => {
    const rows = [
      row({ seq: 1, role: 'user', blocks: [{ type: 'text', text: 'look at mirth errors' }] }),
      row({
        seq: 2,
        role: 'assistant',
        blocks: [
          { type: 'text', text: 'Checking events.' },
          { type: 'tool_use', id: 'c1', name: 'mirth_list_events', input: {} },
        ],
      }),
      row({
        seq: 3,
        role: 'user',
        kind: 'tool_results',
        summaryId: 's1',
        blocks: [{ type: 'tool_result', toolUseId: 'c1', content: 'x'.repeat(10_000) }],
      }),
      row({ seq: 4, role: 'assistant', blocks: [{ type: 'text', text: 'No events.' }] }),
      row({ seq: 5, role: 'user', turnId: 'now', blocks: [{ type: 'text', text: 'why?' }] }),
    ];
    const history = buildHistory(rows, target, null);
    const blocks = history.flatMap((message) => message.content);
    expect(blocks.some((block) => block.type === 'tool_use' || block.type === 'tool_result')).toBe(
      false
    );
    expect(history.map((message) => message.role)).toEqual(['user', 'assistant', 'user']);
    expect(blocks.filter((block) => block.type === 'text').map((block) => block.text)).toEqual([
      'look at mirth errors',
      'Checking events.',
      'No events.',
      'why?',
    ]);
  });
});

describe('buildSystemPrompt’s code brief', () => {
  it('tells the orchestrator to delegate and that earlier results are trimmed', () => {
    const prompt = buildSystemPrompt({
      personName: null,
      orgName: null,
      userMemoryText: null,
      chatSummary: null,
      chatFiles: [],
      hasTools: true,
      hasDiscoverableTools: false,
      hasKnowledge: false,
      hasSandbox: false,
      filesAllowed: false,
      now: new Date('2026-09-04T10:00:00Z'),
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
          envNames: [],
        },
      },
    });
    expect(prompt).toContain('so delegate');
    expect(prompt).toContain('code_delegate');
    expect(prompt).toContain('trimmed from your context');
    // Work only in the worktree is lost when the sandbox restarts mid-run.
    expect(prompt).toContain('Commit and push as the work goes');
    expect(prompt).toContain('commits and pushes as it goes');
    expect(prompt).toContain('works in a worktree and on a branch of its own');
    expect(prompt).toContain('code_git_merge');
    // A wait holds the reply: the background road keeps the orchestrator and the person free.
    expect(prompt).toContain('with `background` true');
    expect(prompt).toContain('the reply ends, the person can write');
    expect(prompt).toContain('run side by side, up to four at once');
  });
});

describe('what the person told Renkei about themselves', () => {
  const base = {
    personName: 'Dana',
    orgName: null,
    space: null,
    userMemoryText: null,
    chatSummary: null,
    chatFiles: [],
    hasTools: true,
    hasDiscoverableTools: false,
    hasKnowledge: false,
    hasSandbox: false,
    filesAllowed: false,
    now: new Date('2026-09-04T10:00:00Z'),
  };

  it('is carried as background, apart from memory', () => {
    const prompt = buildSystemPrompt({
      ...base,
      userMemoryText: '- [2026-09-01 10:00] Prefers tables',
      aboutPersonText: 'Runs finance operations. Wants the numbers first.',
    });
    expect(prompt).toContain('About this person');
    expect(prompt).toContain('Runs finance operations.');
    expect(prompt).toContain('what they ask now comes first');
    expect(prompt).toContain('Prefers tables');
  });

  it('goes with them into a space, where their memory does not', () => {
    const prompt = buildSystemPrompt({
      ...base,
      space: { name: 'Launch', instructions: null, memoryText: null, files: [] },
      aboutPersonText: 'Runs finance operations.',
    });
    expect(prompt).toContain('Runs finance operations.');
  });

  it('with nothing told, nothing is said; the one ask names the form and the tool that keeps it', () => {
    expect(buildSystemPrompt(base)).not.toContain('About this person');
    expect(buildSystemPrompt(base)).not.toContain('renkei_set_my_context');
    const asking = buildSystemPrompt({ ...base, aboutPersonSurvey: true });
    expect(asking).toContain('chat_ask_form');
    expect(asking).toContain('renkei_set_my_context');
  });
});
