/**
 * What changed between two pieces of prose, word by word: the words both
 * hold, the ones taken out and the ones put in, in reading order. For
 * showing a person a revision before they take it (a bot's instructions,
 * change.model.ts). Pure; tested in text-diff.test.ts.
 */

export interface DiffPiece {
  kind: 'same' | 'added' | 'removed';
  text: string;
}

/** Past this many word pairs the two are shown whole, one out and one in. */
const MAX_PAIRS = 4_000_000;

/**
 * Words, the space between them and each mark of punctuation, each a
 * token, so the text goes back together as it was and "mail." turned
 * into "mail, then" keeps "mail".
 */
function tokens(text: string): string[] {
  return text.match(/\s+|[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu) ?? [];
}

function push(pieces: DiffPiece[], kind: DiffPiece['kind'], text: string): void {
  const last = pieces.at(-1);
  if (last && last.kind === kind) last.text += text;
  else pieces.push({ kind, text });
}

/**
 * `before` turned into `after`: the longest run of words they share stays
 * `same`, and what is between is `removed` then `added`.
 */
export function diffWords(before: string, after: string): DiffPiece[] {
  if (before === after) return before ? [{ kind: 'same', text: before }] : [];
  const left = tokens(before);
  const right = tokens(after);
  if (left.length * right.length > MAX_PAIRS) {
    return [
      { kind: 'removed', text: before },
      { kind: 'added', text: after },
    ].filter((piece): piece is DiffPiece => piece.text.length > 0);
  }

  // lengths[i][j]: how many tokens left[i..] and right[j..] share, in order.
  const width = right.length + 1;
  const lengths = new Uint32Array((left.length + 1) * width);
  for (let i = left.length - 1; i >= 0; i -= 1) {
    for (let j = right.length - 1; j >= 0; j -= 1) {
      lengths[i * width + j] =
        left[i] === right[j]
          ? (lengths[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(lengths[(i + 1) * width + j] ?? 0, lengths[i * width + j + 1] ?? 0);
    }
  }

  const pieces: DiffPiece[] = [];
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    const from = left[i] ?? '';
    const to = right[j] ?? '';
    if (from === to) {
      push(pieces, 'same', from);
      i += 1;
      j += 1;
    } else if ((lengths[(i + 1) * width + j] ?? 0) >= (lengths[i * width + j + 1] ?? 0)) {
      push(pieces, 'removed', from);
      i += 1;
    } else {
      push(pieces, 'added', to);
      j += 1;
    }
  }
  for (; i < left.length; i += 1) push(pieces, 'removed', left[i] ?? '');
  for (; j < right.length; j += 1) push(pieces, 'added', right[j] ?? '');
  return pieces;
}
