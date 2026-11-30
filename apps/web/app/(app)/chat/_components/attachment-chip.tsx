'use client';

import { Icon, ICONS } from '@/components/icons';
import DownloadLink from '@/components/download-link';
import { chatClient } from '@/lib/chat/client';
import type { AttachmentView } from '@/lib/chat/views';
import { sizeOf } from './composer.model';
import { badgeClass } from '@renkei/ui';

export default function AttachmentChip({
  attachment,
  onRemove,
}: {
  attachment: AttachmentView;
  onRemove?: () => void;
}) {
  return (
    <span
      className={`${badgeClass('neutral', 'outline')} inline-flex max-w-full items-center gap-1`}
    >
      <Icon path={ICONS.paperclip} className="h-3.5 w-3.5 shrink-0 text-gray-400" />
      <DownloadLink
        href={chatClient.attachmentUrl(attachment.id)}
        filename={attachment.filename}
        className="truncate hover:underline"
        title={`${attachment.filename} · ${sizeOf(attachment.sizeBytes)}`}
      >
        {attachment.filename}
      </DownloadLink>
      <span className="text-gray-400">{sizeOf(attachment.sizeBytes)}</span>
      {onRemove ? (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${attachment.filename}`}
          className="rounded-full p-0.5 text-gray-400 hover:bg-gray-200 hover:text-gray-700 dark:hover:bg-gray-800"
        >
          <Icon path={ICONS.close} className="h-3 w-3" />
        </button>
      ) : null}
    </span>
  );
}
