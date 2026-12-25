'use client';

/**
 * The chat box on the Projects page and on a project's Chat tab, docked
 * at the bottom of the page as Home's is: the chat's own composer with
 * its model, tools, files and dictation, starting a chat on the first
 * file or send. What a send makes is project-composer.model.ts's.
 */

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Notice } from '@renkei/ui';
import { chatClient } from '@/lib/chat/client';
import type { ComposerSetup } from '@/lib/projects/composer-setup';
import { getEchoCancellation, getMicrophone } from '@/lib/voice/device-settings';
import Composer, { type ComposerSubmit } from '../../chat/_components/composer';
import ModelSelect from '../../chat/_components/model-select';
import ToolsDialog from '../../chat/_components/tools-dialog';
import { triggerCount } from '../../chat/_components/tools-dialog.model';
import {
  chatRequest,
  chatUpdate,
  composerReducer,
  initComposer,
  modelInUse,
  turnRequest,
} from './project-composer.model';

export default function ProjectComposer({
  projectId,
  placeholder,
  setup,
  tools = true,
}: {
  /** The project the chat is about; null on the Projects page. */
  projectId: string | null;
  placeholder: string;
  setup: ComposerSetup;
  /** False where the chat has the project's tools and no others: someone reading along. */
  tools?: boolean;
}) {
  const router = useRouter();
  const [state, dispatch] = useReducer(composerReducer, undefined, initComposer);
  const [toolsOpen, setToolsOpen] = useState(false);
  // Read from this device's own settings; nothing on the page shows them.
  const [echoCancellation] = useState(getEchoCancellation);
  const [microphone] = useState(getMicrophone);
  const { models, voice } = setup;
  const modelId = modelInUse(state, models, setup.preferredModelId);

  // The chat the box writes in, once a file or a send has made it.
  const started = useRef<Promise<{ chatId: string | null; error: string | null }> | null>(null);
  const picks = useRef(chatRequest(state, projectId));
  picks.current = chatRequest(state, projectId);
  const openChat = useCallback(() => {
    started.current ??= chatClient.createChat(picks.current).then(({ data, error }) => {
      const chatId = data?.chatId ?? null;
      // Not made: the next file or send tries again.
      if (!chatId) started.current = null;
      return { chatId, error };
    });
    return started.current;
  }, []);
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
    const alreadyThere = started.current !== null;
    const { chatId, error } = await openChat();
    if (!chatId) {
      dispatch({ type: 'sendFailed', error: error ?? 'The chat could not be started.' });
      return false;
    }
    const picked = alreadyThere ? await chatClient.updateChat(chatId, chatUpdate(state)) : null;
    const problem =
      picked?.error ??
      (await chatClient.sendTurn(chatId, turnRequest(input, projectId, modelId))).error;
    if (problem) {
      dispatch({ type: 'sendFailed', error: problem });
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
          sendBlocked={models.find((model) => model.id === modelId)?.limitReached ?? null}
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
          agents={{ spaceId: null, addressRequest: null }}
          tools={
            tools
              ? { count: triggerCount(state.connectors), onOpen: () => setToolsOpen(true) }
              : null
          }
          modelControl={
            models.length > 0 ? (
              <ModelSelect
                models={models}
                value={modelId}
                onChange={(id) => dispatch({ type: 'modelPicked', modelId: id })}
                thinking={state.thinking}
                onThinking={(on) => dispatch({ type: 'thinkingSet', on })}
                hasHistory={false}
              />
            ) : null
          }
          dictation={
            voice
              ? {
                  locale: voice.prefs.locale ?? voice.defaultLocale,
                  detectLanguage: voice.prefs.detectLanguage,
                  onHeard: () => {},
                  accent: voice.prefs.userAccent,
                  echoCancellation,
                  microphone,
                }
              : null
          }
        />
      </div>
      {tools ? (
        <ToolsDialog
          selected={state.connectors}
          onChange={(connectors) => dispatch({ type: 'toolsPicked', connectors })}
          open={toolsOpen}
          onOpenChange={setToolsOpen}
          trigger={false}
        />
      ) : null}
    </div>
  );
}
