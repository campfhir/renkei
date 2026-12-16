/**
 * why: a model opens a group and writes `ORDER BY` while still inside it. Jira
 * answers, as seen in an agent run:
 *
 *   Jira API 400: Error in the JQL Query: Expecting ')' but got 'ORDER'.
 *   (line 1, character 67)
 *
 * A character offset and a token are almost useless to a caller holding the
 * query as one long string, so the model retries with the same shape, or gives
 * up and reports failure to the person waiting.
 *
 * invariant: the query is never repaired. A `)` before `ORDER BY` is the likely
 * intent but not the only one (`a AND (b OR c` could have wanted the group to
 * close later), and a search that silently answers a different question than
 * the one asked is far worse than one that fails. The caller is told what is
 * wrong and resubmits.
 *
 * vendor: JQL string literals may contain parentheses, and both `'` and `"`
 * quote them, with backslash escapes. A count over the raw text would report
 * `summary ~ "fix (urgent)"` as unbalanced.
 */

export interface JqlProblem {
  message: string;
  /** invariant: set only when the fix is unambiguous. */
  suggestion?: string;
}

interface Scan {
  /**
   * invariant: depth at the end of the string; negative means a `)` with no
   * opener.
   */
  depth: number;

  closedTooMany: boolean;

  orderByInsideAt: number | null;

  orderByAt: number | null;
}

/**
 * why: deliberately not a JQL parser. It recognises the two structural mistakes
 * worth pre-empting and is blind to everything else, so a valid query it does
 * not understand still reaches Jira untouched.
 */
function scan(jql: string): Scan {
  const result: Scan = {
    depth: 0,
    closedTooMany: false,
    orderByInsideAt: null,
    orderByAt: null,
  };
  let quote: '"' | "'" | null = null;

  for (let index = 0; index < jql.length; index += 1) {
    const char = jql[index];

    if (quote) {
      // vendor: a backslash escapes the next character, including the closing
      // quote.
      if (char === '\\') {
        index += 1;
        continue;
      }
      if (char === quote) quote = null;
      continue;
    }

    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '(') {
      result.depth += 1;
      continue;
    }
    if (char === ')') {
      if (result.depth === 0) result.closedTooMany = true;
      else result.depth -= 1;
      continue;
    }
    // why: only the first ORDER BY matters: a second is a different error and
    // Jira can own it.
    if ((char === 'o' || char === 'O') && result.orderByAt === null) {
      const ahead = jql.slice(index, index + 8);
      const before = index === 0 ? ' ' : jql[index - 1];
      if (/^order\s+by/i.test(ahead) && /[\s)]/.test(before)) {
        result.orderByAt = index;
        if (result.depth > 0) result.orderByInsideAt = index;
      }
    }
  }

  return result;
}

/**
 * invariant: null is not a claim that the query is valid, only that it carries
 * neither of the two mistakes this catches. Everything else is still Jira's to
 * judge.
 */
export function checkJql(jql: string): JqlProblem | null {
  const trimmed = jql.trim();
  if (!trimmed) return { message: 'The JQL query is empty.' };

  const result = scan(trimmed);

  if (result.closedTooMany) {
    return {
      message:
        'This JQL has a ")" that closes a group which was never opened. ' +
        'Check the parentheses and send the query again.',
    };
  }

  if (result.depth > 0) {
    const missing = result.depth;
    const plural = missing === 1 ? '' : 's';
    // why: spelled out because it is both the most common mistake and the one
    // whose fix is not obvious from Jira's message.
    if (result.orderByInsideAt !== null) {
      const head = trimmed.slice(0, result.orderByInsideAt).trimEnd();
      const tail = trimmed.slice(result.orderByInsideAt);
      return {
        message:
          `This JQL never closes ${missing} open group${plural}, and its ORDER BY sits inside one. ` +
          'ORDER BY has to come after every parenthesis has been closed, at the very end of the ' +
          'query. Check that the suggested form asks what you meant, then send it again.',
        suggestion: `${head}${')'.repeat(missing)} ${tail}`,
      };
    }
    return {
      message:
        `This JQL never closes ${missing} open group${plural} — count the "(" against the ")". ` +
        'Fix the parentheses and send the query again.',
      suggestion: `${trimmed}${')'.repeat(missing)}`,
    };
  }

  // vendor: balanced overall, but ORDER BY written inside a group that later
  // closed, `(a OR b ORDER BY x)`, is nonsense to Jira too.
  if (result.orderByInsideAt !== null) {
    return {
      message:
        'This JQL puts ORDER BY inside parentheses. ORDER BY belongs at the very end of the ' +
        'query, outside every group. Move it there and send the query again.',
    };
  }

  return null;
}

export function describeJqlProblem(problem: JqlProblem): string {
  return problem.suggestion
    ? `${problem.message}\n\nDid you mean:\n${problem.suggestion}`
    : problem.message;
}

/**
 * why: states the ORDER BY rule outright: getting it right the first time is
 * cheaper than any error message, however good.
 */
export const JQL_PARAMETER_DESCRIPTION =
  'JQL query, e.g. "project = SCRUM AND status != Done ORDER BY updated DESC". ' +
  'Every "(" must be closed, and ORDER BY goes at the very end, outside all parentheses — ' +
  'write `project = X AND (a OR b) ORDER BY created DESC`, never `(a OR b ORDER BY created)`.';
