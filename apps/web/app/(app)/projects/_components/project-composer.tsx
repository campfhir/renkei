'use client';

/**
 * The chat box on the Projects page and on a project's Chat tab, docked
 * at the bottom of the page as Home's is: the chat's own composer, starting a chat on the first file or send. What a
 * send makes is project-composer.model.ts's.
 */

import { useCallback, useEffect, useReducer, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { Notice } from '@renkei/ui';
import { chatClient } from '@/lib/chat/client';
import Composer, { type ComposerSubmit } from '../../chat/_components/composer';
import { chatRequest, composerReducer, initComposer, turnRequest } from './project-composer.model';

export interface ComposerSetup {
  /** Whether the organization keeps files, so the box takes them. */
  uploads: boolean;
  massUploadThreshold: number;
}

export default function ProjectComposer({
  projectId,
  placeholder,
  setup,
}: {
  /** The project the chat is about; null on the Projects page. */
  projectId: string | null;
  placeholder: string;
  setup: ComposerSetup;
}) {
  const router = useRouter();
  const [state, dispatch] = useReducer(composerReducer, undefined, initComposer);

  // The chat the box writes in, once a file or a send has made it.
  const started = useRef<Promise<{ chatId: string | null; error: string | null }> | null>(null);
  const openChat = useCallback(() => {
    started.current ??= chatClient.createChat(chatRequest(projectId)).then(({ data, error }) => {
      const chatId = data?.chatId ?? null;
      // Not made: the next file or send tries again.
      if (!chatId) started.current = null;
      return { chatId, error };
    });
    return started.current;
  }, [projectId]);
  const startChat = useCallback(async () => (await openChat()).chatId, [openChat]);

  // A chat made for a file nobody sent goes when the page does.
  const sent = useRef(false);
  useEffect(
    () => () => {
      if (sent.current) return;
      void started.current?.then(({ chatId }) => {
        if (chatId) void chatClient.deleteChat(chatId);
      });
    },
    []
  );

  async function send(input: ComposerSubmit): Promise<boolean> {
    dispatch({ type: 'sendStarted' });
    const { chatId, error } = await openChat();
    const problem = chatId
      ? (await chatClient.sendTurn(chatId, turnRequest(input, projectId))).error
      : (error ?? 'The chat could not be started.');
    if (!chatId || problem) {
      dispatch({ type: 'sendFailed', error: problem ?? 'The message could not be sent.' });
      return false;
    }
    sent.current = true;
    router.push(`/chat/${chatId}`);
    return true;
  }

  const onText = useCallback(() => dispatch({ type: 'typed' }), []);

  // Docked under what scrolls, on the page's own colour with a line over it, as Home's is.
  return (
    <div className="shrink-0 border-t border-gray-200 bg-gray-50 px-4 pt-3 pb-4 dark:border-gray-800 dark:bg-black">
      <div className="mx-auto w-full max-w-3xl space-y-2">
        {state.error ? <Notice tone="error">{state.error}</Notice> : null}
        <Composer
          frame="card"
          chatId={null}
          startChat={startChat}
          disabled={false}
          running={false}
          queue={[]}
          onRemoveQueued={() => {}}
          onClearQueue={() => {}}
          uploads={setup.uploads}
          massUploadThreshold={setup.massUploadThreshold}
          onSubmit={send}
          onCompact={null}
          onStop={async () => {}}
          editing={null}
          onCancelEdit={() => {}}
          onText={onText}
          idlePlaceholder={placeholder}
          modelControl={null}
        />
      </div>
    </div>
  );
}
