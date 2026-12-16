/**
 * why: there is no requiredScopes parameter. Each Hyland IdP client exposes
 * one opaque API scope, so per-tool scope gating would always pass or
 * always fail; a grant row existing is the whole gate.
 *
 * invariant: no HTTP leaves this process for OnBase itself. Every request
 * rides the delegate to the OnBase worker, because the API server usually
 * lives on a private network.
 *
 * why: `onbase` (Document Management API) and `onbase-admin`
 * (Administration API) are separate Hyland OAuth clients with separate
 * grants, as Jira, JSM, Confluence and Bitbucket are four Atlassian
 * connectors. The logic is the same for both, so `connectorAuth()` builds
 * it once per spec; only the grant provider and the refusal prose differ.
 *
 * security: tokens never reach this process (docs/delegate-key-design.md).
 * A call names the person by OIDC subject, and the delegate opens their
 * grant, refreshes it when due and attaches the token.
 *
 * vendor: Hyland's session lifecycle is undocumented, so the delegate reads
 * a 401 as "token expired however that happened" and retries once.
 */
import { ONBASE, ONBASE_ADMIN } from '@renkei/provider-grants';
import {
  obApi,
  obContent,
  onbaseClientFailure,
  type OnBaseClientError,
  type WireApiResponse,
  type WireContentResponse,
} from '@/lib/onbase/service-client';
import { grantRefusalText } from '@/lib/grant-refusals';
import type { MCPToolContext } from '../common';

export interface OnBaseApiRequest {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  query?: Record<string, string | string[]>;
  body?: unknown;
  accept?: string;
}

export interface OnBaseAuth {
  readonly kind: 'oauth' | 'denied';
  /**
   * invariant: a string result is the user-visible refusal; otherwise the
   * envelope carries the upstream status and raw body text.
   */
  api(request: OnBaseApiRequest): Promise<WireApiResponse | string>;
  /** invariant: the bytes stay within the org's transfer cap. */
  content(path: string, accept?: string): Promise<WireContentResponse | string>;
}

interface OnBaseConnectorSpec {
  /** invariant: both provider_grants.provider and the worker's `connector` field. */
  connector: string;
  /** example: "OnBase" or "OnBase Administration", for refusal prose. */
  label: string;
}

/** invariant: the tags the delegate answers about the grant itself, not about the OnBase call. */
const GRANT_VERDICTS: readonly string[] = [
  'NO_GRANT',
  'GRANT_UNREADABLE',
  'GRANT_REVOKED',
  'REFRESH_FAILED',
  'NOT_CONFIGURED',
];

export function isOnBaseGrantRefusal(error: OnBaseClientError): boolean {
  return error.kind === 'op' && GRANT_VERDICTS.includes(error.type);
}

export function onbaseFailureText(error: OnBaseClientError, label: string): string {
  if (isOnBaseGrantRefusal(error) && error.kind === 'op') {
    return grantRefusalText(error.type, label);
  }
  return onbaseClientFailure(error).message;
}

const NO_SUBJECT = 'No signed-in subject on this MCP session.';

function makeOauthAuth(spec: OnBaseConnectorSpec) {
  return function oauthAuth(context: MCPToolContext): OnBaseAuth {
    return {
      kind: 'oauth',
      async api(request) {
        if (!context.subject) return NO_SUBJECT;
        const result = await obApi({
          connector: spec.connector,
          subject: context.subject,
          method: request.method,
          path: request.path,
          ...(request.query ? { query: request.query } : {}),
          ...(request.body !== undefined ? { body: request.body } : {}),
          ...(request.accept ? { accept: request.accept } : {}),
        });
        return result.ok ? result.val : onbaseFailureText(result.err, spec.label);
      },
      async content(path, accept) {
        if (!context.subject) return NO_SUBJECT;
        const result = await obContent({
          connector: spec.connector,
          subject: context.subject,
          path,
          ...(accept ? { accept } : {}),
        });
        return result.ok ? result.val : onbaseFailureText(result.err, spec.label);
      },
    };
  };
}

/**
 * why: for when no OnBase instance exists to run the oauth one against for
 * real. The full reasoning is at `deniedWebexAuth` in webex-auth.ts.
 */
function makeDeniedAuth(spec: OnBaseConnectorSpec) {
  return function deniedAuth(): OnBaseAuth {
    const refusal =
      `No ${spec.label} test credential is configured for this connector yet — this call is ` +
      'always denied, on purpose, to prove the tools handle that instead of crashing.';
    return {
      kind: 'denied',
      api: () => Promise.resolve(refusal),
      content: () => Promise.resolve(refusal),
    };
  };
}

export const ONBASE_LABEL = 'OnBase';

const DOCUMENT_SPEC: OnBaseConnectorSpec = { connector: ONBASE, label: ONBASE_LABEL };

export const oauthOnbaseAuth = makeOauthAuth(DOCUMENT_SPEC);
export const deniedOnbaseAuth = makeDeniedAuth(DOCUMENT_SPEC);

const ADMIN_SPEC: OnBaseConnectorSpec = { connector: ONBASE_ADMIN, label: 'OnBase Administration' };

export const oauthOnbaseAdminAuth = makeOauthAuth(ADMIN_SPEC);
export const deniedOnbaseAdminAuth = makeDeniedAuth(ADMIN_SPEC);
