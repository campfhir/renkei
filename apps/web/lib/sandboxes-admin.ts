/**
 * why: shared by the two admin routes so they cannot drift on what a valid
 * row is. What a valid row is lives in @renkei/sandbox-client's
 * orchestrator-config.ts, which the orchestrator reads the row back with.
 */

import { loadKeyring } from '@renkei/crypto';
import {
  getConnectorConfig,
  setConnectorConfig,
  invalidateConnectorConfigCache,
} from '@renkei/connector-config';
import {
  SANDBOX_ORCHESTRATOR_CONNECTOR,
  cancelSandboxCheck,
  mergeOrchestratorSecrets,
  notStartedCheck,
  orchestratorViewOfRow,
  prepareSandboxImage,
  sandboxCheckStatus,
  sandboxOrchestratorStatus,
  startSandboxCheck,
  type OrchestratorInput,
  type OrchestratorView,
  type SandboxCheckJob,
  type SandboxOrchestratorStatus,
} from '@renkei/sandbox-client';

export interface SandboxesView extends OrchestratorView {
  orchestrator: SandboxOrchestratorStatus;
  /**
   * invariant: the test running, or the last one, so a page opened again
   * shows it.
   */
  check: SandboxCheckJob | null;
}

function encryptionKey(): Buffer | null {
  const key = loadKeyring('TOKEN_ENCRYPTION_KEY');
  return key.ok ? key.val : null;
}

export async function readSandboxes(): Promise<SandboxesView | 'ERROR'> {
  const key = encryptionKey();
  if (!key) return 'ERROR';
  const row = await getConnectorConfig(SANDBOX_ORCHESTRATOR_CONNECTOR, key);
  if (!row.ok) return 'ERROR';
  const [orchestrator, check] = await Promise.all([
    sandboxOrchestratorStatus(),
    sandboxCheckStatus(),
  ]);
  return { ...orchestratorViewOfRow(row.val), orchestrator, check };
}

/** invariant: typed secrets go over the stored ones. */
async function merged(
  input: OrchestratorInput
): Promise<{ settings: Record<string, unknown>; secrets: Record<string, string> } | string> {
  const key = encryptionKey();
  if (!key) return 'Server misconfigured';
  const existing = await getConnectorConfig(SANDBOX_ORCHESTRATOR_CONNECTOR, key);
  if (!existing.ok) return 'Could not read the stored configuration';
  const secrets = mergeOrchestratorSecrets(input, existing.val?.secrets ?? {});
  if (typeof secrets === 'string') return secrets;
  return { settings: { ...input.settings }, secrets };
}

/**
 * invariant: an input problem is the operator's to fix (a 400), as against
 * one that is ours (a 500).
 */
export function isInputProblem(message: string): boolean {
  return message.startsWith('Enter ');
}

export async function saveSandboxes(input: OrchestratorInput): Promise<SandboxesView | string> {
  const key = encryptionKey();
  if (!key) return 'Server misconfigured';
  const row = await merged(input);
  if (typeof row === 'string') return row;
  const written = await setConnectorConfig(
    SANDBOX_ORCHESTRATOR_CONNECTOR,
    { enabled: input.enabled, settings: row.settings, secrets: row.secrets },
    key
  );
  if (!written.ok) return 'Could not store the configuration';
  invalidateConnectorConfigCache(SANDBOX_ORCHESTRATOR_CONNECTOR);
  const view = await readSandboxes();
  return view === 'ERROR' ? 'Saved, but the configuration could not be read back' : view;
}

/**
 * invariant: tries the setup the operator is about to save (the form's
 * fields, the stored secrets where none were typed) and stores nothing. The
 * orchestrator runs it as a job, and this answers at once, with the one
 * already running if there is one. A setup that could not be saved is
 * answered as a test that ended before it began.
 */
export async function testSandboxes(input: OrchestratorInput): Promise<SandboxCheckJob> {
  const row = await merged(input);
  if (typeof row === 'string') return notStartedCheck(row);
  return startSandboxCheck(row);
}

/** invariant: null when there has been no test. */
export function sandboxesTestStatus(): Promise<SandboxCheckJob | null> {
  return sandboxCheckStatus();
}

/** invariant: a cancelled test's sandbox is removed before it ends. */
export function cancelSandboxesTest(id: string | null): Promise<SandboxCheckJob | null> {
  return cancelSandboxCheck(id);
}

/** why: for after a failed build of the stored setup's disk image. */
export async function prepareSandboxesImage(): Promise<SandboxesView | 'ERROR'> {
  await prepareSandboxImage();
  return readSandboxes();
}
