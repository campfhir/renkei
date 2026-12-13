'use client';

/**
 * A space page's Settings tab: what is set once and seldom looked at
 * again. The description (a chat space's; a code space's repository
 * describes itself), the model new chats start on, the team of agents
 * a chat space's chats offer first, the tool permissions, and for the
 * owner, deleting the space. The description's rules are
 * space-about.model.ts's.
 */

import { useId, useState, type Dispatch } from 'react';
import { useRouter } from 'next/navigation';
import Modal from '@/components/modal';
import { sendJsonFull } from '@/lib/fetch-json';
import type { SpaceView as SpaceViewData } from '@/lib/chat/space-view';
import { DialogFooter } from './chat-nav';
import SpaceModel from './space-model';
import SpaceTeamCard from './space-team-card';
import SpaceToolSettings from './space-tool-settings';
import { canSave, showsSaved, type AboutAction, type AboutState } from './space-about.model';
import { buttonClass, fieldClass } from '@renkei/ui';

export default function SpaceSettings({
  initial,
  variant,
  about,
  dispatchAbout,
  onSave,
  className,
}: {
  initial: SpaceViewData;
  variant: 'chat' | 'code';
  about: AboutState;
  dispatchAbout: Dispatch<AboutAction>;
  onSave: () => void;
  className: string;
}) {
  const router = useRouter();
  const { space, role } = initial;
  const canEdit = role !== 'viewer';
  const descriptionId = useId();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);

  // A code space is deleted through the code route, which takes the
  // checkout and the environment with it.
  const remove = async () => {
    setBusy(true);
    const result = await sendJsonFull(
      variant === 'code' ? `/api/code/spaces/${space.id}` : `/api/spaces/${space.id}`,
      'DELETE'
    );
    setBusy(false);
    if (!result.error) {
      router.push(variant === 'code' ? `/code` : `/spaces`);
      router.refresh();
    }
  };

  return (
    <>
      {variant === 'code' ? null : canEdit ? (
        <section className={className}>
          <h2 className="mb-2 text-sm font-semibold">Details</h2>
          <label htmlFor={descriptionId} className="mb-1 block text-xs font-medium text-gray-500">
            Description
          </label>
          <div className="flex gap-2">
            <input
              id={descriptionId}
              value={about.fields.description}
              onChange={(event) =>
                dispatchAbout({
                  type: 'fieldTyped',
                  field: 'description',
                  value: event.target.value,
                })
              }
              placeholder="What this space is for (optional)"
              maxLength={2000}
              className={fieldClass('sm')}
            />
            <button
              type="button"
              disabled={!canSave(about, 'description')}
              onClick={onSave}
              className={buttonClass()}
            >
              {about.saving ? 'Saving…' : 'Save'}
            </button>
          </div>
          {about.saveError ? <p className="mt-1 text-sm text-red-600">{about.saveError}</p> : null}
          {showsSaved(about, 'description') ? (
            <p className="mt-1 text-xs text-gray-500">Saved.</p>
          ) : null}
        </section>
      ) : space.description ? (
        <section className={className}>
          <h2 className="mb-2 text-sm font-semibold">Details</h2>
          <p className="break-words text-sm">{space.description}</p>
        </section>
      ) : null}

      {canEdit ? <SpaceModel space={space} className={className} /> : null}

      {variant === 'code' ? null : (
        <SpaceTeamCard className={className} spaceId={space.id} canEdit={canEdit} />
      )}

      <SpaceToolSettings spaceId={space.id} className={className} />

      {role === 'owner' ? (
        <section className={className}>
          <h2 className="mb-2 text-sm font-semibold">Danger zone</h2>
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className={buttonClass('danger')}
          >
            Delete space
          </button>
        </section>
      ) : null}

      {confirmDelete ? (
        <Modal title="Delete space" onClose={() => setConfirmDelete(false)}>
          <p className="mb-3 text-sm text-gray-600 dark:text-gray-400">
            {variant === 'code'
              ? 'The space’s checkout on the sandbox, its environment variables, memory and shares are deleted — anything not pushed is lost. Chats inside it are kept and simply leave the space.'
              : "The space's files, memory and shares are deleted. Chats inside it are kept and simply leave the space."}
          </p>
          <DialogFooter
            busy={busy}
            error={null}
            label="Delete"
            danger
            onCancel={() => setConfirmDelete(false)}
            onConfirm={() => void remove()}
          />
        </Modal>
      ) : null}
    </>
  );
}
