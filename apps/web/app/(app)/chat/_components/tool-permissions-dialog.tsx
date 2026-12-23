'use client';

/**
 * "Tool permissions", from the chat's "More" menu: what single tools may do
 * in this chat (chat-tool-answers.tsx). Which connectors the chat uses at
 * all is the composer's Tools dialog (tools-dialog.tsx).
 */

import Modal from '@/components/modal';
import ChatToolAnswers from './chat-tool-answers';

export default function ToolPermissionsDialog({
  chatId,
  onClose,
}: {
  chatId: string;
  onClose: () => void;
}) {
  return (
    <Modal title="Tool permissions" onClose={onClose}>
      <ChatToolAnswers chatId={chatId} />
    </Modal>
  );
}
