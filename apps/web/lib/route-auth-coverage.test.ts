/**
 * DENY BY DEFAULT for the whole HTTP surface.
 *
 * The App Router gives us no framework hook that forces a route to be
 * authenticated, and Next's own guidance rules out the two places one
 * instinctively reaches for: a layout check does not re-run on client-side
 * navigation (partial rendering), and the proxy runs before the database the
 * session cookie resolves against. So the guard lives per route — which means the only thing standing between us and a
 * forgotten check is this test.
 *
 * The tenant layout (app/(app)/layout.tsx) ALSO redirects a signed-out
 * visitor, but that is for the first byte, not for security: it stops the
 * shell streaming before a page's guard fires. It never sees a client-side
 * navigation, so it excuses no page from the rule below.
 *
 * The rule: every `page.tsx` and every `route.ts` must either reference a
 * SESSION guard, or be named below with the mechanism that protects it
 * instead. A new file that does neither fails this test. Adding an entry is
 * deliberately a code review event: you are writing down, in one line, why
 * this path may be reached without a session.
 *
 * What this test does NOT do is verify the mechanism works — `verifyZoomSignature`
 * being imported is not proof it is called correctly. It proves only that
 * someone made a decision here, and that nobody added a route without making
 * one. The mechanisms themselves are tested by their own suites.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { PERMISSION_OF_SEGMENT, permissionOfPath } from './permissions';

const APP_DIR = join(__dirname, '..', 'app');

/**
 * Symbols that resolve a signed-in user's session. The default expectation.
 * `chatRequestContext` (lib/chat/route-support.ts) is the chat routes' one
 * wrapper around getSessionFromRequest — the same decision, made once.
 */
const SESSION_GUARDS = [
  'checkAccess',
  // lib/access.ts: the session of someone who holds every permission named.
  'requirePermissions',
  // lib/admin-roles-route.ts: requirePermissions(['organization.manage']) on a recent sign-in.
  'administratorChanging',
  // lib/sign-in/methods-route.ts: the signed-in person, on a recent sign-in.
  'personChangingSignIn',
  'getSessionFromCookies',
  'getSessionFromRequest',
  'chatRequestContext',
  // lib/code/route-access.ts: chatRequestContext plus the space's access, for the code pane's routes.
  'codeSpaceContext',
  // lib/code/pipelines-access.ts: codeProjectContext plus the Bitbucket grant, for a project's Pipelines routes.
  'pipelinesSpaceContext',
  // lib/ci/pipeline-builder-access.ts: codeSpaceContext plus the host and, for a write, the editor role.
  'builderContext',
  // lib/ci/pipeline-builder-access.ts: builderContext for one branch's pipeline, the branch assigned to an environment.
  'branchContext',
  // lib/projects/route-support.ts: chatRequestContext plus the caller's role on the project.
  'projectRequest',
  // lib/teams/route-support.ts: getSessionFromRequest for the teams routes; what the caller's
  // standing on the team allows is checked with each call (lib/teams/service.ts).
  'signedIn',
  // lib/code/local/pane-route.ts: chatRequestContext for a local chat's code pane; the chat's
  // ownership is checked with each call (lib/code/local/pane.ts).
  'paneRequest',
];

/**
 * Reachable without a session, but NOT unauthenticated: each carries its own
 * credential. The note names the mechanism a reviewer should go verify.
 */
