/**
 * The injected resolver for the mirth_* tools — the fileshare-auth shape,
 * with the caller's own stored Mirth connections standing where a
 * provider's OAuth would. Resolution happens FRESH ON EVERY CALL (a tool
 * registered at connect time may run an hour later, and the person may
 * have disconnected or narrowed their exposure in between); nothing here
 * is captured at registration, which also keeps registration free of I/O
 * for the tool-catalog collector.
 *
 * This resolver is CONTEXT-ONLY: it never touches credentials — the Mirth
 * worker is the only process that decrypts them. What it answers is
 * discovery (which instances the caller connected) and the caller's own
 * LLM-exposure choice, which the tools enforce per call: exposure can
 * hide access the person holds, and can never mint any — the Mirth server
 * has the final word on every operation.
 */

import { getConnection, listConnectedInstances } from '@renkei/connector-mirth';
import type { ConnectedInstance, InstanceConnection } from '@renkei/connector-mirth';
import type { MCPToolContext } from '../common';

export const NO_SUCH_INSTANCE =
  'No Mirth instance with that id is connected for you. mirth_list_instances shows what ' +
  'is, and the Connectors page in Renkei is where an instance gets connected.';

const NOT_AVAILABLE = 'Mirth Connect is not available for this caller.';

export interface MirthAuth {
  readonly kind: 'user' | 'denied';
  /** The tenant/subject the tools act as; a string is a user-visible refusal. */
  target(): { subject: string } | string;
  /** The instances this caller has connected. A string is a user-visible refusal. */
  listConnected(): Promise<ConnectedInstance[] | string>;
  /** The caller's connection (exposure choice) on one instance, or a refusal. */
  connection(instanceId: string): Promise<InstanceConnection | string>;
}

export function userMirthAuth(context: MCPToolContext): MirthAuth {
  return {
    kind: 'user',
    target() {
      const subject = context.subject;
      if (!subject) return NOT_AVAILABLE;
      return { subject };
    },

    async listConnected() {
      const subject = context.subject;
      if (!subject) return NOT_AVAILABLE;
      const connected = await listConnectedInstances(subject);
      if (!connected.ok) return 'Could not read your Mirth connections.';
      return connected.val;
    },

    async connection(instanceId: string) {
      const subject = context.subject;
      if (!subject) return NOT_AVAILABLE;
      const connection = await getConnection(instanceId, subject);
      if (!connection.ok) return 'Could not read your Mirth connections.';
      if (!connection.val) return NO_SUCH_INSTANCE;
      return connection.val;
    },
  };
}

/** For test suites that register the tools with no live store behind them. */
export function deniedMirthAuth(): MirthAuth {
  return {
    kind: 'denied',
    target() {
      return NOT_AVAILABLE;
    },
    async listConnected() {
      return NOT_AVAILABLE;
    },
    async connection() {
      return NOT_AVAILABLE;
    },
  };
}

/**
 * The same resolver over only the servers `allowed` passes. Each server is
 * a connector of its own, so the organization can switch one off or keep
 * it to an audience: such a server reads to the tools exactly as one the
 * caller never connected, checked here on every call and never left to
 * the model.
 */
export function onAllowedInstances(
  auth: MirthAuth,
  allowed: (instanceId: string) => boolean
): MirthAuth {
  return {
    kind: auth.kind,
    target: () => auth.target(),
    async listConnected() {
      const connected = await auth.listConnected();
      if (typeof connected === 'string') return connected;
      return connected.filter((entry) => allowed(entry.instance.id));
    },
    async connection(instanceId: string) {
      if (!allowed(instanceId)) return NO_SUCH_INSTANCE;
      return auth.connection(instanceId);
    },
  };
}
