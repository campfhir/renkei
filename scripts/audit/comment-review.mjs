#!/usr/bin/env node
/**
 * Reviewing the comments with no tag, one decision each.
 *
 *   node scripts/audit/comment-review.mjs list <path>...     # the untagged comments under these paths
 *   node scripts/audit/comment-review.mjs apply <file.json>  # carry out the decisions in it
 *   node scripts/audit/comment-review.mjs verify [path]...   # changed files hold the code they held at HEAD
 *
 * A decisions file is `{ "<file>": { "<line>": "<tag>" | "delete" } }`,
 * the line being the comment's first, as `list` prints it. A tag is put at
 * the head of the comment; `delete` takes the comment out, and its lines
 * with it when it stands alone on them. A comment with no decision is left
 * as it is. The comments are found the way the lint rule finds them
 * (scripts/eslint-rules/comment-tags.js), so the two agree on what one
 * comment is.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tseslint from 'typescript-eslint';
import { DEFAULT_TAGS, untagged } from '../eslint-rules/comment-tags.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const [mode, ...rest] = process.argv.slice(2);

function commentsOf(file, text) {
  const { ast } = tseslint.parser.parseForESLint(text, {
    filePath: file,
    ecmaFeatures: { jsx: file.endsWith('x') },
    range: true,
    loc: true,
    comment: true,
  });
  return ast.comments;
}

/** Each untagged comment as written: its first piece, and where the whole of it ends. */
function untaggedIn(file, text) {
  const all = commentsOf(file, text);
  return untagged(all, DEFAULT_TAGS).map((first) => {
    let last = first;
    for (let at = all.indexOf(first) + 1; at < all.length; at += 1) {
      const next = all[at];
      const continues =
        first.type === 'Line' &&
        next.type === 'Line' &&
        next.loc.start.line === last.loc.end.line + 1 &&
        next.loc.start.column === first.loc.start.column;
      if (!continues) break;
      last = next;
    }
    return { line: first.loc.start.line, start: first.range[0], end: last.range[1], first };
  });
}

if (mode === 'list') {
  const files = execFileSync('git', ['ls-files', '--', ...rest], { cwd: root, encoding: 'utf8' })
    .split('\n')
    .filter((file) => /\.tsx?$/.test(file));
  for (const file of files) {
    const text = readFileSync(path.join(root, file), 'utf8');
    const found = untaggedIn(file, text);
    if (found.length === 0) continue;
    console.log(`\n## ${file}`);
    for (const comment of found) {
      const said = text.slice(comment.start, comment.end).replace(/\s*\n\s*/g, ' ⏎ ');
      const under =
        text
          .slice(comment.end)
          .split('\n')
          .find((line) => line.trim() !== '') ?? '';
      console.log(`${comment.line}: ${said}\n      ↳ ${under.trim().slice(0, 110)}`);
    }
  }
} else if (mode === 'apply') {
  const decisions = JSON.parse(readFileSync(rest[0], 'utf8'));
  const done = { tagged: 0, deleted: 0, files: 0 };
  for (const [file, byLine] of Object.entries(decisions)) {
    const text = readFileSync(path.join(root, file), 'utf8');
    const found = new Map(untaggedIn(file, text).map((comment) => [String(comment.line), comment]));
    const edits = [];
    for (const [line, decision] of Object.entries(byLine)) {
      const comment = found.get(line);
      if (!comment) {
        console.error(`${file}:${line}: no untagged comment starts here; skipped`);
        continue;
      }
      if (decision === 'delete') {
        let { start, end } = comment;
        // In JSX a comment sits in braces of its own, which go with it.
        if (text[start - 1] === '{' && text[end] === '}') {
          start -= 1;
          end += 1;
        }
        let from = start;
        while (from > 0 && /[ \t]/.test(text[from - 1])) from -= 1;
        const ownLine = from === 0 || text[from - 1] === '\n';
        let to = end;
        while (to < text.length && /[ \t]/.test(text[to])) to += 1;
        if (ownLine && (to === text.length || text[to] === '\n'))
          edits.push({ from, to: to + 1, put: '' });
        else if (to === text.length || text[to] === '\n') edits.push({ from, to: end, put: '' });
        else edits.push({ from: start, to, put: '' });
        done.deleted += 1;
      } else if (DEFAULT_TAGS.includes(decision)) {
        // After `//`, `/*` or `/**` and whatever stars and space lead to the first word.
        const head = /^\/\/+[ \t]*|^\/\*+[\s*]*/.exec(text.slice(comment.start, comment.end))[0];
        const at = comment.start + head.length;
        const space = /\s$/.test(head) ? '' : ' ';
        edits.push({ from: at, to: at, put: `${space}${decision}: ` });
        done.tagged += 1;
      } else console.error(`${file}:${line}: "${decision}" is not a tag or "delete"; skipped`);
    }
    let out = text;
    for (const edit of edits.sort((a, b) => b.from - a.from))
      out = out.slice(0, edit.from) + edit.put + out.slice(edit.to);
    if (out !== text) {
      writeFileSync(path.join(root, file), out);
      done.files += 1;
    }
  }
  console.log(`tagged ${done.tagged}, deleted ${done.deleted}, in ${done.files} files`);
} else if (mode === 'verify') {
  // The code of every changed file, comments aside, is what it was at HEAD.
  // why: the review is committed in parts, so HEAD is not what the files were before it.
  const BASE = process.env.COMMENT_REVIEW_BASE ?? '1fa004f2a13c3a7b3e830b31079a858f544835f4';
  const prettier = await import('prettier');
  const bare = async (file, text) => {
    let out = text;
    for (const comment of [...commentsOf(file, text)].sort((a, b) => b.range[0] - a.range[0])) {
      let [start, end] = comment.range;
      if (out[start - 1] === '{' && out[end] === '}') {
        start -= 1;
        end += 1;
      }
      out = out.slice(0, start) + out.slice(end);
    }
    const options = await prettier.resolveConfig(path.join(root, file));
    const formatted = await prettier.format(out, { ...options, filepath: path.join(root, file) });
    // why: a comment deleted with its line leaves no blank line, and one
    // stripped here leaves one that prettier keeps; that is not a code change.
    return formatted.replace(/\n\s*\n/g, '\n');
  };
  const changed = execFileSync('git', ['diff', '--name-only', BASE, '--', ...rest], {
    cwd: root,
    encoding: 'utf8',
  })
    .split('\n')
    .filter((file) => /\.tsx?$/.test(file));
  let differing = 0;
  for (const file of changed) {
    const before = execFileSync('git', ['show', `${BASE}:${file}`], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 1 << 28,
    });
    const after = readFileSync(path.join(root, file), 'utf8');
    try {
      if ((await bare(file, before)) !== (await bare(file, after))) {
        differing += 1;
        console.log(`CODE CHANGED ${file}`);
      }
    } catch (error) {
      differing += 1;
      console.log(
        `DOES NOT PARSE ${file}: ${error instanceof Error ? error.message.split('\n')[0] : error}`
      );
    }
  }
  console.log(`${changed.length} changed files, ${differing} whose code differs`);
  process.exit(differing > 0 ? 1 : 0);
} else {
  console.error(
    'usage: comment-review.mjs list <path>... | apply <decisions.json> | verify [path]...'
  );
  process.exit(2);
}
