/**
 * why: tool results are already redacted when they come back through the MCP
 * endpoint. What that gate never sees is what the person typed, the text pulled
 * out of an uploaded file, and a space's instructions and memory, which reach
 * the model straight from the chat.
 *
 * invariant: built from the same org settings, detectors, policy and
 * pseudonymizer as the MCP boundary's redaction gate
 * (lib/mcp-tools/redaction-gate.ts), so an identifier reads the same whichever
 * path carried it.
 *
 * invariant: the redacted form is what gets stored, so the transcript equals
 * what the model saw and a later reader is never shown more than the model was.
 *
 * invariant: best effort, like the gate: it never blocks or fails a turn.
 */

import { loadKeyring } from '@renkei/crypto';
import type { OrgSettings } from '@renkei/settings';
import {
  createPseudonymizer,
  deriveRedactionKey,
  knownDetectors,
  redactText,
  DEFAULT_MCP_POLICY,
  type Pseudonymizer,
  type DetectorKey,
} from '@renkei/redaction';
import { logger } from '@/lib/logger';

export interface OutboundRedactor {
  apply(text: string): { text: string; counts: Record<string, number> };
}

const keyResult = loadKeyring('TOKEN_ENCRYPTION_KEY');
const redactionKey = deriveRedactionKey(keyResult.ok ? keyResult.val : null);

export function createOutboundRedactor(
  settings: Pick<OrgSettings, 'redactionEnabled' | 'redactionDetectors' | 'redactionMrnFormats'>
): OutboundRedactor | null {
  if (!settings.redactionEnabled) return null;
  const detectors: readonly DetectorKey[] = knownDetectors(settings.redactionDetectors);
  const pseudonymizer: Pseudonymizer = createPseudonymizer(redactionKey);
  return {
    apply(text) {
      if (!text) return { text, counts: {} };
      try {
        return redactText(text, {
          policy: DEFAULT_MCP_POLICY,
          pseudonymizer,
          detectors,
          mrnFormats: settings.redactionMrnFormats,
        });
      } catch (error) {
        // why: a redactor that throws must not swallow the message. Returning
        // the text unredacted mirrors what the MCP gate does for a result it
        // could not process.
        logger.error('the outbound redactor threw; the text was passed on unredacted: {error}', {
          component: 'chat/redaction',
          error: error instanceof Error ? error.message : String(error),
          stack: error instanceof Error ? error.stack : undefined,
        });
        return { text, counts: {} };
      }
    },
  };
}

export function totalRedactions(counts: Record<string, number>): number {
  return Object.values(counts).reduce((sum, count) => sum + count, 0);
}
