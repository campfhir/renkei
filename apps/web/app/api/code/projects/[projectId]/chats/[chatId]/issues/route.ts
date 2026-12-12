/**
 * Issue cards for a chat's most recent pull request — a Jira issue and
 * a GitHub issue, guessed from the PR's title (or the project's branch,
 * lib/code/issue-refs.ts's detectIssueRefs) and fetched live, with the
 * signed-in person's own grant on each connector. Either — or both —
 * comes back null on no usable token, an API failure, or simply no
 * match: never an error the UI has to render, per the "hide the
 * component" requirement this feature started from.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { ATLASSIAN } from '@renkei/provider-grants';
import { ATLASSIAN_GATEWAY } from '@renkei/connector-atlassian';
import { jsonError } from '@/lib/chat/route-support';
import { codeProjectContext } from '@/lib/code/route-access';
import { resolveChatAccess } from '@/lib/chat/access';
import { listMessages, toMessageView } from '@/lib/chat/messages';
import { latestPrInTranscript } from '@/lib/code/chat-commits';
import { detectIssueRefs } from '@/lib/code/issue-refs';
import { getOrigin } from '@/lib/get-origin';
import { resolveAtlassianUserAccess } from '@/lib/atlassian-user-access';
import { jiraFetch } from '@/lib/mcp-tools/common';
import { githubAuthOf } from '@/lib/code/github-browse';
import { ghJson, rec, str } from '@/lib/mcp-tools/github/client';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';

interface JiraCard {
  key: string;
  title: string;
  status: string;
  url: string;
}

interface GitHubIssueCard {
  number: number;
  title: string;
  state: string;
  url: string;
}

async function lookupJira(subject: string, key: string): Promise<JiraCard | null> {
  const access = await resolveAtlassianUserAccess(subject, ATLASSIAN);
  if (typeof access === 'string') return null;
  try {
    const response = await jiraFetch(
      `${ATLASSIAN_GATEWAY}/jira/${access.cloudId}/rest/api/3/issue/${encodeURIComponent(key)}?fields=summary,status`,
      access.auth
    );
    if (!response.ok) return null;
    const body: unknown = await response.json().catch(() => null);
    const fields = rec(rec(body).fields);
    return {
      key,
      title: str(fields.summary),
      status: str(rec(fields.status).name),
      url: `https://${access.cloudId}.atlassian.net/browse/${key}`,
    };
  } catch (error) {
    logger.warn(
      '{actor} opened a code chat whose pull request names Jira issue {key}, but Jira could not be asked about it; no issue card is shown: {error}',
      {
        component: 'api/code/projects/chats/issues',
        ...(await whoIs(subject)),
        key,
        error: error instanceof Error ? error.message : String(error),
      }
    );
    return null;
  }
}

async function lookupGitHubIssue(
  subject: string,
  origin: string,
  fullName: string,
  number: number
): Promise<GitHubIssueCard | null> {
  const [owner, repo] = fullName.split('/');
  if (!owner || !repo) return null;
  const auth = githubAuthOf({ subject, origin });
  const result = await ghJson(
    auth,
    ['repository'],
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${number}`
  );
  if (!result.ok) return null;
  const issue = rec(result.body);
  if (!str(issue.title)) return null;
  return {
    number,
    title: str(issue.title),
    state: str(issue.state),
    url: `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${number}`,
  };
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string; chatId: string }> }
): Promise<Response> {
  const { projectId, chatId } = await params;
  const ready = await codeProjectContext(request, projectId);
  if (!ready.ok) return ready.response;
  const { session, project } = ready.context;
  const chatAccess = await resolveChatAccess(session.subject, chatId);
  if (!chatAccess) return jsonError(404, 'not-found', 'No such chat');

  const rows = await listMessages(chatId, chatAccess.cipher);
  const pullRequest = latestPrInTranscript(rows.map(toMessageView));
  const refs = detectIssueRefs({
    branch: project.repo!.branch,
    prTitle: pullRequest?.title ?? null,
    prNumber: pullRequest?.number ?? null,
  });

  const origin = await getOrigin(request);
  const originVal = origin.ok ? origin.val : '';
  const [jira, github] = await Promise.all([
    refs.jiraKey ? lookupJira(session.subject, refs.jiraKey) : null,
    refs.githubIssueNumber && project.repo!.provider === 'github'
      ? lookupGitHubIssue(
          session.subject,
          originVal,
          project.repo!.fullName,
          refs.githubIssueNumber
        )
      : null,
  ]);

  return NextResponse.json({ jira, github });
}
