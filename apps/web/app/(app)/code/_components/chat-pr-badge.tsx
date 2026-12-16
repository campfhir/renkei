'use client';

/**
 * why: fetched per row rather than carried in the space's own initial data,
 * since it means reading that chat's own transcript. The caller caps it to the
 * rows worth asking (the most recent chats), not every chat a space has ever
 * had.
 */

import { useEffect, useState } from 'react';
import { getJson } from '@/lib/fetch-json';
import { badgeOf, chatPullRequestOf, type ChatPullRequest } from './chat-pr-badge.model';
import { badgeToneClass } from '@renkei/ui';

const TONES = {
  purple: badgeToneClass('purple'),
  green: badgeToneClass('green'),
};

export default function ChatPrBadge({ chatId }: { chatId: string }) {
  const [pullRequest, setPullRequest] = useState<ChatPullRequest | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const result = await getJson<unknown>(`/api/chat/chats/${chatId}/pr-summary`);
      if (!cancelled && result.data) setPullRequest(chatPullRequestOf(result.data));
    })();
    return () => {
      cancelled = true;
    };
  }, [chatId]);

  if (!pullRequest) return null;
  const badge = badgeOf(pullRequest);
  return (
    <span
      data-testid="chat-pr-badge"
      className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium ${TONES[badge.tone]}`}
      title={badge.title}
    >
      {badge.text}
    </span>
  );
}
