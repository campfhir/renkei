'use client';

/**
 * From the library: attach one artifact to one of the viewer's spaces,
 * choosing how that space's chats use it. The space page's picker
 * (attach-artifacts-modal.tsx) is the same act from the other side.
 */

import { useState } from 'react';
import Modal from '@/components/modal';
import { chatClient } from '@/lib/chat/client';
import type { LibraryItem } from '@/lib/chat/artifact-library';
import { DialogFooter } from './chat-nav';
import { ModeToggle, type Mode } from './artifact-bits';
import { fieldClass } from '@renkei/ui';

export default function AttachToSpaceModal({
  item,
  spaces,
  onDone,
  onClose,
}: {
  item: LibraryItem;
  spaces: { id: string; name: string; kind: string }[];
  onDone: () => void;
  onClose: () => void;
}) {
  const open = spaces.filter((space) => !item.spaces.some((used) => used.id === space.id));
  const [spaceId, setSpaceId] = useState(open[0]?.id ?? '');
  const [mode, setMode] = useState<Mode>('on_demand');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const attach = async () => {
    if (!spaceId) return;
    setBusy(true);
    setError(null);
    const result = await chatClient.attachArtifact(spaceId, item.id, mode);
    setBusy(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    onDone();
    onClose();
  };

  return (
    <Modal title={`Attach ${item.filename}`} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void attach();
        }}
        className="space-y-3 text-sm"
      >
        {open.length === 0 ? (
          <p className="text-gray-500">It is attached to every space you can edit.</p>
        ) : (
          <>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-500">Space</span>
              <select
                value={spaceId}
                onChange={(event) => setSpaceId(event.target.value)}
                className={fieldClass('sm')}
              >
                {open.map((space) => (
                  <option key={space.id} value={space.id}>
                    {space.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-gray-500">Its chats use it</span>
              <ModeToggle label="How the space's chats use it" value={mode} onChange={setMode} />
            </div>
          </>
        )}
        <DialogFooter
          busy={busy || open.length === 0}
          error={error}
          label="Attach"
          onCancel={onClose}
        />
      </form>
    </Modal>
  );
}
