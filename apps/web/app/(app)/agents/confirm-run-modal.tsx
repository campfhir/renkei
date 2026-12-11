'use client';

/**
 * The guard on starting a task by hand: the bot already has a task up next
 * or under way, so a second press needs a beat before it lines up another
 * one behind it. Shared by the bots list and a bot's own page — both call
 * invokeAgentRun and open this on `needs-confirm`.
 */

import Modal from '@/components/modal';
import { Button } from '@renkei/ui';

export default function ConfirmRunModal({
  agentName,
  message,
  busy,
  onConfirm,
  onCancel,
}: {
  agentName: string;
  message: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal title="Already working on a task" onClose={onCancel}>
      <p className="text-sm text-gray-600 dark:text-gray-400">
        {message} Starting another task for &ldquo;{agentName}&rdquo; now means it has two — the new
        one waits and starts once the current one finishes.
      </p>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button onClick={onConfirm} disabled={busy}>
          {busy ? 'Starting…' : 'Start anyway'}
        </Button>
      </div>
    </Modal>
  );
}
