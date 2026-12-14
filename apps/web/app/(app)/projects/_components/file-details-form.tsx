'use client';

/**
 * The dialog that says what one of a project's SharePoint files is
 * about. What it starts from and what Save sends is
 * file-details-form.model.ts's.
 */

import { useReducer } from 'react';
import { Button, Field, Input, Notice, Textarea } from '@renkei/ui';
import Modal from '@/components/modal';
import type { ProjectFileView } from '@/lib/projects/asking';
import { detailsCall, detailsReducer, initDetails } from './file-details-form.model';
import type { Call } from './project-screen.model';

export default function FileDetailsForm({
  projectId,
  file,
  busy,
  refusal,
  onSave,
  onClose,
}: {
  projectId: string;
  file: ProjectFileView;
  busy: boolean;
  /** Why the last save was not taken; null when nothing was refused. */
  refusal: string | null;
  onSave: (call: Call) => void;
  onClose: () => void;
}) {
  const [form, dispatch] = useReducer(detailsReducer, file, initDetails);
  const call = detailsCall(projectId, file, form);

  return (
    <Modal title="File details" subtitle={file.filename} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (call) onSave(call);
        }}
      >
        {refusal ? <Notice tone="error">{refusal}</Notice> : null}
        <Field
          label="Title"
          hint="Written to the file’s Title in SharePoint. The file keeps its name."
        >
          {(id) => (
            <Input
              id={id}
              value={form.title}
              maxLength={255}
              onChange={(event) =>
                dispatch({ type: 'typed', field: 'title', value: event.target.value })
              }
            />
          )}
        </Field>
        <Field label="Description">
          {(id) => (
            <Textarea
              id={id}
              rows={3}
              value={form.description}
              maxLength={600}
              onChange={(event) =>
                dispatch({ type: 'typed', field: 'description', value: event.target.value })
              }
            />
          )}
        </Field>
        <Field label="Tags" hint="Separated by commas.">
          {(id) => (
            <Input
              id={id}
              value={form.tags}
              onChange={(event) =>
                dispatch({ type: 'typed', field: 'tags', value: event.target.value })
              }
            />
          )}
        </Field>
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={!call || busy}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}
