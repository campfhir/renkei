'use client';

/**
 * A project's Files tab: the documents it keeps, and where. Adding one
 * sends it to the project's SharePoint folder when its manager chose
 * one, else uploads it to the person's library and puts it on the
 * project; who may do what is files-tab.model.ts's.
 */

import { useEffect, useReducer, useRef, useState } from 'react';
import { Badge, Button, Card, Notice } from '@renkei/ui';
import { sizeLabel } from '@/components/uploads/upload-table';
import { moveLabel } from '@/lib/projects/moving';
import { shortDay } from '@/lib/projects/plan';
import {
  addCall,
  attachmentId,
  choosesFolder,
  errorOf,
  filesLead,
  filesReducer,
  initFiles,
  keepsFiles,
  keptLine,
  moveCall,
  movesLine,
  offersMove,
  removeCall,
  stopCall,
  uploadUrl,
  editsDetails,
  shownTitle,
  watchesFiles,
} from './files-tab.model';
import FileDetailsForm from './file-details-form';
import FolderPicker from './folder-picker';
import type { TabProps } from './project-screen';

const MUTED = 'text-sm text-gray-600 dark:text-gray-400';
/** How often the tab looks again while a file is on its way to SharePoint. */
const WATCH_MS = 4000;
const MOVE_TONE = { waiting: 'neutral', moving: 'blue', paused: 'amber', failed: 'red' } as const;

