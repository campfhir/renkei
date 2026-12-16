/**
 * why: replies are Markdown for the eye, and a voice reading the punctuation
 * of all that aloud ("asterisk asterisk pound") is worse than silence.
 *
 * invariant: pure and dependency-free. The same function runs in the
 * browser for every sentence as it streams.
 */

export const CODE_OMITTED = 'Code omitted.';

function tableRowToSpeech(row: string): string | null {
  const cells = row
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
  // example: the header/body separator row, |---|:--:|
  if (cells.every((cell) => /^:?-{2,}:?$/.test(cell) || cell === '')) return null;
  const spoken = cells.filter(Boolean).join(', ');
  return spoken ? `${spoken}.` : null;
}

export function speakableText(markdown: string): string {
  let text = markdown.replace(/\r\n?/g, '\n');

  // why: at the end of a stream a fence may still be open.
  text = text.replace(/```[^\n]*\n[\s\S]*?(?:```|$)/g, `\n${CODE_OMITTED}\n`);

  text = text.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<\/?[a-zA-Z][^>]*>/g, ' ');

  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');

  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  text = text.replace(/<https?:\/\/[^>]+>/g, 'link');
  text = text.replace(/https?:\/\/\S+/g, 'link');

  const lines = text.split('\n').map((line) => {
    let out = line;

    if (/^\s*\|.*\|\s*$/.test(out)) return tableRowToSpeech(out) ?? '';

    out = out.replace(/^\s{0,3}#{1,6}\s+/, '');
    out = out.replace(/^\s{0,3}>\s?/, '');
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(out)) return '';
    out = out.replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, '');
    return out;
  });
  text = lines.join('\n');

  text = text.replace(/(\*\*|__)(.+?)\1/g, '$2');
  text = text.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1$2');
  text = text.replace(/(^|[^_\w])_([^_\n]+)_(?!\w)/g, '$1$2');
  text = text.replace(/~~(.+?)~~/g, '$1');
  text = text.replace(/`([^`\n]+)`/g, '$1');

  text = text.replace(/\[\^[^\]]+\]/g, '');

  text = text.replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, '$1');

  // why: a heading or list item with no closing punctuation reads as a run-on
  // into the next line; a full stop at each line end keeps them apart.
  const finished = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => (/[.!?:;,…]$/.test(line) ? line : `${line}.`));
  return finished
    .join(' ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}
