/**
 * why: the model writes Markdown far more reliably than it writes HTML, and
 * Outlook renders HTML far more reliably than it renders Markdown, so every
 * composed body, reply comment and forward note is Markdown on the way in and
 * HTML on the way out.
 *
 * security: marked does neither of these on its own. Raw HTML in the source
 * is escaped, not passed through (the model has no business hand-writing
 * tags, and a stray `<` in prose must not vanish), and a link becomes an
 * anchor only when its target is http(s) or mailto. The output also feeds the
 * preview card's innerHTML, which is why both guards live here and not in the
 * card.
 */

import { Marked, type Tokens } from 'marked';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const SAFE_HREF = /^(https?:|mailto:)/i;

const renderer = new Marked({
  gfm: true,
  // why: a single newline is a line break, as anyone typing into an email
  // client expects; a blank line is still a paragraph break.
  breaks: true,
  async: false,
  renderer: {
    html({ text }: Tokens.HTML | Tokens.Tag) {
      return escapeHtml(text);
    },
    link(this: { parser: { parseInline(tokens: Tokens.Generic[]): string } }, token: Tokens.Link) {
      // security: only a safe target gets the default rendering; anything
      // else (javascript:, data:, a bare relative path) keeps its text only.
      return SAFE_HREF.test(token.href.trim()) ? false : this.parser.parseInline(token.tokens);
    },
    image({ text }: Tokens.Image) {
      return escapeHtml(text);
    },
  },
});

/** why: wrapped in one block so it can be prepended as a unit. */
export function markdownToHtml(markdown: string): string {
  const html = renderer.parse(markdown.replace(/\r\n?/g, '\n'));
  if (typeof html !== 'string') throw new Error('markdown rendered asynchronously');
  return `<div>${html.trim()}</div>`;
}