const NON_SESSION_AUTH: Record<string, string> = {
  'api/auth/oidc/callback/route.ts': 'single-use OIDC state row; mints the session itself',
  'api/auth/sign-in/[provider]/callback/route.ts':
    'single-use state row of a sign-in through Microsoft, Google or GitHub; mints the session ' +
    'itself, and only for an account a login row gives to a person',
  'api/logs/route.ts': 'LOG_SHIP_API_KEY bearer gate inside lib/log-ingest',
  'api/logs/register/route.ts': 'same LOG_SHIP_API_KEY bearer gate (trust on first use)',
  'api/mcp/[transport]/route.ts': 'MCP access-token bearer (resolveAccessToken)',
  'api/agents/draft/[draftId]/run/route.ts':
    'agent-worker bearer (resolveAccessToken, application "bot"); the token names the ' +
    'subject the draft is built for, and the row is read under that subject',
  'api/agents/optimize/[optimizationId]/run/route.ts':
    'agent-worker bearer (resolveAccessToken, application "bot"); the token names the ' +
    'owner whose run history the analysis may read, and the row is read under that subject',
  'api/mcp/oauth/token/route.ts': 'OAuth token endpoint: client secret + PKCE code_verifier',
  'api/cli/sign-ins/[signInId]/claim/route.ts':
    'the asking machine, known by the token it was given when it asked and the one-time grant ' +
    'the accepting browser carried to its loopback port, or the person typed as a code (both ' +
    'hashed on the row; wrong grants are counted and the fifth closes it); handed the session ' +
    'a signed-in person accepted for it, once (lib/cli/sign-in.ts)',
  'api/oauth/callback/route.ts':
    'single-use OAuth state row bound to the pending authorization, to the starting ' +
    'browser (connect_state_ cookie) and to its session subject (lib/connect-flow-binding.ts)',
  'api/test/session/route.ts':
    "404 unless RENKEI_E2E=1 AND the database is named renkei_e2e_… (the browser suite's own; " +
    '@renkei/db e2eDatabaseActive) AND the x-renkei-seed-token header matches ' +
    "RENKEI_E2E_SEED_TOKEN; it is the browser suite's sign-in, and on a deployment's " +
    'database it never answers',
  'api/upload/[slotId]/route.ts': 'opaque per-slot bearer, single-use claim, expiring',
  'api/upload/[slotId]/parts/route.ts':
    'the same per-slot bearer, checked against its hash (lib/uploads/slot-uploads.ts): it starts ' +
    'the one upload the slot was minted for',
  'api/upload/[slotId]/parts/[index]/route.ts':
    'the same per-slot bearer, checked on every part while the slot is receiving',
  'api/upload/[slotId]/complete/route.ts':
    'the same per-slot bearer; completing ends the slot, so it works once',
  'api/health/check-in/route.ts':
    'an application’s health check-in: the bearer token issued for one environment of one code ' +
    'space (lib/ci/health.ts), kept only as a SHA-256 hash; all it can do is record that ' +
    'environment’s status',
  'api/deployments/report/route.ts':
    "a pipeline step's OpenID Connect token, verified against GitHub Actions' or Bitbucket " +
    "Pipelines' published keys (lib/ci/oidc.ts); it names the repository, and only a space " +
    "whose builder wrote that repository's pipeline takes the report",
  'api/code/preview/[token]/[[...path]]/route.ts':
    'a preview port’s share link: an opaque 32-byte token minted when the preview was started ' +
    'public (lib/code/previews.ts), checked for shape here and answered by the sandbox worker ' +
    'only while it holds that token; it dies with the preview (docs/sandbox-workspaces-design.md, ' +
    '“Share links”)',
  'api/code/preview-host/[[...path]]/route.ts':
    'the organization’s preview host (lib/code/preview-host.ts): answers only for that host, ' +
    'never the app’s own; a share link by its opaque token, a member’s preview by the preview ' +
    'host’s own HMAC-signed cookie (set from a one-minute ticket the app mints for a signed-in ' +
    'person) with space access checked against that subject on every request',
  'api/open/[filename]/route.ts':
    'the address a desktop app fetches a file from (lib/chat/open-link.ts): a token signed with ' +
    'a key derived from the deployment’s encryption key, naming one person and one file and ' +
    'good for five minutes; that person’s access to the file is resolved again on every request',
  'api/webhooks/microsoft/[accountId]/route.ts':
    'per-subscription clientState secret matched against webhook_subscriptions',
  'api/webhooks/webex/user/[accountId]/route.ts':
    'x-spark-signature HMAC over raw bytes, per-user grant secret',
  'api/webhooks/zoom/route.ts': 'x-zm-signature HMAC over raw bytes',
  'api/webhooks/github/route.ts':
    'x-hub-signature-256 HMAC over raw bytes, the GitHub App Webhook secret (verifyGitHubSignature)',
  'api/webhooks/bitbucket/route.ts':
    'x-hub-signature HMAC over raw bytes, the Bitbucket connector’s webhook secret ' +
    '(verifyBitbucketSignature)',
};

