#!/usr/bin/env node
/**
 * A structural audit of the TypeScript in apps/ and packages/: what a
 * reader would find by opening every file, found the same way every run.
 * It parses each file (no type program, so the whole repository takes
 * seconds) and reports four kinds of thing:
 *
 *   timers     every setTimeout/setInterval: sleeps written out again,
 *              intervals nobody clears, timers an effect leaves running,
 *              loops that poll by sleeping, races that leak their timer
 *   clones     functions with the same body, runs of statements repeated
 *              across files, small expressions written out many times,
 *              and helpers defined under one name in many files
 *   logic      catches that swallow, promises nobody waits for, awaits in
 *              a loop over the data store, fetches with no deadline,
 *              state kept in a module
 *   shape      files and functions too large to hold in the head, import
 *              cycles, packages reaching into apps, components with their
 *              rules inline
 *
 * Tests, the browser suite, scripts and declaration files are not read: a
 * test repeats itself on purpose. Nothing here gates a merge; it is a
 * development tool, not part of the build.
 *
 *   node scripts/audit/audit.mjs [--out <dir>]    # report.md, findings.json
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = path.resolve(import.meta.dirname, '../..');
const outFlag = process.argv.indexOf('--out');
const OUT =
  outFlag > 0 ? path.resolve(process.argv[outFlag + 1]) : path.join(ROOT, 'scripts/audit/out');

const LIMITS = {
  fileLines: 800,
  functionLines: 150,
  complexity: 30,
  depth: 6,
  params: 6,
  cloneTokens: 60,
  shapeCloneTokens: 120,
  windowStatements: 4,
  windowTokens: 70,
  windowFiles: 3,
  idiomTokens: [10, 45],
  idiomCount: 12,
  sameNameFiles: 3,
  useState: 8,
  useEffect: 5,
};

// ---------------------------------------------------------------- files

const SKIP = [
  /\.test\.tsx?$/,
  /\.d\.ts$/,
  /(^|\/)e2e\//,
  /(^|\/)scripts\//,
  /(^|\/)__(tests|mocks|fixtures)__\//,
  /\.config\.ts$/,
  /(^|\/)migrations\//,
  /(^|\/)scenarios\//,
  /scenarios\.ts$/,
  /(^|\/)testing\//,
  /(^|\/)test-support\//,
  /\.generated\.ts$/,
];

const files = execFileSync('git', ['ls-files', '--', 'apps', 'packages'], {
  cwd: ROOT,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
})
  .split('\n')
  .filter((file) => /\.tsx?$/.test(file) && !SKIP.some((pattern) => pattern.test(file)))
  .sort();

const fileSet = new Set(files);

/** apps/web or packages/db: the unit a boundary is drawn around. */
function unitOf(file) {
  return file.split('/').slice(0, 2).join('/');
}

// ------------------------------------------------------------- findings

const findings = [];

function report(check, file, line, detail, extra = {}) {
  findings.push({ check, file, line, detail, ...extra });
}

function lineOf(sf, node) {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function endLineOf(sf, node) {
  return sf.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
}

function hash(text) {
  return createHash('sha1').update(text).digest('hex').slice(0, 16);
}

// --------------------------------------------------------------- tokens

const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.JSX);

/**
 * A node's tokens, comments and layout dropped: `exact` as written,
 * `shape` with every name, string and number replaced, so two functions
 * that differ only in what they call things read the same.
 */
function tokensOf(sf, node) {
  const text = sf.text.slice(node.getStart(sf), node.getEnd());
  scanner.setText(text);
  const exact = [];
  const shape = [];
  for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
    const token = scanner.getTokenText();
    exact.push(token);
    if (kind === ts.SyntaxKind.Identifier) shape.push('$');
    else if (
      kind === ts.SyntaxKind.StringLiteral ||
      kind === ts.SyntaxKind.NoSubstitutionTemplateLiteral
    )
      shape.push('S');
    else if (kind === ts.SyntaxKind.NumericLiteral) shape.push('N');
    else shape.push(token);
  }
  return { count: exact.length, exact: exact.join(' '), shape: shape.join(' ') };
}

// ---------------------------------------------------------------- nodes

function isFunctionLike(node) {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isConstructorDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node)
  );
}

function isLoop(node) {
  return (
    ts.isForStatement(node) ||
    ts.isForOfStatement(node) ||
    ts.isForInStatement(node) ||
    ts.isWhileStatement(node) ||
    ts.isDoStatement(node)
  );
}

function enclosing(node, test) {
  for (let at = node.parent; at; at = at.parent) if (test(at)) return at;
  return null;
}

/** The nearest function, and the name a person would call it by. */
function functionName(fn) {
  if (!fn) return '(module)';
  if (fn.name && ts.isIdentifier(fn.name)) return fn.name.text;
  const parent = fn.parent;
  if (parent && ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name))
    return parent.name.text;
  if (parent && ts.isPropertyAssignment(parent) && ts.isIdentifier(parent.name))
    return parent.name.text;
  if (parent && ts.isCallExpression(parent)) return `(callback of ${calleeName(parent)})`;
  return '(anonymous)';
}

/** `a.b.c(…)` → "a.b.c"; anything stranger → the last name it has. */
function calleeName(call) {
  const parts = [];
  let at = call.expression;
  while (at) {
    if (ts.isIdentifier(at)) {
      parts.unshift(at.text);
      break;
    }
    if (ts.isPropertyAccessExpression(at)) {
      parts.unshift(at.name.text);
      at = at.expression;
    } else if (ts.isCallExpression(at)) {
      parts.unshift('()');
      at = at.expression;
    } else if (at.kind === ts.SyntaxKind.ThisKeyword) {
      parts.unshift('this');
      break;
    } else break;
  }
  return parts.join('.').replace(/\.\(\)/g, '()');
}

function lastName(call) {
  const name = calleeName(call);
  return name.slice(name.lastIndexOf('.') + 1);
}

