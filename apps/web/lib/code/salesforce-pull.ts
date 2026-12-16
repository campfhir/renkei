/**
 * security: no Salesforce credential leaves the delegate. The retrieve runs
 * on the chatting person's own Salesforce Admin connection; the delegate
 * holds the token and writes the SOAP envelope
 * (apps/worker-delegate/src/salesforce-soap.ts), and this sends only which
 * types and members. The Salesforce CLI in the sandbox converts the zip
 * offline, signed in to nothing.
 *
 * invariant: what the tool leaves is uncommitted changes in the chat's
 * worktree, for the model to commit and open a pull request from like any
 * other change. Nothing here writes to an org (docs/salesforce-ci-design.md).
 */

import {
  SALESFORCE_API_VERSION,
  checkRetrieveBody,
  readRetrieveSelection,
  readRetrieveStarted,
  readRetrieveStatus,
  retrieveBody,
  type RetrieveSelection,
} from '@renkei/connector-salesforce';
import { clipOutput } from '@renkei/connector-sandbox';
import {
  sbWorkspaceExec,
  sbWorkspaceUpload,
  type SandboxClientError,
  type SandboxTarget,
} from '@renkei/sandbox-client';
import type { McpToolResult } from '@renkei/mcp-client';
import { recordAuditEvent } from '@/lib/audit-events';
import { errorResult, textResult, type LocalTool } from '@/lib/chat/local-tools';
import { refusalTextOf } from '@/lib/grant-refusals';
import { resolveSalesforceAccess, type SalesforceAccess } from '@/lib/mcp-tools/salesforce/client';
import { orgCall } from '@/lib/mcp-tools/salesforce/org-choice';
import { listSalesforceConnectors } from '@/lib/salesforce-app';
import { listSalesforceConnections } from '@/lib/salesforce-grants';
import { SALESFORCE_ADMIN_KIND } from '@/lib/salesforce-kinds';

export interface SalesforcePullDeps {
  target: SandboxTarget;
  /** why: read at call time, because a recovery moves the checkout. */
  ref: { id: string };
  repoFullName: string;
  failed: (error: SandboxClientError) => McpToolResult;
  /**
   * invariant: the pause between two looks at a retrieve; a test passes none.
   */
  wait?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export const SALESFORCE_PULL_TOOL = 'code_salesforce_pull';

/**
 * security: reading an org's metadata is what the admin connector's read
 * capability allows.
 */
const PULL_SCOPES = ['sfa-read'];
const SOAP_TIMEOUT_MS = 120_000;
const POLL_MS = 3_000;
/**
 * why: how long Salesforce gets to assemble the zip before the tool says to
 * ask for less.
 */
const RETRIEVE_WAIT_MS = 5 * 60_000;
/**
 * vendor: the Metadata API's own ceiling for a retrieve, unzipped, is 400 MB.
 *
 * why: a zip past this is not a pull to review.
 */
const MAX_ZIP_BYTES = 64 * 1_048_576;
const CONVERT_TIMEOUT_MS = 5 * 60_000;
const OUTPUT_MAX_CHARS = 12_000;
export const SALESFORCE_PULL_TIMEOUT_MS = RETRIEVE_WAIT_MS + CONVERT_TIMEOUT_MS + 60_000;

const ZIP_PATH = '.renkei-salesforce-pull.zip';

/**
 * invariant: neither the zip nor the unpacked copy is left behind, however it
 * ends. A repository that is not a Salesforce DX space yet becomes one, and a
 * package directory the space names but does not have yet is made.
 */
const CONVERT = [
  'set -e',
  // vendor: the Salesforce CLI asks the system for its user's shell when
  // SHELL is not exported, and a caller's uid has no passwd entry to answer
  // with.
  //
  // why: the sandbox worker exports it now (childEnvironment); a sandbox
  // still running an earlier build does not, so the command says it for
  // itself.
  'export SHELL=/bin/sh',
  `zip=${ZIP_PATH}`,
  // vendor: once a space has a .forceignore the CLI also ignores every dot
  // path beneath it, and a copy unpacked there converts to nothing. So the
  // zip is unpacked outside the checkout, and not under a dot directory.
  'dir=$(mktemp -d)',
  'trap \'rm -rf "$zip" "$dir"\' EXIT',
  'if ! command -v sf >/dev/null 2>&1; then',
  "  echo 'This sandbox has no Salesforce CLI (sf), so the pull could not be turned into source.' >&2",
  '  exit 1',
  'fi',
  'unzip -q -o "$zip" -d "$dir"',
  'manifest=$(find "$dir" -name package.xml | head -n 1)',
  'if [ -z "$manifest" ]; then',
  "  echo 'What Salesforce sent holds no package.xml.' >&2",
  '  exit 1',
  'fi',
  'if [ ! -f sfdx-project.json ]; then',
  '  printf \'%s\\n\' \'{\' \'  "packageDirectories": [{ "path": "force-app", "default": true }],\' \'  "namespace": "",\' \'  "sfdcLoginUrl": "https://login.salesforce.com",\' \'  "sourceApiVersion": "' +
    SALESFORCE_API_VERSION +
    "\"' '}' > sfdx-project.json",
  "  echo 'Started a Salesforce DX project here: sfdx-project.json and force-app/.'",
  'fi',
  // vendor: the CLI refuses a space whose package directory is not there yet,
  // as in one that has only its sfdx-project.json. A file it cannot read is
  // the CLI's to report, in its own words.
  'node -e \'for (const d of JSON.parse(require("fs").readFileSync("sfdx-project.json", "utf8")).packageDirectories || []) if (typeof d.path === "string" && d.path) console.log(d.path)\' 2>/dev/null | while IFS= read -r package_dir; do',
  '  mkdir -p -- "$package_dir"',
  'done',
  'sf project convert mdapi --root-dir "$(dirname "$manifest")" 2>&1',
  // why: gone before the status below, so it lists only what the pull
  // changed.
  'rm -rf "$zip" "$dir"',
  "echo '--- git status'",
  'git status --short | head -n 200',
].join('\n');

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true }
    );
  });
}

