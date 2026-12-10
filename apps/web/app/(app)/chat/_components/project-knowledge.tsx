'use client';

/**
 * A project page's Knowledge tab: what every chat in the project starts
 * out knowing. The instructions (editors write them, with Refine and a
 * Save of their own; viewers read them), the files, and the memory
 * (editors add notes and forget them). The instructions' rules are
 * project-about.model.ts's, held by the page so a draft survives a look
 * at another tab.
 */

import { useId, useState, type Dispatch } from 'react';
import { useRouter } from 'next/navigation';
import LocalTime from '@/components/local-time';
import { Icon, ICONS } from '@/components/icons';
import { sendJsonFull } from '@/lib/fetch-json';
import type { ProjectView as ProjectViewData } from '@/lib/chat/project-view';
import ArtifactsCard from './artifacts-card';
import RefineModal from './refine-modal';
import {
  canRefine,
  canSave,
  instructionsLocked,
  refinedUnsaved,
  showsSaved,
  type AboutAction,
  type AboutState,
} from './project-about.model';
import { buttonClass, fieldClass } from '@renkei/ui';

const inputClass = fieldClass('sm');

export default function ProjectKnowledge({
  initial,
  variant,
  about,
  dispatchAbout,
  onSave,
  onOpenRefine,
  onRefine,
  briefUnsaved,
  className,
}: {
  initial: ProjectViewData;
  variant: 'chat' | 'code';
  about: AboutState;
  dispatchAbout: Dispatch<AboutAction>;
  onSave: () => void;
  onOpenRefine: () => void;
  onRefine: () => void;
  /** The field holds a code project's standing brief, shown but not kept yet. */
  briefUnsaved: boolean;
  className: string;
}) {
  const { project, role, files, alwaysTokens, viewerSubject, memory } = initial;
  const canEdit = role !== 'viewer';
  const instructions = about.fields.instructions;
  const instructionsId = useId();

  return (
    <>
      <section className={className}>
        {canEdit ? (
          <div>
            <div className="mb-2 flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold">
                  <label htmlFor={instructionsId}>Instructions</label>
                </h2>
                <p className="text-xs text-gray-500">
                  What every chat in this project should know and how it should behave.
                </p>
              </div>
              <button
                type="button"
                disabled={!canRefine(about)}
                onClick={onOpenRefine}
                title={
                  instructions.trim()
                    ? 'Have a model rewrite these instructions — you review it before anything is saved'
                    : 'Write some instructions first'
                }
                className={`${buttonClass('secondary', 'sm')} flex shrink-0 items-center gap-1`}
              >
                <Icon path={ICONS.sparkles} className="h-3.5 w-3.5" />
                Refine
              </button>
            </div>
            <textarea
              id={instructionsId}
              value={instructions}
              onChange={(event) =>
                dispatchAbout({
                  type: 'fieldTyped',
                  field: 'instructions',
                  value: event.target.value,
                })
              }
              readOnly={instructionsLocked(about)}
              rows={variant === 'code' ? 12 : 6}
              maxLength={20_000}
              className={`${inputClass} read-only:opacity-60`}
            />
            {about.refine.open ? (
              <RefineModal state={about} dispatch={dispatchAbout} onAsk={onRefine} />
            ) : null}
            {refinedUnsaved(about) ? (
              <span className="mt-1 block text-xs text-amber-700 dark:text-amber-400">
                Refined, not saved yet — read it over, change it as you like, then Save keeps it for
                every chat in this project.
              </span>
            ) : null}
            {briefUnsaved ? (
              <span className="mt-1 block text-xs text-amber-700 dark:text-amber-400">
                A developer’s standing brief, not saved yet — change it as you like, then Save keeps
                it for every chat in this project.
              </span>
            ) : null}
            <div className="mt-3 flex items-center gap-2">
              {about.saveError ? <p className="text-sm text-red-600">{about.saveError}</p> : null}
              {showsSaved(about, 'instructions') ? (
                <p className="text-xs text-gray-500">Saved.</p>
              ) : null}
              <button
                type="button"
                disabled={!canSave(about, 'instructions')}
                onClick={onSave}
                className={`${buttonClass()} ml-auto`}
              >
                {about.saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        ) : (
          <div className="text-sm">
            <h2 className="mb-2 text-sm font-semibold">Instructions</h2>
            {project.instructions ? (
              <p className="whitespace-pre-wrap break-words">{project.instructions}</p>
            ) : (
              <p className="text-gray-500">No instructions.</p>
            )}
          </div>
        )}
      </section>

      <ArtifactsCard
        className={className}
        projectId={project.id}
        projectName={project.name}
        files={files}
        alwaysTokens={alwaysTokens}
        canEdit={canEdit}
        viewerSubject={viewerSubject}
      />

      <ProjectMemory
        projectId={project.id}
        memory={memory}
        canEdit={canEdit}
        className={className}
      />
    </>
  );
}

/** Notes the assistant keeps across the project's chats: read, added to, forgotten. */
function ProjectMemory({
  projectId,
  memory,
  canEdit,
  className,
}: {
  projectId: string;
  memory: ProjectViewData['memory'];
  canEdit: boolean;
  className: string;
}) {
  const router = useRouter();
  const route = `/api/chat/projects/${projectId}/memory`;
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  const addNote = async () => {
    if (!note.trim()) return;
    setBusy(true);
    const result = await sendJsonFull(route, 'POST', { content: note.trim() });
    setBusy(false);
    if (!result.error) {
      setNote('');
      router.refresh();
    }
  };

  const forget = async (ids: string[] | 'all') => {
    setBusy(true);
    await sendJsonFull(route, 'DELETE', ids === 'all' ? { all: true } : { ids });
    setBusy(false);
    router.refresh();
  };

  return (
    <section className={className}>
      <div className="mb-2">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold">Memory</h2>
          {canEdit && memory.entries.length > 0 ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void forget('all')}
              className="ml-auto text-xs text-red-600 hover:underline dark:text-red-400"
            >
              Forget all
            </button>
          ) : null}
        </div>
        <p className="text-xs text-gray-500">
          Notes the assistant keeps across this project's chats.
        </p>
      </div>
      {memory.summary ? (
        <p className="mb-2 rounded-md bg-gray-50 p-2 text-sm dark:bg-gray-900">{memory.summary}</p>
      ) : null}
      {memory.entries.length === 0 ? (
        <p className="text-sm text-gray-500">Nothing remembered yet.</p>
      ) : (
        <ul className="divide-y divide-gray-200 text-sm dark:divide-gray-800">
          {memory.entries.map((entry) => (
            <li key={entry.id} className="flex items-start gap-2 py-1.5">
              <span className="min-w-0 flex-1">
                {entry.content}
                <span className="block text-xs text-gray-500">
                  <LocalTime at={entry.createdAt} format="date" />
                  {entry.authorName ? ` · ${entry.authorName}` : ''}
                </span>
              </span>
              {canEdit ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void forget([entry.id])}
                  aria-label="Forget this note"
                  className="rounded p-1 text-gray-400 hover:text-red-600"
                >
                  <Icon path={ICONS.trash} className="h-4 w-4" />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {canEdit ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void addNote();
          }}
          className="mt-2 flex gap-2"
        >
          <input
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Add a note the assistant should remember"
            maxLength={500}
            className={inputClass}
          />
          <button
            type="submit"
            disabled={busy || !note.trim()}
            className={buttonClass('secondary')}
          >
            Add
          </button>
        </form>
      ) : null}
    </section>
  );
}