export default function FilesTab({ state: screen, act, reread, today }: TabProps) {
  const { project, busy } = screen;
  const [state, dispatch] = useReducer(filesReducer, undefined, initFiles);
  const picker = useRef<HTMLInputElement>(null);
  const [choosing, setChoosing] = useState(false);
  const may = keepsFiles(project);
  const chooses = choosesFolder(project);
  const moves = movesLine(project);

  const [describedId, setDescribedId] = useState<string | null>(null);
  const described = project.files.find((file) => file.id === describedId) ?? null;

  const watching = watchesFiles(project);
  const look = useRef(reread);
  look.current = reread;
  useEffect(() => {
    if (!watching) return;
    const timer = window.setInterval(() => void look.current(), WATCH_MS);
    return () => window.clearInterval(timer);
  }, [watching]);
  const nameOf = (subject: string) =>
    project.members.find((member) => member.subject === subject)?.name ?? 'Someone who has left';

  const add = async (file: File) => {
    dispatch({ type: 'uploadStarted', filename: file.name });
    try {
      const response = await fetch(uploadUrl(project, file), { method: 'PUT', body: file });
      const answer: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        dispatch({
          type: 'uploadFailed',
          error: errorOf(answer) ?? 'The file could not be uploaded.',
        });
        return;
      }
      if (project.folder) {
        // SharePoint has it and the project points at it already.
        await reread();
      } else {
        const id = attachmentId(answer);
        if (!id) {
          dispatch({ type: 'uploadFailed', error: 'The file could not be uploaded.' });
          return;
        }
        await act(addCall(project.id, id));
      }
      dispatch({ type: 'uploadDone' });
    } catch {
      dispatch({ type: 'uploadFailed', error: 'The file could not be uploaded.' });
    }
  };

  return (
    <Card padding="lg" title="Files" role="region" aria-label="Files">
      <p className={MUTED}>{filesLead(project)}</p>
      <p className={`${MUTED} mt-2 flex flex-wrap items-center gap-x-3 gap-y-1`}>
        <span>
          {keptLine(project)}{' '}
          {project.folder?.url ? (
            <a
              href={project.folder.url}
              target="_blank"
              rel="noreferrer"
              className="text-blue-600 hover:underline dark:text-blue-400"
            >
              Open the folder
            </a>
          ) : null}
        </span>
        {chooses ? (
          <>
            <Button variant="quiet" size="sm" disabled={busy} onClick={() => setChoosing(true)}>
              {project.folder ? 'Change folder' : 'Keep files in SharePoint'}
            </Button>
            {project.folder ? (
              <Button
                variant="quiet"
                size="sm"
                disabled={busy}
                onClick={() => void act(stopCall(project.id))}
              >
                Keep new files in Renkei
              </Button>
            ) : null}
          </>
        ) : null}
      </p>
      {moves ? (
        <Notice tone="info" className="mt-3">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>{moves}</span>
            {offersMove(project) ? (
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => void act(moveCall(project.id))}
              >
                Move them now
              </Button>
            ) : null}
          </span>
        </Notice>
      ) : null}
      {state.error ? (
        <Notice tone="error" className="mt-3">
          {state.error}
        </Notice>
      ) : null}
      {project.files.length === 0 ? (
        <p className={`${MUTED} mt-3`}>No files yet.</p>
      ) : (
        <ul className="mt-3 divide-y divide-gray-200 dark:divide-gray-800">
          {project.files.map((file) => (
            <li
              key={file.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm"
            >
              <a
                href={file.href}
                {...(file.keptIn === 'sharepoint' ? { target: '_blank', rel: 'noreferrer' } : {})}
                className="min-w-0 flex-1 basis-full truncate font-medium sm:basis-0 text-blue-600 hover:underline dark:text-blue-400"
              >
                {file.filename}
              </a>
              {file.keptIn === 'sharepoint' ? (
                <Badge tone="blue" size="sm">
                  SharePoint
                </Badge>
              ) : null}
              {file.move ? (
                <Badge tone={MOVE_TONE[file.move.state]} size="sm">
                  {moveLabel(file.move)}
                </Badge>
              ) : null}
              <span className="text-xs text-gray-500">
                {sizeLabel(file.sizeBytes)} · {nameOf(file.addedBy)} ·{' '}
                {shortDay(file.addedAt.slice(0, 10), today)}
              </span>
              {editsDetails(project, file) ? (
                <Button
                  variant="quiet"
                  size="sm"
                  disabled={busy}
                  aria-label={`Details of ${file.filename}`}
                  onClick={() => setDescribedId(file.id)}
                >
                  Details
                </Button>
              ) : null}
              {may ? (
                <Button
                  variant="quiet"
                  size="sm"
                  disabled={busy}
                  aria-label={`Remove ${file.filename}`}
                  onClick={() => void act(removeCall(project.id, file))}
                >
                  Remove
                </Button>
              ) : null}
              {shownTitle(file) || file.description || file.tags.length > 0 || file.describing ? (
                <div className="basis-full space-y-1">
                  {shownTitle(file) ? <p className="font-medium">{shownTitle(file)}</p> : null}
                  {file.description ? <p className={MUTED}>{file.description}</p> : null}
                  {file.describing ? (
                    <p className="text-xs text-gray-500">Reading it to say what it is about…</p>
                  ) : null}
                  {file.tags.length > 0 ? (
                    <ul aria-label="Tags" className="flex flex-wrap gap-1">
                      {file.tags.map((tag) => (
                        <li key={tag}>
                          <Badge tone="neutral" size="sm">
                            {tag}
                          </Badge>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {may ? (
        <div className="mt-3">
          <input
            ref={picker}
            type="file"
            className="hidden"
            aria-label="File to add"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void add(file);
            }}
          />
          <Button
            variant="secondary"
            disabled={busy || state.uploading !== null}
            onClick={() => picker.current?.click()}
          >
            {state.uploading ? `Adding ${state.uploading}…` : 'Add a file'}
          </Button>
        </div>
      ) : null}
      {described ? (
        <FileDetailsForm
          projectId={project.id}
          file={described}
          busy={busy}
          refusal={screen.error}
          onClose={() => setDescribedId(null)}
          onSave={(call) =>
            void act(call).then((done) => (done ? setDescribedId(null) : undefined))
          }
        />
      ) : null}
      {choosing ? (
        <FolderPicker
          projectId={project.id}
          busy={busy}
          refusal={screen.error}
          onClose={() => setChoosing(false)}
          onChoose={(call) =>
            void act(call).then((done) => (done ? setChoosing(false) : undefined))
          }
        />
      ) : null}
    </Card>
  );
}
