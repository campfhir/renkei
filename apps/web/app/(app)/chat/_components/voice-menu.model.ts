/**
 * why: every change is saved at once by the chat around it, so there is
 * no form state here.
 */

import type { AudioDevice } from '@/lib/voice/device-settings';
import type { SpeechQueueState } from '@/lib/voice/speech-queue';

export const SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;

export function speakerTitle(queueState: SpeechQueueState, autoPlay: boolean): string {
  if (queueState !== 'idle') return 'Reading the reply aloud';
  return autoPlay ? 'Replies are read aloud' : 'Voice';
}

/**
 * invariant: a chosen device that is not listed now stays listed, so the
 * choice is visible and can be dropped; it is the default until it is
 * back.
 */
export function deviceOptions(list: AudioDevice[], chosen: string | null): AudioDevice[] {
  return chosen && !list.some((device) => device.id === chosen)
    ? [...list, { id: chosen, label: 'Chosen device (not connected)' }]
    : list;
}

export function deviceChoosers(input: {
  devices: { microphones: AudioDevice[]; outputs: AudioDevice[] } | null;
  microphone: string | null;
  audioOutput: string | null;
  canChooseOutput: boolean;
}): { microphone: boolean; output: boolean; unnamed: boolean } {
  const { devices } = input;
  if (!devices) return { microphone: false, output: false, unnamed: false };
  return {
    microphone: devices.microphones.length > 0 || Boolean(input.microphone),
    output: input.canChooseOutput && (devices.outputs.length > 0 || Boolean(input.audioOutput)),
    // vendor: browsers name devices only once the microphone has been allowed.
    unnamed: devices.microphones.length === 0 && devices.outputs.length === 0,
  };
}

/** invariant: the default voice's key is ''. */
export function hearingChosen(previewing: string | null, voice: string | null): boolean {
  return previewing === (voice ?? '');
}
