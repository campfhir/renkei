/**
 * why: the voice list itself is not here. It is a vendor call, fetched by the
 * picker when it opens (`voiceClient.status`), never on page load.
 *
 * invariant: null means voice is not configured: the thread renders no speaker,
 * no microphone, no menu, and nothing about voice is ever mentioned to the
 * person.
 */

import { getVoicePrefs, type VoicePrefs } from '@renkei/user-prefs';
import { resolveVoiceConfig } from './config';

export interface VoiceAvailability {
  /**
   * why: the org's defaults are here for the picker to say what "Default"
   * means.
   */
  defaultVoice: string;
  defaultLocale: string;
  prefs: VoicePrefs;
}

export async function loadVoiceAvailability(subject: string): Promise<VoiceAvailability | null> {
  const config = await resolveVoiceConfig();
  if (!config) return null;
  const prefs = await getVoicePrefs(subject, { fresh: true });
  return { defaultVoice: config.defaultVoice, defaultLocale: config.defaultLocale, prefs };
}
