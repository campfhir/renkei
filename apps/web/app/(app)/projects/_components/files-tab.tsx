'use client';

/**
 * A project's Files tab: the documents it keeps, and where. Adding one
 * sends it to the project's SharePoint folder when its manager chose
 * one, else uploads it to the person's library and puts it on the
 * project; who may do what is files-tab.model.ts's.
 */

import { useReducer, useRef, useState } from 'react';
import { Badge, Button, Card, Notice } from '@renkei/ui';
import { sizeLabel } from '@/components/uploads/upload-table';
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
  removeCall,
  stopCall,
  uploadUrl,
} from './files-tab.model';
import FolderPicker from './folder-picker';
import type { TabProps } from './project-screen';

const MUTED = 'text-sm text-gray-600 dark:text-gray-400';

export default function FilesTab({ state: screen, act, reread, today }: TabProps) {
  const { project, busy } = screen;
  const [state, dispatch] = useReducer(filesReducer, undefined, initFiles);
  const picker = useRef<HTMLInputElement>(null);
  const [choosing, setChoosing] = useState(false);
  const may = keepsFiles(project);
  const chooses = choosesFolder(project);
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
              <span className="text-xs text-gray-500">
                {sizeLabel(file.sizeBytes)} · {nameOf(file.addedBy)} ·{' '}
                {shortDay(file.addedAt.slice(0, 10), today)}
              </span>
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