/** Walk a function's own body, not the functions written inside it. */
function walkOwn(node, visit) {
  ts.forEachChild(node, function step(child) {
    if (isFunctionLike(child)) return;
    visit(child);
    ts.forEachChild(child, step);
  });
}

function contains(node, test) {
  let found = false;
  ts.forEachChild(node, function step(child) {
    if (found) return;
    if (test(child)) found = true;
    else ts.forEachChild(child, step);
  });
  return found;
}

function isClientFile(sf) {
  const first = sf.statements[0];
  return Boolean(
    first &&
    ts.isExpressionStatement(first) &&
    ts.isStringLiteral(first.expression) &&
    first.expression.text === 'use client'
  );
}

// --------------------------------------------------------------- timers

const TIMER_OWNERS = new Set(['window', 'globalThis', 'self', 'global']);
const SLEEPISH = /^(sleep|delay|wait|pause|backoff|snooze|setTimeout)([A-Z_]|$)/;

function timerKind(call) {
  const callee = call.expression;
  let name = null;
  if (ts.isIdentifier(callee)) name = callee.text;
  else if (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    TIMER_OWNERS.has(callee.expression.text)
  )
    name = callee.name.text;
  return name === 'setTimeout' || name === 'setInterval' ? name : null;
}

/** `new Promise((resolve) => setTimeout(resolve, ms))`, however it is spelled. */
function sleepPromiseOf(timer) {
  const executor = enclosing(timer, isFunctionLike);
  if (!executor) return null;
  const made = executor.parent;
  if (!made || !ts.isNewExpression(made) || calleeName(made) !== 'Promise') return null;
  const resolve = executor.parameters[0]?.name;
  if (!resolve || !ts.isIdentifier(resolve)) return null;
  const first = timer.arguments[0];
  if (!first) return null;
  const calls =
    (ts.isIdentifier(first) && first.text === resolve.text) ||
    contains(first, (node) => ts.isIdentifier(node) && node.text === resolve.text);
  return calls ? made : null;
}

function isLiteralNumber(node) {
  if (!node) return false;
  if (ts.isNumericLiteral(node)) return true;
  if (ts.isParenthesizedExpression(node)) return isLiteralNumber(node.expression);
  if (ts.isBinaryExpression(node)) return isLiteralNumber(node.left) && isLiteralNumber(node.right);
  return false;
}

const timerTally = { setTimeout: 0, setInterval: 0, literalDelays: new Map() };