/**
 * Deliberately reachable by anyone. Every entry is a decision to expose
 * something to the open internet — keep the list short and the reasons real.
 */
const PUBLIC: Record<string, string> = {
  // Sign-in entry points: there is by definition no session yet.
  'setup/page.tsx':
    'first-run setup — the identity provider does not exist yet, so no session can; the form ' +
    "posts with the SETUP_SECRET from the app's environment (lib/setup-secret.ts), " +
    'and the page redirects home once a provider exists',
  'api/auth/oidc/login/route.ts': 'starts the OIDC redirect — the thing that creates sessions',
  'api/auth/branding/logo/[theme]/route.ts':
    'the organization’s logo on the sign-in page, drawn before anyone has signed in; a ' +
    'picture and nothing else, answered sandboxed so an uploaded SVG cannot run',
  'api/auth/sign-in/[provider]/route.ts':
    'starts the redirect to a provider the organization offers beside its own; throttled like ' +
    'the OIDC start',
  'api/auth/password/route.ts':
    'the first step of a password sign-in: a username and a password, answered with an attempt ' +
    'and never a session; throttled, and locked after five wrong tries',
  'api/auth/password/register/route.ts':
    'choosing a password from an invite: the invite link is the credential, the address is the ' +
    "invite's, and the answer is an attempt, not a session",
  'api/auth/password/second-step/route.ts':
    'the second step of a password sign-in: authorized by the attempt cookie a right password ' +
    'set, and the thing that creates the session',
  'api/auth/password/passkey-options/route.ts':
    'the challenge a passkey answers during a password sign-in: authorized by the attempt cookie',
  'api/auth/password/enroll/route.ts':
    'setting a second step up before a first password sign-in ends: authorized by the attempt ' +
    'cookie, and creates the session only once a second step exists',
  'api/auth/password/reset/route.ts':
    'choosing a new password with a reset link an administrator made: the link is the ' +
    'credential, is used up, and the answer is the sign-in page, never a session',
  'sign-in/reset/[token]/page.tsx':
    'where a reset link leads: it shows only the address the link is for, and nothing for a ' +
    'link that is used up or ran out',
  'sign-in/verify/page.tsx':
    'the second step of a password sign-in: shows only which kinds the attempt in the cookie ' +
    'may answer with, and sends anyone without an attempt back to the sign-in page',
  'sign-in/secure/page.tsx':
    'setting a second step up before a first password sign-in ends: needs the attempt cookie, ' +
    'and sends anyone without one back to the sign-in page',
  'invite/[token]/password/page.tsx':
    "where an invited person chooses a password: the link is the credential, as on the invite's " +
    'own page',
  'sign-in/page.tsx':
    'where a signed-out person picks how to sign in; it shows only which providers are offered',
  'api/cli/sign-ins/route.ts':
    'a machine asks to be signed in — there is no session yet; it only makes a row that waits ' +
    'for a signed-in person to accept it, capped in how many may wait (lib/cli/sign-in.ts)',
  'api/cli/downloads/[file]/route.ts':
    'the renkei command’s builds: the same files for everybody, holding nothing of this ' +
    'organization, fetched by an install line that has no session (lib/cli/downloads.ts)',
  'api/cli/version/route.ts':
    'which version the renkei command’s builds here are, and their checksums: the same for ' +
    'everybody, asked by the command before it is signed in too (lib/cli/downloads.ts)',
  // Protocol discovery documents. Public by specification.
  'api/mcp/.well-known/oauth-authorization-server/route.ts': 'RFC 8414 metadata, public by spec',
  'api/mcp/.well-known/oauth-protected-resource/route.ts': 'RFC 9728 metadata, public by spec',
  'api/mcp/oauth/register/route.ts': 'RFC 7591 dynamic client registration',
  'api/oauth/register/route.ts': 'RFC 7591 dynamic client registration',
  // Operational.
  'api/health/route.ts': 'liveness probe — content-free',
  'api/auth/jwks/route.ts':
    'RFC 7517 key set: the public half of the keys the app signs with, for the service that checks them',
  'api/csp-report/route.ts':
    'browser CSP violation reports, sent with no credentials: bounded body, origins and directive ' +
    'only are logged, rate-limited, answers 204',
};

