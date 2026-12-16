import { RuleTester } from 'eslint';
import rule from './comment-tags.js';

const tester = new RuleTester();
const untagged = { messageId: 'untagged' };

tester.run('comment-tags', rule, {
  valid: [
    '// why: the vendor answers 200 with an error body\nconst a = 1;',
    '/** invariant: sorted by id. */\nconst a = 1;',
    '/**\n * security: never logged.\n */\nconst a = 1;',
    // A run of line comments is one comment, tagged on its first line.
    '// why: the first line carries the tag\n// and the second goes on\nconst a = 1;',
    '// Why (see the vendor docs): case does not matter\nconst a = 1;',
    // Said to a tool, not to a reader.
    '// eslint-disable-next-line no-console\nconsole.log(1);',
    '/* eslint-disable no-console */\nconsole.log(1);',
    '// @ts-expect-error the stub has no types\nconst a = 1;',
    '/// <reference types="node" />\nconst a = 1;',
    'const a = /* @__PURE__ */ f();',
    {
      code: '// note: a tag this repository added\nconst a = 1;',
      options: [{ tags: ['note'] }],
    },
    {
      name: 'a file keeps the untagged comments it had',
      code: '// one\nconst a = 1;\n\n// two\nconst b = 2;',
      filename: `${process.cwd()}/src/old.js`,
      options: [{ baseline: { 'src/old.js': 2 } }],
    },
  ],
  invalid: [
    { code: '// Add one to a.\nconst b = a + 1;', errors: [untagged] },
    { code: '/** The total. */\nconst total = 1;', errors: [untagged] },
    {
      name: 'a blank line starts a new comment, which needs its own tag',
      code: '// why: tagged\n\n// not tagged\nconst a = 1;',
      errors: [{ ...untagged, line: 3 }],
    },
    {
      name: 'a word that only looks like a tag',
      code: '// whyever: no\nconst a = 1;',
      errors: [untagged],
    },
    { code: '// why: yes\nconst a = 1; // trailing, no tag', errors: [{ ...untagged, line: 2 }] },
    {
      name: 'a file may not gain an untagged comment',
      code: '// one\nconst a = 1;\n\n// two\nconst b = 2;',
      filename: `${process.cwd()}/src/old.js`,
      options: [{ baseline: { 'src/old.js': 1 } }],
      errors: [
        {
          messageId: 'more',
          data: { now: 2, before: 1, tags: 'why: invariant: security: vendor: example: todo:' },
        },
      ],
    },
  ],
});
