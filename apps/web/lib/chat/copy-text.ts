/**
 * why: by default only the prose is copied: what most people copy a reply for
 * is the answer, not the work behind it. With `toolCalls` the calls the reply
 * made are copied too, in order between the prose, so a person can paste the
 * whole exchange into a bug report or another chat.
 *
 * invariant: thinking is never copied. It is the model's scratch work, folded
 * away on screen for that reason.
 */

import type { Segment, WorkStep } from './segment';
import type { ChatMessageView } from './views';

type Call = Extract<WorkStep, { kind: 'call' }>;

export interface CopyOptions {
  toolCalls?: boolean;
}

export function replyCalls(segments: Segment[]): Call[] {
  const calls: Call[] = [];
  for (const part of segments) {
    if (part.kind === 'work') {
      for (const step of part.steps) if (step.kind === 'call') calls.push(step);
    } else if ('step' in part) {
      calls.push(part.step);
    }
  }
  return calls;
}

export function replyCopyText(segments: Segment[], options: CopyOptions = {}): string {
  const pieces: string[] = [];
  for (const part of segments) {
    if (part.kind === 'text') {
      const text = part.text.trim();
      if (text) pieces.push(text);
    } else if (options.toolCalls) {
      for (const call of replyCalls([part])) pieces.push(callText(call));
    }
  }
  return pieces.join('\n\n');
}

function callText({ block, result }: Call): string {
  const lines = [`Tool call: ${block.name}`, fence(inputText(block.input), 'json')];
  if (result) {
    lines.push(result.isError ? 'Error:' : 'Result:', fence(result.content, ''));
  } else {
    lines.push('No result.');
  }
  return lines.join('\n');
}

function inputText(input: unknown): string {
  if (input === undefined || input === null) return '{}';
  if (typeof input === 'string') return input;
  try {
    return JSON.stringify(input, null, 2);
  } catch {
    return String(input);
  }
}

/** why: one backtick longer than any run inside, so content cannot close the fence early. */
function fence(text: string, lang: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const ticks = '`'.repeat(Math.max(3, longest + 1));
  return `${ticks}${lang}\n${text.replace(/\n+$/, '')}\n${ticks}`;
}

/**
 * why: the attachment excerpts that ride inside a prompt for the model are left
 * out. The person sees chips for those, and a copy is of what they typed.
 */
export function promptText(message: ChatMessageView): string {
  return message.blocks
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n')
    .replace(/<attachment [^>]*>[\s\S]*?<\/attachment>/g, '')
    .trim();
}

/**
 * why: the person did not type the Home briefing a prompt took with it, and the
 * thread does not show it as their words, so the thread says it was there and
 * lets them open it.
 *
 * invariant: reads the block lib/briefing/read.ts's `briefingPromptBlocks`
 * writes. `written` is when the briefing was put together, `text` what the
 * model was given. Null for a prompt that carried none.
 */
export function briefingCarried(
  message: ChatMessageView
): { written: string | null; text: string } | null {
  for (const block of message.blocks) {
    if (block.type !== 'text') continue;
    const found =
      /<attachment name="Home briefing" kind="briefing" written="([^"]*)">\n([\s\S]*?)\n<\/attachment>/.exec(
        block.text
      );
    if (!found) continue;
    // invariant: the first paragraph is a note to the model on what this is;
    // the briefing follows it.
    const body = found[2];
    const gap = body.indexOf('\n\n');
    return {
      written: found[1] || null,
      // why: a closing tag inside the briefing was escaped so it could not end
      // the block early.
      text: (gap === -1 ? body : body.slice(gap + 2)).replace(/<\\\//g, '</').trim(),
    };
  }
  return null;
}

export function contextCopyText(prompts: ChatMessageView[], segments: Segment[]): string {
  const prompt = prompts.map(promptText).filter(Boolean).join('\n\n');
  const reply = replyCopyText(segments, { toolCalls: true });
  return prompt ? `Prompt:\n${prompt}\n\nReply:\n${reply}` : reply;
}
