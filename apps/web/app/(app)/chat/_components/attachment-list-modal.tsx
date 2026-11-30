'use client';

import { Icon, ICONS } from '@/components/icons';
import DownloadLink from '@/components/download-link';
import { chatClient } from '@/lib/chat/client';
import type { AttachmentView } from '@/lib/chat/views';
import { extractStatusLabel, sizeOf } from './composer.model';
import { buttonClass, iconButtonClass } from '@renkei/ui';
import Modal from '@/components/modal';

/** Every file attached to the message being written, when there are too many for chips. */
export default function AttachmentListModal({
  attachments,
  onRemove,
  onClose,
}: {
  attachments: AttachmentView[];
  onRemove: (attachment: AttachmentView) => void;
  onClose: () => void;
}) {
  return (
    <Modal
      title={`Attached files (${attachments.length})`}
      label="Attached files"
      onClose={onClose}
    >
      <ul className="mt-3 min-h-0 flex-1 divide-y divide-gray-100 overflow-y-auto text-sm dark:divide-gray-900">
        {attachments.map((attachment) => {
          const status = extractStatusLabel(attachment.extractStatus);
          return (
            <li key={attachment.id} className="flex items-center gap-2 py-2">
              <Icon path={ICONS.paperclip} className="h-4 w-4 shrink-0 text-gray-400" />
              <DownloadLink
                href={chatClient.attachmentUrl(attachment.id)}
                filename={attachment.filename}
                className="min-w-0 flex-1 truncate hover:underline"
                title={attachment.filename}
              >
                {attachment.filename}
              </DownloadLink>
              {status ? (
                <span className="shrink-0 text-xs text-amber-700 dark:text-amber-400">
                  {status}
                </span>
              ) : null}
              <span className="shrink-0 text-xs text-gray-400">{sizeOf(attachment.sizeBytes)}</span>
              <button
                type="button"
                onClick={() => onRemove(attachment)}
                aria-label={`Remove ${attachment.filename}`}
                className={`${iconButtonClass('sm')} shrink-0`}
              >
                <Icon path={ICONS.close} className="h-3.5 w-3.5" />
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mt-3 flex justify-end">
        <button type="button" onClick={onClose} className={buttonClass('secondary')}>
          Done
        </button>
      </div>
    </Modal>
  );
}
