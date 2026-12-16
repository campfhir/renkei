/**
 * why: two providers stand behind this interface, Azure Container Apps
 * sandboxes in production (azure-provider.ts, a microVM per sandbox) and
 * the Docker engine on a developer's machine or a single host
 * (docker-provider.ts, a container per sandbox), so everything above it
 * is exercised locally without an Azure subscription.
 *
 * invariant: a provider keeps no state of its own and decides nothing.
 * Which scope gets a sandbox, when one is suspended and when it goes are
 * the orchestrator's (orchestrator.ts), recorded in `sandboxes`. Every
 * machine a provider makes carries the sandbox's id as a label, which is
 * how a machine whose row is gone is found and removed.
 */

import type { SandboxKind } from '@renkei/db';

/**
 * security: a loop, not `/\/+$/`. On a long run of slashes that does not
 * end the string, that expression backtracks over it again and again, and
 * these values come from outside.
 */
export function withoutTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
  return value.slice(0, end);
}

export const SANDBOX_WORKER_PORT = 8092;

export interface SandboxSpec {
  /** invariant: the id of the sandbox's row, labelled on the machine. */
  sandboxId: string;
  kind: SandboxKind;
  env: Record<string, string>;
  /**
   * why: the orchestrator's own idle rule for suspending, handed to a
   * provider that can also enforce it itself (Azure's lifecycle policy)
   * as a backstop behind an orchestrator that is down.
   *
   * invariant: there is no such backstop for removal. A sandbox is only
   * ever removed by the orchestrator, after what it holds has been
   * archived.
   */
  idleSuspendSeconds: number;
}

/**
 * invariant: what each state means.
 * - `starting`: made or resuming, not yet answering.
 * - `running`: up; `address` is where its worker is.
 * - `stopping`: on its way to suspended.
 * - `suspended`: not running, its disk (and, where the provider can, its
 *   memory) kept; `resume` brings it back.
 * - `failed`: there, but it will not run again; only `destroy` is left.
 */
export type ProviderSandboxState = 'starting' | 'running' | 'stopping' | 'suspended' | 'failed';

export interface ProviderSandbox {
  providerId: string;
  state: ProviderSandboxState;
  /** invariant: the worker's base address, no trailing slash; null unless running. */
  address: string | null;
  /** invariant: read from the machine's label; null when it carries none. */
  sandboxId: string | null;
  createdAt: Date | null;
}

export interface SandboxProvider {
  /** invariant: `docker` or `azure`, what `sandboxes.provider` records. */
  readonly name: string;
  /** invariant: the boot check. Throws with why the provider does not answer. */
  check(): Promise<void>;
  /**
   * invariant: returns once the provider has a name for the sandbox,
   * which may be before it answers. A create that fails half way removes
   * what it made.
   */
  create(spec: SandboxSpec): Promise<{ providerId: string }>;
  /** invariant: null when the provider has no sandbox by that name. */
  inspect(providerId: string): Promise<ProviderSandbox | null>;
  /** invariant: keeps the disk. Already suspended is fine. */
  suspend(providerId: string): Promise<void>;
  /** invariant: already running is fine. */
  resume(providerId: string): Promise<void>;
  /** invariant: removes everything it held. Already gone is fine. */
  destroy(providerId: string): Promise<void>;
  /** invariant: every sandbox this deployment's orchestrator made, whatever its state. */
  list(): Promise<ProviderSandbox[]>;
  /**
   * invariant: what a call to a sandbox's worker must carry to get past
   * whatever the provider puts in front of it, besides the worker's own
   * key. Absent or empty where nothing stands in front (Docker).
   *
   * example: on Azure with Entra on the port,
   * `authorization: Bearer <an Entra token>`.
   */
  callerHeaders?(): Promise<Record<string, string>>;
  /**
   * invariant: the port is open only to the browsers of the named people,
   * each signing in as themselves (a code space's preview, opened by its
   * members). People already let in at that port stay let in;
   * `unexposePort` lets nobody. Absent where the provider has no such
   * door: a preview is then reached through the worker's own proxy.
   */
  exposePort?(
    providerId: string,
    port: number,
    access: { emails: string[] }
  ): Promise<{ url: string }>;
  /** invariant: already closed is fine. */
  unexposePort?(providerId: string, port: number): Promise<void>;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    /** invariant: the provider's HTTP status, 0 when it never answered. */
    readonly status: number = 0
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}
