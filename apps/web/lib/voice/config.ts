/**
 * The org's voice service, resolved from its `connector_configs` row the
 * way web search and embeddings are: read through the short cache, turned
 * into a typed config by @renkei/voice, null whenever it is not there, not
 * enabled, or not filled in — and null is what "voice is not available
 * here" means to every page and route.
 *
 * The voice list is cached longer (an hour) because the vendor's catalog
 * changes rarely and every chat page would otherwise ask for it: one call
 * per org per hour, whichever person opens the picker. Past the hour the
 * list is still handed over at once and renewed behind it, and people asking
 * while a listing is under way share it, so nobody but the first ever waits
 * for the vendor.
 */

import { loadKeyring } from '@renkei/crypto';
import { readConnectorConfigCached } from '@renkei/connector-config';
import {
  VOICE_CONNECTOR,
  createVoiceProvider,
  parseVoiceConfig,
  type VoiceConfig,
  type VoiceInfo,
  type VoiceOutcome,
  type VoiceProvider,
} from '@renkei/voice';
import { logger } from '@/lib/logger';

export { VOICE_CONNECTOR };

/**
 * The org's voice configuration, or null when voice is not provisioned —
 * not configured, switched off, or missing a required field.
 */
export async function resolveVoiceConfig(): Promise<VoiceConfig | null> {
  const keyResult = loadKeyring('TOKEN_ENCRYPTION_KEY');
  if (!keyResult.ok) {
    logger.error(
      'TOKEN_ENCRYPTION_KEY is missing or malformed, so the voice configuration cannot be read; voice is unavailable',
      { component: 'voice/config' }
    );
    return null;
  }
  const configResult = await readConnectorConfigCached(VOICE_CONNECTOR, keyResult.val);
  if (!configResult.ok) return null;
  const config = configResult.val;
  if (!config || !config.enabled) return null;
  return parseVoiceConfig(config.settings, config.secrets);
}

export async function voiceConfigured(): Promise<boolean> {
  return (await resolveVoiceConfig()) !== null;
}

/** The provider for the org, or null when voice is not provisioned. */
export async function resolveVoiceProvider(): Promise<{
  config: VoiceConfig;
  provider: VoiceProvider;
} | null> {
  const config = await resolveVoiceConfig();
  if (!config) return null;
  return { config, provider: createVoiceProvider(config) };
}

const VOICES_CACHE_TTL_MS = 60 * 60_000;

interface VoicesCacheEntry {
  voices: VoiceInfo[];
  expiresAt: number;
  /** Which config produced the list — a changed region or key drops it. */
  fingerprint: string;
}

let voicesCache: VoicesCacheEntry | null = null;
/** The listing under way, shared by everyone who asks meanwhile. */
let voicesListing: {
  fingerprint: string;
  result: Promise<VoiceOutcome<VoiceInfo[]>>;
} | null = null;

function fingerprintOf(config: VoiceConfig): string {
  return `${config.provider} ${config.region} ${config.endpoint ?? ''} ${config.apiKey.slice(-6)}`;
}

/**
 * The org's voice catalog, cached for an hour. Only a successful listing is
 * cached — a vendor outage must not be remembered as "no voices" — and a
 * failure hands back the error so the picker can say why it is empty.
 */
export async function listVoicesCached(resolved: {
  config: VoiceConfig;
  provider: VoiceProvider;
}): Promise<VoiceOutcome<VoiceInfo[]>> {
  const fingerprint = fingerprintOf(resolved.config);
  const cached = voicesCache?.fingerprint === fingerprint ? voicesCache : null;
  if (cached && cached.expiresAt > Date.now()) return { ok: true, val: cached.voices };
  const listing = listVoicesOnce(resolved.provider, fingerprint);
  if (!cached) return listing;
  // A renewal that fails leaves the list as it was; the next ask tries again.
  void listing.catch(() => undefined);
  return { ok: true, val: cached.voices };
}

function listVoicesOnce(
  provider: VoiceProvider,
  fingerprint: string
): Promise<VoiceOutcome<VoiceInfo[]>> {
  if (voicesListing?.fingerprint === fingerprint) return voicesListing.result;
  const listing = {
    fingerprint,
    result: provider
      .listVoices()
      .then((result) => {
        // Dropped meanwhile (the admin form saved): not remembered.
        if (result.ok && voicesListing === listing) {
          voicesCache = {
            voices: result.val,
            fingerprint,
            expiresAt: Date.now() + VOICES_CACHE_TTL_MS,
          };
        }
        return result;
      })
      .finally(() => {
        if (voicesListing === listing) voicesListing = null;
      }),
  };
  voicesListing = listing;
  return listing.result;
}

/** Drop the cached voice list — after the admin form saves. */
export function invalidateVoicesCache(): void {
  voicesCache = null;
  voicesListing = null;
}
