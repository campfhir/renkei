'use client';

/**
 * The briefing for the ear, under Home's heading: Listen plays it on the
 * page, with Pause and Stop while it does; Talk it through opens a voice
 * conversation that reads it and then listens. When each can be pressed is
 * home.model.ts's.
 */

import { Button } from '@renkei/ui';
import { Icon, ICONS } from '@/components/icons';
import type { HomeListening } from './home.model';

function Words({ icon, children }: { icon: string; children: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <Icon path={icon} className="h-4 w-4" />
      {children}
    </span>
  );
}

export default function HomeListen({
  ready,
  listening,
  onListen,
  onPause,
  onResume,
  onStop,
  onTalk,
}: {
  /** The script says what the briefing now does; not while it is being written. */
  ready: boolean;
  listening: HomeListening;
  onListen: () => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onTalk: () => void;
}) {
  const waiting = ready ? undefined : 'Ready in a moment, once your briefing is up to date';
  return (
    <div role="group" aria-label="Hear your briefing" className="flex flex-wrap gap-2">
      {listening === 'idle' ? (
        <Button variant="secondary" disabled={!ready} title={waiting} onClick={onListen}>
          <Words icon={ICONS.speaker}>Listen</Words>
        </Button>
      ) : null}
      {listening === 'getting' ? (
        <Button variant="secondary" disabled>
          <Words icon={ICONS.speaker}>Getting ready…</Words>
        </Button>
      ) : null}
      {listening === 'playing' ? (
        <Button variant="secondary" onClick={onPause}>
          <Words icon={ICONS.pause}>Pause</Words>
        </Button>
      ) : null}
      {listening === 'paused' ? (
        <Button variant="secondary" onClick={onResume}>
          <Words icon={ICONS.play}>Resume</Words>
        </Button>
      ) : null}
      {listening === 'idle' ? null : (
        <Button variant="secondary" onClick={onStop}>
          <Words icon={ICONS.stop}>Stop</Words>
        </Button>
      )}
      <Button variant="secondary" disabled={!ready} title={waiting} onClick={onTalk}>
        <Words icon={ICONS.microphone}>Talk it through</Words>
      </Button>
    </div>
  );
}
