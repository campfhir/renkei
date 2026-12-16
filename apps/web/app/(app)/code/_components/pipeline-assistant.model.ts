/**
 * invariant: the conversation lives on the page only. Each question sends it
 * whole with the pipeline as the builder has it now, so the assistant always
 * works from what is on screen, applied or not.
 */

import type { BlockDefinition, BlockKind, PipelineSpec } from '@renkei/ci-blocks';

export interface AssistantAnswer {
  reply: string;
  proposal: { summary: string; spec: PipelineSpec; unfinished: string[] } | null;
  buildingBlock: {
    key: string;
    name: string;
    description: string;
    kind: BlockKind;
    definition: BlockDefinition;
    from: string | null;
  } | null;
  /**
   * invariant: the whole file, edited, when the conversation was about a
   * pipeline file written by hand.
   */
  file?: { summary: string; name: string; text: string } | null;
  read: string[];
}

export interface AssistantMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  proposal?: AssistantAnswer['proposal'];
  buildingBlock?: AssistantAnswer['buildingBlock'];
  file?: AssistantAnswer['file'];
  read?: string[];
}

export interface AssistantState {
  messages: AssistantMessage[];
  draft: string;
  busy: boolean;
  /**
   * invariant: the question being worked out on the server
   * (…/assistant/[jobId]); set only while busy.
   */
  job: string | null;
  /** invariant: what the assistant is doing now, as "Reading package.json"; set only while busy. */
  step: string | null;
  error: string | null;
  /** invariant: what the refusal named, each in its words. */
  problems: string[];
  /** invariant: the ids of the messages whose proposal the person applied. */
  applied: string[];
  /** invariant: the id of the message whose building block is being saved. */
  saving: string | null;
  /** invariant: the catalogue's id of each saved building block, by message id. */
  saved: Record<string, string>;
  /** invariant: why a building block was not saved, by message id. */
  blockErrors: Record<string, string>;
}

export type AssistantAction =
  | { type: 'draft'; text: string }
  /** invariant: `text` is the draft unless a button asked for them. */
  | { type: 'asked'; id: string; text: string }
  | { type: 'started'; job: string }
  | { type: 'progressed'; job: string; step: string | null }
  /** invariant: `job` names the question answered; an answer to one given up on is dropped. */
  | { type: 'answered'; id: string; answer: AssistantAnswer; job?: string }
  | { type: 'failed'; error: string; problems?: string[]; job?: string }
  | { type: 'applied'; id: string }
  | { type: 'savingBlock'; id: string }
  | { type: 'blockSaved'; id: string; blockId: string }
  | { type: 'blockFailed'; id: string; error: string }
  | { type: 'reset' };

export const initialAssistant: AssistantState = {
  messages: [],
  draft: '',
  busy: false,
  job: null,
  step: null,
  error: null,
  problems: [],
  applied: [],
  saving: null,
  saved: {},
  blockErrors: {},
};

export const MAX_QUESTION_CHARS = 4_000;

export function assistantReducer(state: AssistantState, action: AssistantAction): AssistantState {
  switch (action.type) {
    case 'draft':
      return { ...state, draft: action.text.slice(0, MAX_QUESTION_CHARS) };
    case 'asked': {
      const text = action.text.trim();
      if (!text || state.busy) return state;
      return {
        ...state,
        messages: [...state.messages, { id: action.id, role: 'user', text }],
        draft: text === state.draft.trim() ? '' : state.draft,
        busy: true,
        job: null,
        step: null,
        error: null,
        problems: [],
      };
    }
    case 'started':
      return state.busy ? { ...state, job: action.job, step: null } : state;
    case 'progressed':
      return state.busy && state.job === action.job ? { ...state, step: action.step } : state;
    case 'answered':
      if (!state.busy || (action.job !== undefined && action.job !== state.job)) return state;
      return {
        ...state,
        busy: false,
        job: null,
        step: null,
        messages: [
          ...state.messages,
          {
            id: action.id,
            role: 'assistant',
            text: action.answer.reply,
            proposal: action.answer.proposal,
            buildingBlock: action.answer.buildingBlock,
            ...(action.answer.file ? { file: action.answer.file } : {}),
            read: action.answer.read,
          },
        ],
      };
    case 'failed': {
      if (!state.busy || (action.job !== undefined && action.job !== state.job)) return state;
      // why: the question stays in the box to send again, so it leaves the
      // thread.
      const last = state.messages[state.messages.length - 1];
      const unanswered = last?.role === 'user' ? last : null;
      return {
        ...state,
        busy: false,
        job: null,
        step: null,
        error: action.error,
        problems: action.problems ?? [],
        messages: unanswered ? state.messages.slice(0, -1) : state.messages,
        draft: unanswered && !state.draft.trim() ? unanswered.text : state.draft,
      };
    }
    case 'applied':
      return state.applied.includes(action.id)
        ? state
        : { ...state, applied: [...state.applied, action.id] };
    case 'savingBlock': {
      const { [action.id]: _gone, ...blockErrors } = state.blockErrors;
      return { ...state, saving: action.id, blockErrors };
    }
    case 'blockSaved':
      return { ...state, saving: null, saved: { ...state.saved, [action.id]: action.blockId } };
    case 'blockFailed':
      return {
        ...state,
        saving: null,
        blockErrors: { ...state.blockErrors, [action.id]: action.error },
      };
    case 'reset':
      return initialAssistant;
  }
}