function checkTimer(sf, file, call, kind, fileText) {
  const line = lineOf(sf, call);
  const fn = enclosing(call, isFunctionLike);
  timerTally[kind] += 1;

  const delay = call.arguments[1];
  if (isLiteralNumber(delay)) {
    const text = delay.getText(sf).replace(/\s+/g, '');
    timerTally.literalDelays.set(text, (timerTally.literalDelays.get(text) ?? 0) + 1);
    report('timer/literal-delay', file, line, `${kind}(…, ${text})`);
  }

  const effect = enclosing(
    call,
    (node) => ts.isCallExpression(node) && /^use(Layout|Insertion)?Effect$/.test(lastName(node))
  );
  if (effect) {
    const body = effect.arguments[0];
    let cleans = false;
    if (body && isFunctionLike(body) && body.body) {
      if (!ts.isBlock(body.body)) cleans = true;
      else
        walkOwn(body.body, (node) => {
          if (ts.isReturnStatement(node) && node.expression) cleans = true;
        });
    }
    if (!cleans)
      report(
        'timer/effect-without-cleanup',
        file,
        line,
        `${kind} inside ${lastName(effect)} that returns no cleanup`
      );
  }

  if (kind === 'setInterval') {
    const tick = call.arguments[0]?.getText(sf).replace(/\s+/g, ' ') ?? '';
    const where = effect
      ? /set\w*\(\s*Date\.now\(\)\s*\)|new Date\(\)/.test(tick)
        ? 'timer/interval-clock-in-component'
        : 'timer/interval-poll-in-component'
      : /\/route\.ts$/.test(file)
        ? 'timer/interval-in-route'
        : 'timer/interval-background-loop';
    report(where, file, line, `every ${delay ? delay.getText(sf) : '?'}: ${tick.slice(0, 70)}`);
    if (!/\bclearInterval\(/.test(fileText))
      report('timer/interval-never-cleared', file, line, 'no clearInterval in this file');
    const ticked = call.arguments[0];
    if (
      ticked &&
      isFunctionLike(ticked) &&
      ticked.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)
    )
      report(
        'timer/interval-async-tick',
        file,
        line,
        'an async tick: a slow one overlaps the next, and a rejection is unhandled'
      );
    return;
  }

  const sleep = sleepPromiseOf(call);
  if (sleep) {
    const holder = enclosing(sleep, isFunctionLike);
    const statements = holder?.body && ts.isBlock(holder.body) ? holder.body.statements.length : 1;
    const isHelper = holder && statements <= 4 && !enclosing(sleep, isLoop);
    const executor = enclosing(call, isFunctionLike);
    const pure = !ts.isBlock(executor.body) || executor.body.statements.length === 1;
    if (!pure && !SLEEPISH.test(functionName(holder)))
      report(
        'timer/promise-with-deadline',
        file,
        line,
        `${functionName(holder)} builds its own promise around a timeout`
      );
    else if (isHelper && /^(\(|$)/.test(functionName(holder)) === false)
      report('timer/sleep-helper', file, line, `${functionName(holder)}: a sleep, defined here`);
    else
      report(
        'timer/inline-sleep',
        file,
        line,
        `a sleep written out inside ${functionName(holder)}`
      );
    return;
  }

  if (fn && fn.name && ts.isIdentifier(fn.name)) {
    const own = fn.name.text;
    const first = call.arguments[0];
    if (
      first &&
      ((ts.isIdentifier(first) && first.text === own) ||
        contains(first, (node) => ts.isCallExpression(node) && calleeName(node) === own))
    )
      report(
        'timer/self-rescheduling',
        file,
        line,
        `${own} schedules itself again: a loop made of timeouts`
      );
  }

  if (ts.isExpressionStatement(call.parent))
    report(
      'timer/handle-dropped',
      file,
      line,
      `setTimeout in ${functionName(fn)} whose handle is thrown away: it cannot be cancelled`
    );
  else if (!/\bclearTimeout\(/.test(fileText))
    report(
      'timer/timeout-never-cleared',
      file,
      line,
      'handle kept, but no clearTimeout in this file'
    );
}

function checkLoopSleep(sf, file, loop) {
  let slept = null;
  walkOwn(loop, (node) => {
    if (slept || !ts.isAwaitExpression(node)) return;
    const awaited = node.expression;
    if (ts.isCallExpression(awaited) && SLEEPISH.test(lastName(awaited))) slept = awaited;
    else if (
      ts.isNewExpression(awaited) &&
      calleeName(awaited) === 'Promise' &&
      contains(awaited, (inner) => ts.isCallExpression(inner) && timerKind(inner) === 'setTimeout')
    )
      slept = awaited;
  });
  if (!slept) return;
  // An inner loop's sleep is the inner loop's finding.
  const inner = enclosing(slept, isLoop);
  if (inner !== loop) return;
  report(
    'timer/sleep-in-loop',
    file,
    lineOf(sf, loop),
    `${functionName(enclosing(loop, isFunctionLike))} polls or retries by sleeping in a loop`
  );
}

function checkRace(sf, file, call) {
  if (calleeName(call) !== 'Promise.race') return;
  const fn = enclosing(call, isFunctionLike) ?? sf;
  const text = fn.getText(sf);
  if (/\bsetTimeout\(/.test(text) && !/\bclearTimeout\(/.test(text))
    report(
      'timer/race-leaves-timer',
      file,
      lineOf(sf, call),
      `Promise.race against a timeout in ${functionName(fn === sf ? null : fn)} that is never cleared: the timer outlives the winner`
    );
}

// ---------------------------------------------------------------- logic

const LOGGERS = /^(logger|log|console|this\.logger)\b/;
const FALLBACK_KINDS = new Set([
  ts.SyntaxKind.NullKeyword,
  ts.SyntaxKind.FalseKeyword,
  ts.SyntaxKind.TrueKeyword,
  ts.SyntaxKind.ArrayLiteralExpression,
  ts.SyntaxKind.ObjectLiteralExpression,
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.NumericLiteral,
]);

function checkCatch(sf, file, clause) {
  const line = lineOf(sf, clause);
  const block = clause.block;
  if (block.statements.length === 0) {
    const explained = /\/[/*]/.test(block.getFullText(sf));
    report(
      explained ? 'logic/catch-empty-explained' : 'logic/catch-empty',
      file,
      line,
      explained
        ? 'an empty catch, with a comment'
        : 'an empty catch: the failure is lost without a word'
    );
    return;
  }
  const name = clause.variableDeclaration?.name;
  const reads =
    name &&
    ts.isIdentifier(name) &&
    contains(block, (node) => ts.isIdentifier(node) && node.text === name.text);
  const rethrows = contains(block, (node) => ts.isThrowStatement(node));
  const logs = contains(
    block,
    (node) => ts.isCallExpression(node) && LOGGERS.test(calleeName(node))
  );
  if (reads || rethrows || logs) return;
  const only = block.statements.length === 1 ? block.statements[0] : null;
  const fallback =
    only &&
    ts.isReturnStatement(only) &&
    (!only.expression ||
      FALLBACK_KINDS.has(only.expression.kind) ||
      (ts.isIdentifier(only.expression) && only.expression.text === 'undefined'));
  report(
    fallback ? 'logic/catch-returns-fallback' : 'logic/catch-ignores-error',
    file,
    line,
    fallback
      ? `any failure becomes \`${only.getText(sf).replace(/\s+/g, ' ')}\`: a bug reads as "nothing there"`
      : 'the caught error is neither read, logged nor rethrown'
  );
}

function checkAwaitInLoop(sf, file, loop) {
  const hits = [];
  const body = loop.statement;
  walkOwn(body, (node) => {
    if (!ts.isAwaitExpression(node)) return;
    if (enclosing(node, isLoop) !== loop) return;
    const awaited = node.expression;
    if (!ts.isCallExpression(awaited)) return;
    const name = calleeName(awaited);
    if (SLEEPISH.test(lastName(awaited))) return;
    if (/getDataStore\(\)|(^|\.)(store|db|repo|repository)\./i.test(name) || /^fetch$/.test(name))
      hits.push(name);
  });
  if (hits.length === 0) return;
  if (ts.isForOfStatement(loop) && loop.awaitModifier) return;
  if (!(ts.isForOfStatement(loop) || ts.isForInStatement(loop) || ts.isForStatement(loop))) return;
  report(
    'logic/await-store-in-loop',
    file,
    lineOf(sf, loop),
    `one round trip per item: ${[...new Set(hits)].slice(0, 3).join(', ')}`
  );
}

function checkCall(sf, file, call, client) {
  const name = calleeName(call);
  const last = lastName(call);
  const line = lineOf(sf, call);

  if (
    last === 'forEach' ||
    last === 'map' ||
    last === 'filter' ||
    last === 'some' ||
    last === 'every'
  ) {
    const callback = call.arguments[0];
    const isAsync =
      callback &&
      isFunctionLike(callback) &&
      callback.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword);
    if (isAsync && last === 'forEach')
      report('logic/async-forEach', file, line, 'forEach does not wait for an async callback');
    if (isAsync && (last === 'filter' || last === 'some' || last === 'every'))
      report(
        'logic/async-predicate',
        file,
        line,
        `${last} with an async callback: a promise is always truthy`
      );
  }

  if (ts.isNewExpression(call)) return;

  if ((last === 'sort' || last === 'toSorted') && call.arguments.length === 0 && name.includes('.'))
    report(
      'logic/sort-without-comparator',
      file,
      line,
      `${last}() with no comparator sorts as strings`
    );

  const target = call.arguments[0];
  const ownApi =
    target &&
    (ts.isStringLiteral(target) ||
      ts.isNoSubstitutionTemplateLiteral(target) ||
      ts.isTemplateExpression(target)) &&
    /^[`'"]\//.test(target.getText(sf));
  if (name === 'fetch' && !client && !ownApi) {
    const options = call.arguments[1];
    const literal = options && ts.isObjectLiteralExpression(options);
    const hasSignal =
      literal &&
      options.properties.some(
        (p) =>
          ts.isSpreadAssignment(p) ||
          ((ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) &&
            ts.isIdentifier(p.name) &&
            p.name.text === 'signal')
      );
    if (!options || (literal && !hasSignal))
      report(
        'logic/fetch-without-deadline',
        file,
        line,
        'a server-side fetch with no signal: it can wait for ever'
      );
  }

  if (name === 'JSON.parse' && !enclosing(call, ts.isTryStatement))
    report('logic/json-parse-unguarded', file, line, 'JSON.parse outside any try');

  // `promise.then(…)` as a statement, with no rejection handler anywhere
  // in the chain.
  if (ts.isExpressionStatement(call.parent) && /(^|\.)(then|finally)$/.test(name)) {
    let handled = false;
    for (let at = call; at && ts.isCallExpression(at);) {
      const link = at.expression;
      if (!ts.isPropertyAccessExpression(link)) break;
      if (link.name.text === 'catch') handled = true;
      if (link.name.text === 'then' && at.arguments.length >= 2) handled = true;
      at = link.expression;
    }
    if (!handled)
      report(
        'logic/then-without-catch',
        file,
        line,
        'a promise chain left as a statement with no catch'
      );
  }
}

function checkModuleState(sf, file, client) {
  let ttl = false;
  const kept = [];
  for (const statement of sf.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    const isLet = !(statement.declarationList.flags & ts.NodeFlags.Const);
    for (const declaration of statement.declarationList.declarations) {
      const init = declaration.initializer;
      // `new Set([...])` is a table of constants; an empty one is filled as the process runs.
      const container =
        init &&
        ts.isNewExpression(init) &&
        (init.arguments?.length ?? 0) === 0 &&
        /^(Map|Set|WeakMap|WeakSet|Array|LRU\w*)$/.test(calleeName(init));
      if (!isLet && !container) continue;
      const name = declaration.name.getText(sf);
      if (container && /Map$/.test(calleeName(init))) kept.push(name);
      report(
        client ? 'logic/module-state-client' : 'logic/module-state-server',
        file,
        lineOf(sf, declaration),
        `${isLet ? 'let' : 'const'} ${name}${container ? ` = new ${calleeName(init)}` : ''}: state that lives as long as the process`,
        { name }
      );
    }
  }
  if (
    !client &&
    kept.length > 0 &&
    /Date\.now\(\)/.test(sf.text) &&
    /(expires|ttl|fresh|stale|cachedAt|fetchedAt)/i.test(sf.text)
  )
    ttl = true;
  if (ttl)
    report(
      'logic/hand-rolled-ttl-cache',
      file,
      1,
      `a cache with its own clock in a module (${kept.slice(0, 4).join(', ')}): per process, so replicas disagree until it expires`
    );
}

// ---------------------------------------------------------------- shape

const BRANCHES = new Set([
  ts.SyntaxKind.IfStatement,
  ts.SyntaxKind.ForStatement,
  ts.SyntaxKind.ForOfStatement,
  ts.SyntaxKind.ForInStatement,
  ts.SyntaxKind.WhileStatement,
  ts.SyntaxKind.DoStatement,
  ts.SyntaxKind.CaseClause,
  ts.SyntaxKind.CatchClause,
  ts.SyntaxKind.ConditionalExpression,
]);
const NESTS = new Set([
  ts.SyntaxKind.IfStatement,
  ts.SyntaxKind.ForStatement,
  ts.SyntaxKind.ForOfStatement,
  ts.SyntaxKind.ForInStatement,
  ts.SyntaxKind.WhileStatement,
  ts.SyntaxKind.DoStatement,
  ts.SyntaxKind.SwitchStatement,
  ts.SyntaxKind.TryStatement,
]);

function measure(fn) {
  let complexity = 1;
  let deepest = 0;
  (function step(node, depth) {
    ts.forEachChild(node, (child) => {
      if (isFunctionLike(child)) return;
      if (BRANCHES.has(child.kind)) complexity += 1;
      if (
        ts.isBinaryExpression(child) &&
        (child.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
          child.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
          child.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
      )
        complexity += 1;
      // `else if` is the same level as its `if`, not one deeper.
      const elseIf =
        ts.isIfStatement(child) && ts.isIfStatement(node) && node.elseStatement === child;
      const next = NESTS.has(child.kind) && !elseIf ? depth + 1 : depth;
      if (next > deepest) deepest = next;
      step(child, next);
    });
  })(fn, 0);
  return { complexity, deepest };
}

// --------------------------------------------------------------- clones

const functionClones = new Map(); // exact hash → members
const shapeClones = new Map(); // shape hash → members
const windows = new Map(); // hash of a run of statements → places
const idioms = new Map(); // shape of a small expression → places
const namedHere = new Map(); // helper name → files defining it at the top level

const CONVENTIONAL = new Set([
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
  'generateMetadata',
  'generateStaticParams',
  'Page',
  'Layout',
  'Loading',
  'reducer',
  'init',
  'main',
  'register',
  'handler',
  'run',
  'start',
  'stop',
]);

function push(map, key, value) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

function recordFunction(sf, file, fn) {
  if (!fn.body || !ts.isBlock(fn.body)) return;
  const tokens = tokensOf(sf, fn.body);
  const member = {
    file,
    line: lineOf(sf, fn),
    end: endLineOf(sf, fn),
    name: functionName(fn),
    tokens: tokens.count,
  };
  if (tokens.count >= LIMITS.cloneTokens) push(functionClones, hash(tokens.exact), member);
  if (tokens.count >= LIMITS.shapeCloneTokens)
    push(shapeClones, hash(tokens.shape), { ...member, exact: hash(tokens.exact) });
}

function recordWindows(sf, file, statements) {
  const size = LIMITS.windowStatements;
  if (statements.length < size) return;
  const each = statements.map((statement) =>
    ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)
      ? null
      : tokensOf(sf, statement)
  );
  for (let at = 0; at + size <= statements.length; at += 1) {
    const run = each.slice(at, at + size);
    if (run.some((tokens) => tokens === null)) continue;
    const count = run.reduce((sum, tokens) => sum + tokens.count, 0);
    if (count < LIMITS.windowTokens) continue;
    push(windows, hash(run.map((tokens) => tokens.exact).join(' ; ')), {
      file,
      line: lineOf(sf, statements[at]),
      end: endLineOf(sf, statements[at + size - 1]),
      tokens: count,
      text: sf.text.slice(statements[at].getStart(sf), statements[at + size - 1].getEnd()),
    });
  }
}

function recordIdiom(sf, file, node) {
  // The outermost expression of its kind only: `a ? b : c` once, not again
  // for each piece of it.
  if (ts.isExpressionStatement(node.parent) && ts.isCallExpression(node)) return;
  const tokens = tokensOf(sf, node);
  if (tokens.count < LIMITS.idiomTokens[0] || tokens.count > LIMITS.idiomTokens[1]) return;
  push(idioms, tokens.shape, {
    file,
    line: lineOf(sf, node),
    text: node.getText(sf).replace(/\s+/g, ' '),
  });
}

// --------------------------------------------------------------- imports

const packageEntries = new Map(); // "@renkei/db" → "packages/db"
for (const dir of execFileSync(
  'git',
  ['ls-files', '--', 'apps/*/package.json', 'packages/*/package.json'],
  {
    cwd: ROOT,
    encoding: 'utf8',
  }
)
  .split('\n')
  .filter(Boolean)) {
  const manifest = JSON.parse(readFileSync(path.join(ROOT, dir), 'utf8'));
  if (manifest.name) packageEntries.set(manifest.name, path.dirname(dir));
}

function firstExisting(base) {
  const stem = base.replace(/\.(js|mjs|jsx)$/, '');
  for (const candidate of [
    base,
    `${stem}.ts`,
    `${stem}.tsx`,
    `${stem}/index.ts`,
    `${stem}/index.tsx`,
  ])
    if (fileSet.has(candidate)) return candidate;
  return null;
}

function resolveImport(file, specifier) {
  if (specifier.startsWith('.'))
    return firstExisting(
      path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier))
    );
  if (specifier.startsWith('@/')) return firstExisting(`${unitOf(file)}/${specifier.slice(2)}`);
  if (specifier.startsWith('@renkei/')) {
    const [scope, name, ...rest] = specifier.split('/');
    const dir = packageEntries.get(`${scope}/${name}`);
    if (!dir) return null;
    return firstExisting(rest.length ? `${dir}/src/${rest.join('/')}` : `${dir}/src/index`);
  }
  return null;
}

const graph = new Map(); // file → Set of files it needs at run time
const fanIn = new Map();

function recordImports(sf, file) {
  const needs = new Set();
  for (const statement of sf.statements) {
    if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue;
    if (!statement.moduleSpecifier || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const specifier = statement.moduleSpecifier.text;
    const clause = ts.isImportDeclaration(statement) ? statement.importClause : null;
    const typeOnly =
      (clause && clause.isTypeOnly) ||
      (ts.isExportDeclaration(statement) && statement.isTypeOnly) ||
      (clause &&
        !clause.name &&
        clause.namedBindings &&
        ts.isNamedImports(clause.namedBindings) &&
        clause.namedBindings.elements.length > 0 &&
        clause.namedBindings.elements.every((element) => element.isTypeOnly));
    const target = resolveImport(file, specifier);

    if (/^@renkei\/[^/]+\/src\//.test(specifier))
      report(
        'shape/deep-import',
        file,
        lineOf(sf, statement),
        `${specifier} reaches past the package's entry`
      );
    if (target && unitOf(target) !== unitOf(file)) {
      const from = unitOf(file);
      const to = unitOf(target);
      if (to.startsWith('apps/') && !typeOnly)
        report(
          from.startsWith('packages/') ? 'shape/package-imports-app' : 'shape/app-imports-app',
          file,
          lineOf(sf, statement),
          `${from} takes code from ${to} (${specifier})`
        );
      if (specifier.startsWith('.'))
        report(
          'shape/relative-across-packages',
          file,
          lineOf(sf, statement),
          `${specifier} leaves ${from} for ${to} by path`
        );
    }
    if (!target || typeOnly) continue;
    needs.add(target);
    fanIn.set(target, (fanIn.get(target) ?? 0) + 1);
  }
  graph.set(file, needs);
}

/** Tarjan's strongly connected components, iteratively; cycles are those of two or more. */
function cycles(edges) {
  const index = new Map();
  const low = new Map();
  const on = new Set();
  const stack = [];
  const found = [];
  let next = 0;
  for (const root of [...edges.keys()].sort()) {
    if (index.has(root)) continue;
    const work = [[root, [...(edges.get(root) ?? [])].sort(), 0]];
    index.set(root, next);
    low.set(root, next);
    next += 1;
    stack.push(root);
    on.add(root);
    while (work.length) {
      const frame = work[work.length - 1];
      const [node, targets] = frame;
      if (frame[2] < targets.length) {
        const target = targets[frame[2]];
        frame[2] += 1;
        if (!index.has(target)) {
          index.set(target, next);
          low.set(target, next);
          next += 1;
          stack.push(target);
          on.add(target);
          work.push([target, [...(edges.get(target) ?? [])].sort(), 0]);
        } else if (on.has(target)) low.set(node, Math.min(low.get(node), index.get(target)));
      } else {
        work.pop();
        if (work.length) {
          const parent = work[work.length - 1][0];
          low.set(parent, Math.min(low.get(parent), low.get(node)));
        }
        if (low.get(node) === index.get(node)) {
          const members = [];
          for (;;) {
            const member = stack.pop();
            on.delete(member);
            members.push(member);
            if (member === node) break;
          }
          if (members.length > 1) found.push(members.sort());
        }
      }
    }
  }
  return found.sort((a, b) => b.length - a.length || a[0].localeCompare(b[0]));
}

// ------------------------------------------------------------- the pass

const envReads = new Map(); // variable → Set of files
const totals = { files: files.length, lines: 0, functions: 0 };
const markers = {
  'eslint-disable': 0,
  '@ts-expect-error': 0,
  '@ts-ignore': 0,
  TODO: 0,
  FIXME: 0,
  HACK: 0,
};

for (const file of files) {
  const text = readFileSync(path.join(ROOT, file), 'utf8');
  const sf = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );
  const lines = sf.getLineAndCharacterOfPosition(text.length).line + 1;
  const client = isClientFile(sf);
  totals.lines += lines;

  for (const marker of Object.keys(markers)) {
    const seen = text.match(
      new RegExp(marker === 'eslint-disable' ? 'eslint-disable' : `${marker}\\b`, 'g')
    );
    if (seen) markers[marker] += seen.length;
  }

  if (lines > LIMITS.fileLines)
    report('shape/large-file', file, 1, `${lines} lines`, { size: lines });

  recordImports(sf, file);
  recordWindows(sf, file, sf.statements);
  checkModuleState(sf, file, client);

  for (const statement of sf.statements) {
    let name = null;
    if (ts.isFunctionDeclaration(statement) && statement.name) name = statement.name.text;
    else if (ts.isVariableStatement(statement)) {
      const only = statement.declarationList.declarations;
      if (
        only.length === 1 &&
        ts.isIdentifier(only[0].name) &&
        only[0].initializer &&
        isFunctionLike(only[0].initializer)
      )
        name = only[0].name.text;
    }
    if (name && !CONVENTIONAL.has(name)) push(namedHere, name, file);
  }

  let useState = 0;
  let useEffect = 0;

  (function visit(node) {
    if (isFunctionLike(node)) {
      totals.functions += 1;
      recordFunction(sf, file, node);
      const span = endLineOf(sf, node) - lineOf(sf, node) + 1;
      const { complexity, deepest } = measure(node);
      const name = functionName(node);
      const line = lineOf(sf, node);
      if (span > LIMITS.functionLines)
        report('shape/long-function', file, line, `${name}: ${span} lines`, { size: span });
      if (complexity > LIMITS.complexity)
        report('shape/complex-function', file, line, `${name}: ${complexity} branches`, {
          size: complexity,
        });
      if (deepest > LIMITS.depth)
        report('shape/deep-nesting', file, line, `${name}: nested ${deepest} deep`, {
          size: deepest,
        });
      if (node.parameters.length > LIMITS.params)
        report(
          'shape/many-parameters',
          file,
          line,
          `${name}: ${node.parameters.length} positional parameters`,
          { size: node.parameters.length }
        );
    }
    if (ts.isBlock(node) || ts.isCaseClause(node)) recordWindows(sf, file, node.statements);
    if (isLoop(node)) {
      checkLoopSleep(sf, file, node);
      checkAwaitInLoop(sf, file, node);
    }
    if (ts.isCatchClause(node)) checkCatch(sf, file, node);
    if (ts.isConditionalExpression(node) && !ts.isConditionalExpression(node.parent))
      recordIdiom(sf, file, node);
    if (ts.isNewExpression(node)) {
      const executor = node.arguments?.[0];
      if (
        calleeName(node) === 'Promise' &&
        executor &&
        isFunctionLike(executor) &&
        executor.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)
      )
        report(
          'logic/async-promise-executor',
          file,
          lineOf(sf, node),
          'new Promise(async …): a throw inside is never a rejection'
        );
    }
    if (ts.isCallExpression(node)) {
      const kind = timerKind(node);
      if (kind) checkTimer(sf, file, node, kind, text);
      checkRace(sf, file, node);
      checkCall(sf, file, node, client);
      if (!ts.isCallExpression(node.parent) && !ts.isPropertyAccessExpression(node.parent))
        recordIdiom(sf, file, node);
      const last = lastName(node);
      if (last === 'useState' || last === 'useReducer') useState += last === 'useState' ? 1 : 0;
      if (last === 'useEffect' || last === 'useLayoutEffect') useEffect += 1;
      if (calleeName(node) === 'AbortSignal.timeout')
        report('timer/abort-signal-timeout', file, lineOf(sf, node), node.getText(sf));
    }
    if (ts.isVoidExpression(node) && ts.isCallExpression(node.expression))
      report(
        'logic/void-fire-and-forget',
        file,
        lineOf(sf, node),
        `void ${calleeName(node.expression)}(…): started and not waited for`
      );
    if (
      ts.isBinaryExpression(node) &&
      (node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsToken ||
        node.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsToken) &&
      node.right.kind !== ts.SyntaxKind.NullKeyword &&
      node.left.kind !== ts.SyntaxKind.NullKeyword &&
      !(ts.isIdentifier(node.right) && node.right.text === 'undefined')
    )
      report('logic/loose-equality', file, lineOf(sf, node), node.getText(sf).slice(0, 80));
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'env' &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === 'process'
    ) {
      const seen = envReads.get(node.name.text) ?? new Set();
      seen.add(file);
      envReads.set(node.name.text, seen);
    }
    ts.forEachChild(node, visit);
  })(sf);

  if (file.endsWith('.tsx')) {
    const base = file.replace(/\.tsx$/, '');
    const hasModel = fileSet.has(`${base}.model.ts`);
    if (useState >= LIMITS.useState && !hasModel)
      report(
        'shape/component-rules-inline',
        file,
        1,
        `${useState} useState and no ${path.posix.basename(base)}.model.ts beside it`,
        { size: useState }
      );
    if (useEffect >= LIMITS.useEffect)
      report('shape/many-effects', file, 1, `${useEffect} effects in one file`, {
        size: useEffect,
      });
  }
}

// ----------------------------------------------------------- aggregation

/** Groups largest first, dropping a group whose every place sits inside one already kept. */
function distinct(groups) {
  const kept = [];
  const covered = new Map(); // file → [start, end][]
  const inside = (place) =>
    (covered.get(place.file) ?? []).some(([start, end]) => place.line >= start && place.end <= end);
  for (const group of groups) {
    if (group.places.every(inside)) continue;
    kept.push(group);
    for (const place of group.places) push(covered, place.file, [place.line, place.end]);
  }
  return kept;
}

const byPlace = (a, b) => a.file.localeCompare(b.file) || a.line - b.line;

const exactGroups = distinct(
  [...functionClones.entries()]
    .filter(([, places]) => places.length > 1)
    .map(([id, places]) => ({ id, tokens: places[0].tokens, places: places.sort(byPlace) }))
    .sort(
      (a, b) => b.tokens * b.places.length - a.tokens * a.places.length || a.id.localeCompare(b.id)
    )
);

const shapeGroups = distinct(
  [...shapeClones.entries()]
    .filter(
      ([, places]) => places.length > 1 && new Set(places.map((place) => place.exact)).size > 1
    )
    .map(([id, places]) => ({ id, tokens: places[0].tokens, places: places.sort(byPlace) }))
    .sort(
      (a, b) => b.tokens * b.places.length - a.tokens * a.places.length || a.id.localeCompare(b.id)
    )
);

const windowGroups = distinct(
  [...windows.entries()]
    .filter(([, places]) => new Set(places.map((place) => place.file)).size >= LIMITS.windowFiles)
    .map(([id, places]) => ({
      id,
      tokens: places[0].tokens,
      text: places[0].text,
      places: places.sort(byPlace),
    }))
    .sort(
      (a, b) => b.tokens * b.places.length - a.tokens * a.places.length || a.id.localeCompare(b.id)
    )
);

const idiomGroups = [...idioms.entries()]
  .filter(([, places]) => places.length >= LIMITS.idiomCount)
  .map(([shape, places]) => {
    const spellings = new Map();
    for (const place of places) spellings.set(place.text, (spellings.get(place.text) ?? 0) + 1);
    const [example] = [...spellings.entries()].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
    )[0];
    return {
      shape,
      count: places.length,
      files: new Set(places.map((place) => place.file)).size,
      spellings: spellings.size,
      example,
      places: places.sort(byPlace),
    };
  })
  // One spelling in many files is a helper waiting to be written; many
  // spellings of one shape is only how the language reads.
  .filter((group) => group.spellings <= Math.max(3, group.count / 4))
  .sort((a, b) => b.count - a.count || a.shape.localeCompare(b.shape));

const sameName = [...namedHere.entries()]
  .map(([name, where]) => ({ name, files: [...new Set(where)].sort() }))
  .filter((entry) => entry.files.length >= LIMITS.sameNameFiles)
  .sort((a, b) => b.files.length - a.files.length || a.name.localeCompare(b.name));

const fileCycles = cycles(graph);

const unitGraph = new Map();
for (const [file, needs] of graph)
  for (const target of needs) {
    if (unitOf(file) === unitOf(target)) continue;
    const set = unitGraph.get(unitOf(file)) ?? new Set();
    set.add(unitOf(target));
    unitGraph.set(unitOf(file), set);
  }
const unitCycles = cycles(unitGraph);

const env = [...envReads.entries()]
  .map(([name, where]) => ({ name, files: [...where].sort() }))
  .sort((a, b) => b.files.length - a.files.length || a.name.localeCompare(b.name));

findings.sort((a, b) => a.check.localeCompare(b.check) || byPlace(a, b));

// ---------------------------------------------------------------- output

const counts = {};
for (const finding of findings) counts[finding.check] = (counts[finding.check] ?? 0) + 1;

function byUnit(check) {
  const tally = {};
  for (const finding of findings) {
    if (finding.check !== check) continue;
    tally[unitOf(finding.file)] = (tally[unitOf(finding.file)] ?? 0) + 1;
  }
  return Object.entries(tally).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

const strip = (group) => ({
  ...group,
  places: group.places.map(({ text: _text, exact: _exact, ...place }) => place),
});

const result = {
  totals,
  limits: LIMITS,
  counts,
  markers,
  timers: {
    setTimeout: timerTally.setTimeout,
    setInterval: timerTally.setInterval,
    literalDelays: [...timerTally.literalDelays.entries()].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
    ),
  },
  findings,
  clones: {
    sameBody: exactGroups.map(strip),
    sameShape: shapeGroups.map(strip),
    statementRuns: windowGroups.map(strip),
    idioms: idiomGroups.map(({ places, ...group }) => ({
      ...group,
      places: places.map(({ text: _text, ...place }) => place),
    })),
    sameName,
  },
  imports: {
    fileCycles,
    unitCycles,
    fanIn: [...fanIn.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 40),
    fanOut: [...graph.entries()]
      .map(([file, needs]) => [file, needs.size])
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 40),
  },
  env,
};

mkdirSync(OUT, { recursive: true });
writeFileSync(path.join(OUT, 'findings.json'), `${JSON.stringify(result, null, 1)}\n`);

const md = [];
const say = (line = '') => md.push(line);
const top = (list, n) => list.slice(0, n);
const at = (place) => `${place.file}:${place.line}`;

say('# Audit');
say();
say(
  `${totals.files} files, ${totals.lines} lines, ${totals.functions} functions (tests, e2e and scripts left out).`
);
say();
say('## Counts');
say();
say('| check | findings |');
say('| --- | ---: |');
for (const [check, count] of Object.entries(counts).sort((a, b) => a[0].localeCompare(b[0])))
  say(`| ${check} | ${count} |`);
say();
say(
  `Markers: ${Object.entries(markers)
    .map(([name, count]) => `${name} ${count}`)
    .join(', ')}.`
);
say();

say('## Timers');
say();
say(`${timerTally.setTimeout} setTimeout and ${timerTally.setInterval} setInterval calls.`);
say();
say(
  `Delays written as bare numbers: ${top(result.timers.literalDelays, 25)
    .map(([text, count]) => `\`${text}\`×${count}`)
    .join(', ')}.`
);
say();
for (const check of Object.keys(counts).filter(
  (name) => name.startsWith('timer/') && name !== 'timer/literal-delay'
)) {
  say(`### ${check} (${counts[check]})`);
  say();
  say(
    byUnit(check)
      .map(([unit, count]) => `${unit} ${count}`)
      .join(', ')
  );
  say();
  for (const finding of top(
    findings.filter((f) => f.check === check),
    400
  ))
    say(`- ${at(finding)} — ${finding.detail}`);
  say();
}

