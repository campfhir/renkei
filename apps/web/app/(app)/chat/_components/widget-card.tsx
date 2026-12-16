'use client';

/**
 * security: every message is checked against `event.source`. The iframe has no
 * `allow-same-origin` (sandbox="allow-scripts" alone forces an opaque origin
 * whatever its `src`), so nothing but that specific frame can ever satisfy the
 * check, whatever origin claims to send a message.
 *
 * security: the card's `tools/call` (the confirm button) is proxied to a real
 * MCP call scoped to app-only tools.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { chatClient } from '@/lib/chat/client';
import type { WidgetModelContextOutcome } from '@/lib/chat/widget-tools';
import {
  DEFAULT_HEIGHT,
  hostEffects,
  resolvedKeyOf,
  toolCallFailure,
  toolCallReply,
  toolResultNotification,
  type HostEffect,
  type Outgoing,
  type ToolResultBlock,
} from './widget-card.model';
import { openableWidgetLink } from '@/lib/widget-link';
import { reportCardError } from './card-error-report';

export default function WidgetCard({
  chatId,
  toolUseId,
  resourceUri,
  toolInput,
  result,
  onModelContext = null,
}: {
  chatId: string;
  /** invariant: the preview call this card is the result of; a failure it reports names it. */
  toolUseId: string;
  resourceUri: string;
  toolInput: unknown;
  /** invariant: the card is rendered only once the call has a tool_result block. */
  result: ToolResultBlock;
  /**
   * invariant: called when the card's decision landed, with the note row to
   * show and, when one started, the turn to stream. The thread acts on it
   * (chat-thread.tsx).
   */
  onModelContext?: ((outcome: WidgetModelContextOutcome) => void) | null;
}) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(DEFAULT_HEIGHT);
  // why: the iframe gets no `src` on the first render. The message is server
  // rendered, so an iframe with its real `src` from the start loads and runs
  // the widget bundle the instant the browser parses the HTML, well before
  // React hydrates and this component's effects run. The widget sends
  // `ui/initialize` the moment it loads, and a `postMessage` no listener was
  // attached for is gone for good: the handshake was consistently lost this
  // way. With no `src`, the only navigation happens once `ready` flips true,
  // which the effect does only after the listener is attached.
  const [ready, setReady] = useState(false);
  // invariant: true once the card has finished its handshake. From then a
  // later change to the result (below) can be pushed to it, rather than handed
  // over at `ui/notifications/initialized`.
  const initializedRef = useRef(false);

  const post = useCallback((message: Outgoing) => {
    iframeRef.current?.contentWindow?.postMessage({ jsonrpc: '2.0', ...message }, '*');
  }, []);

  // why: a decision that arrives after the card rendered (the model marking it
  // decided on the person's word: chat_widget_resolve, carried by the turn's
  // `widget_decided` event) is handed to the card as a second tool-result
  // notification. Every widget bundle re-renders from scratch on each one
  // (mcp-widgets/src/*.ts's `bridge.toolResult`) and reads `resolved` off the
  // payload as on first load, so the live buttons give way to the receipt
  // without a reload. Keyed on the receipt's content, not the block's
  // identity, so a re-render that leaves the decision as it was posts nothing.
  const resolvedKey = resolvedKeyOf(result);
  const latestResult = useRef(result);
  latestResult.current = result;
  useEffect(() => {
    if (!resolvedKey || !initializedRef.current) return;
    post(toolResultNotification(latestResult.current));
  }, [resolvedKey, post]);

  useEffect(() => {
    const run = (effect: HostEffect) => {
      switch (effect.type) {
        case 'post':
          post(effect.message);
          return;
        case 'initialized':
          initializedRef.current = true;
          return;
        case 'call-tool':
          void chatClient
            .confirmWidgetTool(chatId, effect.name, effect.args, effect.stateKey)
            .then((answer) => {
              post(toolCallReply(effect.id, answer));
              // why: a confirm that failed is told to the model too, which can
              // say why and show the card again corrected. The owner's only:
              // onModelContext is null for anyone else.
              const failure = toolCallFailure(answer);
              if (failure && onModelContext) {
                reportCardError(
                  { chatId, toolUseId, error: failure, action: effect.name },
                  onModelContext
                );
              }
            });
          return;
        case 'report-decision':
          void chatClient.reportWidgetDecision(
            chatId,
            effect.stateKey,
            effect.decision,
            effect.state
          );
          return;
        case 'open-link': {
          // security: only schemes a card has a reason to open
          // (lib/widget-link.ts).
          const url = openableWidgetLink(effect.url);
          if (url) window.open(url, '_blank', 'noopener');
          return;
        }
        case 'model-context':
          // why: best-effort, same as the card's own bridge treats it: a note
          // the server could not write at all is simply lost.
          void chatClient
            .appendWidgetModelContext(chatId, effect.text, effect.stateKey)
            .then(({ data }) => {
              if (data?.message) onModelContext?.(data);
            });
          return;
        case 'resize':
          setHeight(effect.height);
          return;
      }
    };
    const onMessage = (event: MessageEvent) => {
      const frame = iframeRef.current;
      if (!frame || event.source !== frame.contentWindow) return;
      const theme =
        document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
      hostEffects(event.data, { theme, toolInput, result }).forEach(run);
    };
    window.addEventListener('message', onMessage);
    setReady(true);
    return () => window.removeEventListener('message', onMessage);
  }, [post, toolInput, result, chatId, toolUseId, onModelContext]);

  return (
    <div className="my-2 max-w-md overflow-hidden rounded-lg border border-gray-200 dark:border-gray-700">
      <iframe
        ref={iframeRef}
        src={ready ? chatClient.widgetResourceUrl(resourceUri) : undefined}
        sandbox="allow-scripts"
        className="block w-full border-none motion-safe:transition-[height] motion-safe:duration-[120ms] motion-safe:ease-[ease]"
        style={{ height }}
        title="Preview card"
      />
    </div>
  );
}