/**
 * Pages that hold no data of their own: they only redirect. Nothing to leak,
 * and the destination guards itself.
 */
const REDIRECT_ONLY: Record<string, string> = {
  '(app)/home/page.tsx': 'redirects to /',
  '(app)/knowledge/page.tsx': 'redirects to /library, which checks the session',
  '(app)/knowledge/sources/page.tsx': 'redirects to /library, which checks the session',
  '(app)/admin/grants/page.tsx': 'redirects to /admin/access',
  '(app)/agents/[agentId]/edit/page.tsx':
    'redirects to /agents/[agentId], which checks the session',
  '(app)/code/[spaceId]/pipelines/page.tsx':
    'redirects to /code/[spaceId]?tab=pipelines, which checks the session',
  '(app)/code/[spaceId]/actions/page.tsx':
    'redirects to /code/[spaceId]?tab=pipelines, which checks the session',
  '(app)/code/[spaceId]/environments/page.tsx':
    'redirects to /code/[spaceId]?tab=environments, which checks the session',
  '(app)/code/[spaceId]/pipeline-builder/page.tsx':
    'redirects to /code/[spaceId]?tab=environments, which checks the session',
  '(app)/deployments/page.tsx': 'redirects to /code',
  '(app)/deployments/[spaceId]/[[...rest]]/page.tsx':
    'redirects to /code/[spaceId]?tab=environments, which checks the session',
};

/**
 * Pages whose data comes from a server action that resolves the session and
 * reports `signedOut`; the page redirects to sign-in on that verdict. The
 * check is real, it just lives one call deeper (the Data Access Layer shape
 * Next recommends).
 */
const GUARDED_BY_ACTION: Record<string, string> = {
  '(app)/activity/log/page.tsx': 'searchLogs resolves the session and scope',
  '(app)/activity/page.tsx':
    "getUtilizationReport resolves the session; subject is the session's own",
  // The Salesforce connector types share their handlers (lib/salesforce-kinds.ts):
  // each route file names its type and calls one that guards itself.
  'api/admin/connectors/salesforce/route.ts':
    'salesforceConnectorsRoute (lib/salesforce-connectors-admin.ts) calls checkAccess([ROLE_OPERATOR])',
  'api/admin/connectors/salesforce-admin/route.ts':
    'salesforceConnectorsRoute (lib/salesforce-connectors-admin.ts) calls checkAccess([ROLE_OPERATOR])',
  'api/salesforce/[connector]/authorize/route.ts':
    'authorizeSalesforce (lib/salesforce-connect-authorize.ts) calls getSessionFromRequest',
  'api/salesforce-admin/[connector]/authorize/route.ts':
    'authorizeSalesforce (lib/salesforce-connect-authorize.ts) calls getSessionFromRequest',
  'api/salesforce/[connector]/grant/route.ts':
    'disconnectSalesforce (lib/salesforce-connect-grant.ts) calls getSessionFromRequest',
  'api/salesforce-admin/[connector]/grant/route.ts':
    'disconnectSalesforce (lib/salesforce-connect-grant.ts) calls getSessionFromRequest',
};

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (entry === 'page.tsx' || entry === 'route.ts') out.push(full);
  }
  return out;
}

/** Posix-style path relative to app/, so the tables read the same on Windows. */
function keyOf(file: string): string {
  return relative(APP_DIR, file).split(sep).join('/');
}

/**
 * A route file that only re-exports another route's handlers
 * (`export { GET } from '../files/route'`, the chat-scoped addresses of a
 * code space's pane routes) answers for them: the guard it carries is
 * the target's, which is read here too.
 */
function sourceWithReExports(file: string): string {
  const source = readFileSync(file, 'utf8');
  const targets = [...source.matchAll(/export\s*\{[^}]*\}\s*from\s*'(\.[^']+)'/g)].map(
    (match) => match[1]!
  );
  return [
    source,
    ...targets.map((target) => readFileSync(`${resolve(dirname(file), target)}.ts`, 'utf8')),
  ].join('\n');
}