say('## Logic');
say();
const LISTED = 60;
for (const check of Object.keys(counts).filter((name) => name.startsWith('logic/'))) {
  say(`### ${check} (${counts[check]})`);
  say();
  say(
    byUnit(check)
      .map(([unit, count]) => `${unit} ${count}`)
      .join(', ')
  );
  say();
  const listed = findings.filter((f) => f.check === check);
  for (const finding of top(listed, LISTED)) say(`- ${at(finding)} — ${finding.detail}`);
  if (listed.length > LISTED) say(`- … ${listed.length - LISTED} more in findings.json`);
  say();
}

say('## Clones');
say();
say(`### Functions with the same body (${exactGroups.length} groups)`);
say();
for (const group of top(exactGroups, 60)) {
  say(
    `- ${group.tokens} tokens × ${group.places.length}: ${group.places.map((place) => `\`${place.name}\` ${at(place)}`).join('; ')}`
  );
}
say();
say(`### Functions with the same shape, names aside (${shapeGroups.length} groups)`);
say();
for (const group of top(shapeGroups, 40)) {
  say(
    `- ${group.tokens} tokens × ${group.places.length}: ${top(group.places, 6)
      .map((place) => `\`${place.name}\` ${at(place)}`)
      .join('; ')}${group.places.length > 6 ? '; …' : ''}`
  );
}
say();
say(
  `### Runs of ${LIMITS.windowStatements} statements repeated in ${LIMITS.windowFiles}+ files (${windowGroups.length} groups)`
);
say();
for (const group of top(windowGroups, 40)) {
  say(
    `- ×${group.places.length} in ${new Set(group.places.map((place) => place.file)).size} files, first at ${at(group.places[0])}:`
  );
  say();
  say('  ```ts');
  for (const line of group.text.split('\n').slice(0, 14)) say(`  ${line}`);
  say('  ```');
  say(
    `  also: ${top(group.places.slice(1), 8).map(at).join(', ')}${group.places.length > 9 ? ', …' : ''}`
  );
  say();
}
say(`### Expressions written out ${LIMITS.idiomCount}+ times (${idiomGroups.length})`);
say();
for (const group of top(idiomGroups, 50))
  say(`- ×${group.count} in ${group.files} files: \`${group.example.slice(0, 140)}\``);
