/**
 * A comment says what kind of comment it is, in its first word:
 *
 *   // why: the vendor answers 200 with an error body
 *   // invariant: sorted by id, so the merge below is one pass
 *
 * A comment with no tag is most often the code said again in English, which
 * the next edit leaves behind. Having to pick a tag is the question "what
 * does this add that the code does not say?", asked at the time of writing.
 *
 * Lines of `//` one under another are one comment, tagged on the first.
 * Comments that speak to a tool rather than a reader (eslint-disable,
 * @ts-expect-error, a triple-slash reference, `@deprecated`, …) are not
 * held to it.
 *
 * `baseline` is how many untagged comments each file had when the rule was
 * turned on (comment-tags-baseline.json, written by
 * comment-tags-baseline.mjs). A file may keep that many and no more, so
 * the count only goes down; a file not in it may have none.
 */

export const DEFAULT_TAGS = ['why', 'invariant', 'security', 'vendor', 'example', 'todo'];

const FOR_A_TOOL =
  /^\s*(eslint-|eslint\s|global\s|globals\s|@ts-|prettier-ignore|istanbul\s|c8\s|v8\s|webpack[A-Z]|@vite-ignore|turbopackIgnore|[#@]__PURE__|@jest-environment|@vitest-environment|@deprecated\b|@internal\b|\/\s*<)/;

/** The comments of a file as a reader sees them: a run of `//` lines is one. */
function asWritten(comments) {
  const groups = [];
  for (const comment of comments) {
    const last = groups.at(-1);
    const continues =
      last !== undefined &&
      comment.type === 'Line' &&
      last.at(-1).type === 'Line' &&
      comment.loc.start.line === last.at(-1).loc.end.line + 1 &&
      comment.loc.start.column === last[0].loc.start.column;
    if (continues) last.push(comment);
    else groups.push([comment]);
  }
  return groups;
}

export function untagged(comments, tags) {
  const tagged = new RegExp(`^[\\s*]*(${tags.join('|')})\\b[^:\\n]{0,40}:`, 'i');
  return asWritten(comments)
    .map((group) => group[0])
    .filter((first) => first.type !== 'Shebang')
    .filter((first) => !FOR_A_TOOL.test(first.value) && !tagged.test(first.value));
}

export default {
  meta: {
    type: 'suggestion',
    docs: { description: 'A comment starts with a tag saying what kind of comment it is.' },
    schema: [
      {
        type: 'object',
        properties: {
          tags: { type: 'array', items: { type: 'string' }, minItems: 1 },
          baseline: { type: 'object', additionalProperties: { type: 'integer' } },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      untagged: 'Start this comment with a tag ({{tags}}), or say it in the code.',
      more: 'This file has {{now}} comments with no tag and had {{before}} when the rule was turned on. Start the new one with a tag ({{tags}}), or say it in the code.',
    },
  },
  create(context) {
    const options = context.options[0] ?? {};
    const tags = options.tags ?? DEFAULT_TAGS;
    const shown = tags.map((tag) => `${tag}:`).join(' ');
    return {
      Program(node) {
        const found = untagged(context.sourceCode.getAllComments(), tags);
        const file = context.filename.slice(context.cwd.length + 1).replaceAll('\\', '/');
        const before = options.baseline?.[file];
        if (before === undefined) {
          for (const comment of found)
            context.report({ loc: comment.loc, messageId: 'untagged', data: { tags: shown } });
          return;
        }
        if (found.length > before)
          context.report({
            node,
            loc: found.at(-1).loc,
            messageId: 'more',
            data: { now: found.length, before, tags: shown },
          });
      },
    };
  },
};
