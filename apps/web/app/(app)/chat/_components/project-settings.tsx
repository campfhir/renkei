'use client';

/**
 * A project page's Settings tab: what is set once and seldom looked at
 * again. The description (a chat project's; a code project's repository
 * describes itself) and the model new chats start on, the team of agents
 * a chat project's chats offer first, the tool permissions, and for the
 * owner, deleting the project. The description's rules are
 * project-about.model.ts's.
 */

import { useId, useState, type Dispatch } from 'react';
import { useRouter } from 'next/navigation';
import Modal from '@/components/modal';
import { sendJsonFull } from '@/lib/fetch-json';
import type { ProjectView as ProjectViewData } from '@/lib/chat/project-view';
import { DialogFooter } from './chat-nav';
import ProjectModel from './project-model';
import ProjectTeamCard from './project-team-card';
import ProjectToolSettings from './project-tool-settings';
import { canSave, showsSaved, type AboutAction, type AboutState } from './project-about.model';
import { buttonClass, fieldClass } from '@renkei/ui';

export default function ProjectSettings({
  initial,
  variant,
  about,
  dispatchAbout,
  onSave,
  className,
}: {
  initial: ProjectViewData;
  variant: 'chat' | 'code';
  about: AboutState;
  dispatchAbout: Dispatch<AboutAction>;
  onSave: () => void;
  className: string;
}) {
  const router = useRouter();
  const { project, role } = initial;
  const canEdit = role !== 'viewer';
  const descriptionId = useId();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);

  // A code project is deleted through the code route, which takes the
  // checkout and the environment with it.
  const remove = async () => {
    setBusy(true);
    const result = await sendJsonFull(
      variant === 'code' ? `/api/code/projects/${project.id}` : `/api/chat/projects/${project.id}`,
      'DELETE'
    );
    setBusy(false);
    if (!result.error) {
      router.push(variant === 'code' ? `/code` : `/chat/projects`);
      router.refresh();
    }
  };

  return (
    <>
      {canEdit ? (
        <section className={className}>
          <h2 className="mb-2 text-sm font-semibold">Details</h2>
          <div className="space-y-3">
            {variant === 'code' ? null : (
              <div>
                <label
                  htmlFor={descriptionId}
                  className="mb-1 block text-xs font-medium text-gray-500"
                >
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
                    placeholder="What this project is for (optional)"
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
                {about.saveError ? (
                  <p className="mt-1 text-sm text-red-600">{about.saveError}</p>
                ) : null}
                {showsSaved(about, 'description') ? (
                  <p className="mt-1 text-xs text-gray-500">Saved.</p>
                ) : null}
              </div>
            )}
            <ProjectModel project={project} />
          </div>
        </section>
      ) : project.description && variant !== 'code' ? (
        <section className={className}>
          <h2 className="mb-2 text-sm font-semibold">Details</h2>
          <p className="break-words text-sm">{project.description}</p>
        </section>
      ) : null}

      {variant === 'code' ? null : (
        <ProjectTeamCard className={className} projectId={project.id} canEdit={canEdit} />
      )}

      <ProjectToolSettings projectId={project.id} className={className} />

      {role === 'owner' ? (
        <section className={className}>
          <h2 className="mb-2 text-sm font-semibold">Danger zone</h2>
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className={buttonClass('danger')}
          >
            Delete project
          </button>
        </section>
      ) : null}

      {confirmDelete ? (
        <Modal title="Delete project" onClose={() => setConfirmDelete(false)}>
          <p className="mb-3 text-sm text-gray-600 dark:text-gray-400">
            {variant === 'code'
              ? 'The project’s checkout on the sandbox, its environment variables, memory and shares are deleted — anything not pushed is lost. Chats inside it are kept and simply leave the project.'
              : "The project's files, memory and shares are deleted. Chats inside it are kept and simply leave the project."}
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