say();
say(`### One helper name, defined in ${LIMITS.sameNameFiles}+ files (${sameName.length})`);
say();
for (const entry of top(sameName, 80))
  say(
    `- \`${entry.name}\` × ${entry.files.length}: ${top(entry.files, 6).join(', ')}${entry.files.length > 6 ? ', …' : ''}`
  );
say();

say('## Shape');
say();
for (const check of Object.keys(counts).filter((name) => name.startsWith('shape/'))) {
  say(`### ${check} (${counts[check]})`);
  say();
  say(
    byUnit(check)
      .map(([unit, count]) => `${unit} ${count}`)
      .join(', ')
  );
  say();
  const listed = findings
    .filter((f) => f.check === check)
    .sort((a, b) => (b.size ?? 0) - (a.size ?? 0) || byPlace(a, b));
  for (const finding of top(listed, 40)) say(`- ${at(finding)} — ${finding.detail}`);
  if (listed.length > 40) say(`- … ${listed.length - 40} more in findings.json`);
  say();
}
say(`### Import cycles between files (${fileCycles.length})`);
say();
for (const members of top(fileCycles, 40))
  say(`- ${members.length} files: ${top(members, 8).join(', ')}${members.length > 8 ? ', …' : ''}`);
say();
say(`### Import cycles between packages (${unitCycles.length})`);
say();
for (const members of unitCycles) say(`- ${members.join(' ↔ ')}`);
say();
say('### Most imported files');
say();
for (const [file, count] of top(result.imports.fanIn, 20)) say(`- ${count} ← ${file}`);
say();
say('### Files importing the most');
say();
for (const [file, count] of top(result.imports.fanOut, 20)) say(`- ${count} → ${file}`);
say();
say(`### Environment variables (${env.length} names; those read in 4+ files)`);
say();
for (const entry of env.filter((item) => item.files.length >= 4))
  say(
    `- \`${entry.name}\` in ${entry.files.length} files: ${top(entry.files, 5).join(', ')}${entry.files.length > 5 ? ', …' : ''}`
  );
say();

writeFileSync(path.join(OUT, 'report.md'), `${md.join('\n')}\n`);

console.log(
  `${findings.length} findings in ${Object.keys(counts).length} checks → ${path.relative(ROOT, OUT) || '.'}/report.md`
);