async function soap(
  access: SalesforceAccess,
  body: string,
  signal: AbortSignal | undefined
): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  const timeout = AbortSignal.timeout(SOAP_TIMEOUT_MS);
  let response: Response;
  try {
    response = await access.auth(
      `${access.instanceUrl}/services/Soap/m/${SALESFORCE_API_VERSION}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'text/xml; charset=UTF-8' },
        body,
        signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      }
    );
  } catch (error) {
    return {
      ok: false,
      error: `Could not reach Salesforce: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  const refused = refusalTextOf(response, SALESFORCE_ADMIN_KIND.label);
  if (refused) return { ok: false, error: refused };
  return { ok: true, text: await response.text().catch(() => '') };
}

type Pulled =
  | {
      ok: true;
      zip: Buffer<ArrayBuffer>;
      components: { type: string; fullName: string }[];
      problems: string[];
    }
  | { ok: false; error: string };

async function retrieve(
  access: SalesforceAccess,
  types: RetrieveSelection[],
  wait: (ms: number, signal?: AbortSignal) => Promise<void>,
  signal: AbortSignal | undefined
): Promise<Pulled> {
  const started = await soap(access, retrieveBody(types), signal);
  if (!started.ok) return started;
  const id = readRetrieveStarted(started.text);
  if ('fault' in id)
    return { ok: false, error: `Salesforce would not start the pull: ${id.fault}` };
  for (let waited = 0; waited < RETRIEVE_WAIT_MS; waited += POLL_MS) {
    await wait(POLL_MS, signal);
    if (signal?.aborted) return { ok: false, error: 'The pull was stopped.' };
    const answer = await soap(access, checkRetrieveBody(id.id), signal);
    if (!answer.ok) return answer;
    const status = readRetrieveStatus(answer.text);
    if ('fault' in status)
      return {
        ok: false,
        error: `Salesforce would not say how the pull is doing: ${status.fault}`,
      };
    if (!status.done) continue;
    if (status.error) {
      return {
        ok: false,
        error: [`Salesforce could not pull that: ${status.error}`, ...status.problems].join('\n'),
      };
    }
    const zip = Buffer.from(status.zip, 'base64');
    if (zip.byteLength === 0) return { ok: false, error: 'Salesforce answered with an empty zip.' };
    if (zip.byteLength > MAX_ZIP_BYTES) {
      return {
        ok: false,
        error: `That is ${Math.round(zip.byteLength / 1_048_576)} MB zipped, more than one pull takes; ask for fewer types or members at a time.`,
      };
    }
    return { ok: true, zip, components: status.components, problems: status.problems };
  }
  return {
    ok: false,
    error:
      'Salesforce was still assembling the pull after five minutes; ask for fewer types or members at a time.',
  };
}

/**
 * invariant: a connection is what puts the code_salesforce_* tools in a code
 * space's turn (turn.ts), and the connector must be one the organization
 * still has. Anything that cannot be read is a no.
 */
export async function hasSalesforceAdminConnection(subject: string): Promise<boolean> {
  try {
    const connectors = await listSalesforceConnectors(SALESFORCE_ADMIN_KIND);
    if (connectors.length === 0) return false;
    const connections = await listSalesforceConnections(
      subject,
      connectors,
      SALESFORCE_ADMIN_KIND.provider
    );
    return connections.some((connection) => connection.connector !== null);
  } catch {
    return false;
  }
}

/** example: `CustomObject 3, ApexClass 2`, most first. */
export function countByType(components: readonly { type: string }[]): string {
  const counts = new Map<string, number>();
  for (const { type } of components) counts.set(type, (counts.get(type) ?? 0) + 1);
  return [...counts]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .map(([type, count]) => `${type} ${count}`)
    .join(', ');
}

export function salesforcePullTools(deps: SalesforcePullDeps): LocalTool[] {
  const wait = deps.wait ?? sleep;
  return [
    {
      def: {
        name: SALESFORCE_PULL_TOOL,
        description:
          'Pull metadata from one of the organization’s Salesforce orgs into this checkout as Salesforce DX source (under the space’s package directory, force-app by default), using your Salesforce Admin connection: custom objects and fields, layouts, Apex classes and triggers, Lightning web components, permission sets, reports, and any other metadata type by its Metadata API name. It only reads the org and writes files here, uncommitted; look at what changed, commit it on your branch and open a pull request. Use it to bring an existing org into the repository, or to bring in what someone changed in the org by hand. Changes go to an org only through the space’s pipeline, never from here.',
        inputSchema: {
          type: 'object',
          properties: {
            org: {
              type: 'string',
              maxLength: 200,
              description:
                'The org to read, by the name or key salesforce_admin_list_orgs gives. Omit when you are connected to only one.',
            },
            components: {
              type: 'array',
              minItems: 1,
              maxItems: 100,
              description: 'What to pull: each entry a metadata type and the members of it wanted.',
              items: {
                type: 'object',
                properties: {
                  type: {
                    type: 'string',
                    description:
                      'A Metadata API type name: CustomObject, ApexClass, ApexTrigger, LightningComponentBundle, Layout, FlexiPage, PermissionSet, Report, …',
                  },
                  members: {
                    type: 'array',
                    minItems: 1,
                    items: { type: 'string' },
                    description:
                      'Full names (Account, Visit__c, AccountService, a report as Folder/Report_Name), or * for every one of a type that takes it. A standard object is always named, never *.',
                  },
                },
                required: ['type', 'members'],
                additionalProperties: false,
              },
            },
          },
          required: ['components'],
          additionalProperties: false,
        },
      },
      timeoutMs: SALESFORCE_PULL_TIMEOUT_MS,
      async execute(input, context) {
        if (context.readOnly) {
          return errorResult('The organization is in read-only mode, so nothing is written here.');
        }
        const selection = readRetrieveSelection(input.components);
        if (!selection.ok) return errorResult(selection.error);
        const org =
          typeof input.org === 'string' && input.org.trim() ? input.org.trim() : undefined;
        const access = await orgCall.run({ org, tool: SALESFORCE_PULL_TOOL }, () =>
          resolveSalesforceAccess(
            {
              subject: context.subject,
              ...(context.userEmail ? { userEmail: context.userEmail } : {}),
            },
            SALESFORCE_ADMIN_KIND,
            () => PULL_SCOPES
          )
        );
        if (typeof access === 'string') return errorResult(access);

        const pulled = await retrieve(access, selection.types, wait, context.signal);
        if (!pulled.ok) return errorResult(pulled.error);

        const uploaded = await sbWorkspaceUpload(deps.target, {
          id: deps.ref.id,
          path: ZIP_PATH,
          bytes: new Uint8Array(pulled.zip),
        });
        if (!uploaded.ok) return deps.failed(uploaded.err);
        const converted = await sbWorkspaceExec(
          deps.target,
          { id: deps.ref.id, command: CONVERT, timeoutMs: CONVERT_TIMEOUT_MS },
          context.signal ? { signal: context.signal } : {}
        );
        if (!converted.ok) return deps.failed(converted.err);
        const output = clipOutput(
          [converted.val.stdout.trim(), converted.val.stderr.trim()].filter(Boolean).join('\n'),
          OUTPUT_MAX_CHARS
        ).text;
        if (converted.val.exitCode !== 0) {
          return errorResult(
            `Salesforce sent ${pulled.components.length} component(s) from ${access.connectorName}, but turning them into source failed${converted.val.timedOut ? ' (it ran out of time)' : ''}; the checkout’s own files are as they were unless the output below says otherwise.\n\n${output}`
          );
        }

        recordAuditEvent({
          actorSubject: context.subject,
          action: 'code.salesforce.pulled',
          targetKind: 'code_space',
          targetLabel: deps.repoFullName,
          details: {
            spaceId: context.spaceId,
            repository: deps.repoFullName,
            org: access.connector,
            orgName: access.connectorName,
            types: selection.types.map(({ type, members }) => ({ type, members: members.length })),
            components: pulled.components.length,
            via: 'chat',
          },
        });
        return textResult(
          [
            `Pulled ${pulled.components.length} component(s) from ${access.connectorName}${access.sandbox ? ' (a sandbox)' : ''} into this checkout as source: ${countByType(pulled.components) || 'none'}.`,
            ...(pulled.problems.length > 0
              ? [
                  'Salesforce could not give some of what was asked:',
                  ...pulled.problems.slice(0, 20).map((problem) => `- ${problem}`),
                ]
              : []),
            '',
            output,
            '',
            'Nothing is committed. Read what changed, commit it on your branch, and open a pull request; the org changes only when the space’s pipeline deploys a merge.',
          ].join('\n')
        );
      },
    },
  ];
}