describe('every HTTP entry point makes an auth decision', () => {
  const files = walk(APP_DIR).sort();

  it('finds the routes to check (guards against a broken walk)', () => {
    // A refactor that moves the app directory must fail loudly here rather
    // than silently declaring an empty surface fully covered.
    expect(files.length).toBeGreaterThan(50);
  });

  it.each(files.map((file) => [keyOf(file), file]))('%s', (key, file) => {
    const source = sourceWithReExports(file);
    const hasSessionGuard = SESSION_GUARDS.some((guard) => source.includes(guard));
    const exempt =
      key in NON_SESSION_AUTH || key in PUBLIC || key in REDIRECT_ONLY || key in GUARDED_BY_ACTION;

    if (!hasSessionGuard && !exempt) {
      throw new Error(
        `${key} neither checks the session nor is listed as an exception.\n` +
          `Add a session guard (${SESSION_GUARDS.join(' / ')}), or — if it is genuinely ` +
          `reachable without one — add it to NON_SESSION_AUTH / PUBLIC / REDIRECT_ONLY / ` +
          `GUARDED_BY_ACTION in ${relative(process.cwd(), __filename)} with the reason.`
      );
    }
  });

  it('has no stale exception entries', () => {
    const present = new Set(files.map(keyOf));
    const listed = [
      ...Object.keys(NON_SESSION_AUTH),
      ...Object.keys(PUBLIC),
      ...Object.keys(REDIRECT_ONLY),
      ...Object.keys(GUARDED_BY_ACTION),
    ];
    // An exception outliving its route is how an allowlist rots into a
    // rubber stamp: the next file to take that path inherits the exemption.
    expect(listed.filter((key) => !present.has(key))).toEqual([]);
  });

  it('every exception carries a reason', () => {
    for (const table of [NON_SESSION_AUTH, PUBLIC, REDIRECT_ONLY, GUARDED_BY_ACTION]) {
      for (const [key, reason] of Object.entries(table)) {
        expect(`${key}: ${reason.trim()}`.length).toBeGreaterThan(key.length + 12);
      }
    }
  });
});

/** The address a page or route file answers at: route groups and the file's own name aside. */
function addressOf(key: string): string {
  const segments = key
    .split('/')
    .slice(0, -1)
    .filter((segment) => !segment.startsWith('('));
  return `/${segments.join('/')}`;
}

function walkSources(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walkSources(full, out);
    else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

/**
 * An address asks for a permission (lib/permissions.ts), and the session
 * guards above turn away someone who does not hold it. That
 * only holds while every address is placed: one nothing names is refused
 * to them, so a new top-level page would be dead to the very people it
 * might be for, and one placed by accident would be open to them.
 */
describe('every HTTP entry point asks for a permission', () => {
  const files = walk(APP_DIR).sort();

  it.each(files.map(keyOf))('%s', (key) => {
    const address = addressOf(key);
    if (permissionOfPath(address) === null) {
      throw new Error(
        `${address} is under no segment lib/permissions.ts names. Add its first segment to ` +
          `PERMISSION_OF_SEGMENT with the permission it asks for, or 'any' for a person's own account.`
      );
    }
  });

  it('names no segment nothing answers at', () => {
    const used = new Set(files.map((file) => addressOf(keyOf(file)).split('/')[1] ?? ''));
    const api = new Set(
      files
        .map((file) => addressOf(keyOf(file)).split('/'))
        .flatMap((s) => (s[1] === 'api' ? [s[2] ?? ''] : []))
    );
    expect(
      Object.keys(PERMISSION_OF_SEGMENT).filter((name) => !used.has(name) && !api.has(name))
    ).toEqual([]);
  });

  it('a server action names its own permission, since it is posted to whatever page the browser is on', () => {
    const astray = walkSources(APP_DIR)
      .filter((file) => /^['"]use server['"]/m.test(readFileSync(file, 'utf8')))
      .filter((file) => /getSessionFromCookies|checkAccess\(/.test(readFileSync(file, 'utf8')))
      .map(keyOf);
    // getSessionWith (lib/session.ts) is the guard an action uses.
    expect(astray).toEqual([]);
  });
});
