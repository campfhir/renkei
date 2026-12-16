/**
 * why: these settings belong to this device, not to the person. They are kept
 * in the browser's localStorage, like the desktop-notification opt-in
 * (lib/desktop-notifications-storage.ts), because the right answer differs from
 * one machine and headset to the next and a value saved from a laptop would be
 * wrong on a phone.
 *
 * why: echo cancellation is on by default. It is what lets a person talk over
 * the assistant without the assistant's own voice, heard through the
 * microphone, counting as an interruption. The browser's other voice
 * processing, noise suppression and automatic gain, goes with it, since each
 * alone puts a Bluetooth headset on its hands-free profile.
 *
 * vendor: asking the browser for it makes some platforms route sound through a
 * voice-call path (macOS voice processing, a Bluetooth headset's hands-free
 * profile), and there the assistant can come out of one speaker only, muffled,
 * or with artefacts, the moment the microphone opens. Off, playback is left
 * alone and the reply is interrupted with Stop instead of a voice.
 */

import { clientLogger } from '@/lib/client-logger';

const storageKey = () => `renkei:voice:echo-cancellation`;

export function getEchoCancellation(): boolean {
  try {
    if (typeof window === 'undefined') return true;
    return window.localStorage.getItem(storageKey()) !== '0';
  } catch {
    return true;
  }
}

export function setEchoCancellation(enabled: boolean): void {
  try {
    window.localStorage.setItem(storageKey(), enabled ? '1' : '0');
  } catch {
    // why: storage is blocked (private window, quota), so the choice lasts the
    // session.
  }
}

/*
 * vendor: the ids are enumerateDevices ids, where the browser lets a page
 * choose; the output side needs AudioContext.setSinkId, which Safari lacks.
 *
 * invariant: null is the system default. An id that no longer exists (the
 * headset is off) is simply the default again where it is used, never an error.
 */

const microphoneKey = () => `renkei:voice:microphone`;
const outputKey = () => `renkei:voice:output`;

function readDevice(key: string): string | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage.getItem(key) || null;
  } catch {
    return null;
  }
}

function writeDevice(key: string, deviceId: string | null): void {
  try {
    if (deviceId) window.localStorage.setItem(key, deviceId);
    else window.localStorage.removeItem(key);
  } catch {
    // why: storage is blocked, so the choice lasts the session.
  }
}

export function getMicrophone(): string | null {
  return readDevice(microphoneKey());
}

export function setMicrophone(deviceId: string | null): void {
  writeDevice(microphoneKey(), deviceId);
}

export function getAudioOutput(): string | null {
  return readDevice(outputKey());
}

export function setAudioOutput(deviceId: string | null): void {
  writeDevice(outputKey(), deviceId);
}

export interface AudioDevice {
  id: string;
  label: string;
}

/**
 * vendor: names come only once a microphone has been allowed (before that every
 * device is a blank), so the list is asked for when a menu opens and again
 * after the microphone has been used.
 */
export async function listAudioDevices(): Promise<{
  microphones: AudioDevice[];
  outputs: AudioDevice[];
}> {
  const empty = { microphones: [], outputs: [] };
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return empty;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const named = (kind: MediaDeviceKind, fallback: string): AudioDevice[] =>
      devices
        .filter(
          (device) => device.kind === kind && device.deviceId && device.deviceId !== 'default'
        )
        .map((device, index) => ({
          id: device.deviceId,
          label: device.label || `${fallback} ${index + 1}`,
        }));
    return {
      microphones: named('audioinput', 'Microphone'),
      outputs: named('audiooutput', 'Speaker'),
    };
  } catch (error) {
    clientLogger.warn('voice', 'could not list audio devices', error);
    return empty;
  }
}