export function canAsk(state: AssistantState): boolean {
  return !state.busy && state.draft.trim().length > 0;
}

type Turn = { role: 'user' | 'assistant'; text: string };

function conversationOf(state: AssistantState): Turn[] {
  return state.messages.map((m) => {
    const taken = state.applied.includes(m.id);
    const notes = [
      m.proposal
        ? `(I proposed: ${m.proposal.summary} The person ${taken ? 'applied it' : 'has not applied it'}.)`
        : '',
      m.buildingBlock
        ? `(I proposed the building block ${m.buildingBlock.key}; ${state.saved[m.id] ? 'it was saved as a draft' : 'it is not saved'}.)`
        : '',
      m.file
        ? `(I proposed an edit to ${m.file.name}: ${m.file.summary} The person ${taken ? 'put it in the editor' : 'has not put it in the editor'}.)`
        : '',
    ].filter(Boolean);
    return { role: m.role, text: [m.text, ...notes].join('\n\n') };
  });
}

export function askRequest(
  state: AssistantState,
  spec: PipelineSpec
): { conversation: Turn[]; spec: PipelineSpec } {
  return { conversation: conversationOf(state), spec };
}

export function askFileRequest(
  state: AssistantState,
  file: { name: string; text: string }
): { conversation: Turn[]; file: { name: string; text: string } } {
  return { conversation: conversationOf(state), file };
}

export interface FileCard {
  summary: string;
  name: string;
  /** example: "42 lines". */
  size: string;
  applied: boolean;
}

export function fileCard(state: AssistantState, message: AssistantMessage): FileCard | null {
  const file = message.file;
  if (!file) return null;
  const lines = file.text.trimEnd().split('\n').length;
  return {
    summary: file.summary,
    name: file.name,
    size: `${lines} line${lines === 1 ? '' : 's'}`,
    applied: state.applied.includes(message.id),
  };
}

export function reuseQuestion(block: { key: string; name: string }): string {
  return `Turn the space’s block “${block.name}” (${block.key}) into a building block other spaces can reuse.`;
}

export function buildingBlockRequest(
  state: AssistantState,
  id: string
): {
  key: string;
  name: string;
  description: string | null;
  kind: BlockKind;
  definition: BlockDefinition;
} | null {
  const block = state.messages.find((m) => m.id === id)?.buildingBlock;
  if (!block) return null;
  return {
    key: block.key,
    name: block.name,
    description: block.description || null,
    kind: block.kind,
    definition: block.definition,
  };
}

export interface ProposalCard {
  summary: string;
  /** example: “Pull requests: Node: test → Build billing”, one line a row. */
  rows: string[];

  ownBlocks: { key: string; name: string; description: string | null; isNew: boolean }[];
  unfinished: string[];
  applied: boolean;
}

export function proposalCard(
  state: AssistantState,
  message: AssistantMessage,
  current: PipelineSpec | null,
  blockName: (key: string) => string
): ProposalCard | null {
  const proposal = message.proposal;
  if (!proposal) return null;
  const spec = proposal.spec;
  const name = (key: string) => spec.blocks?.find((b) => b.key === key)?.name ?? blockName(key);
  const row = (steps: PipelineSpec['checks']) =>
    steps.length > 0 ? steps.map((s) => name(s.block)).join(' → ') : 'nothing';
  return {
    summary: proposal.summary,
    rows: [
      `Pull requests: ${row(spec.checks)}`,
      ...spec.environments.map((e) => `${e.name} (on merge to ${e.branch}): ${row(e.steps)}`),
    ],
    ownBlocks: (spec.blocks ?? [])
      .filter((b) => {
        const before = current?.blocks?.find((c) => c.key === b.key);
        return !before || JSON.stringify(before) !== JSON.stringify(b);
      })
      .map((b) => ({
        key: b.key,
        name: b.name,
        description: b.description ?? null,
        isNew: !current?.blocks?.some((c) => c.key === b.key),
      })),
    unfinished: proposal.unfinished,
    applied: state.applied.includes(message.id),
  };
}
