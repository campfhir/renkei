'use client';

/**
 * invariant: the issues are guessed. A Jira key or a GitHub issue number is
 * read out of the title of the active chat's most recent pull request
 * (lib/code/issue-refs.ts's detectIssueRefs), then fetched live with the
 * signed-in person's own grant on each connector.
 *
 * why: renders nothing at all when neither resolves. No token, an API failure
 * and no reference found are the same "say nothing" case, not an error state to
 * show.
 */

import { useEffect, useState } from 'react';
import { Icon, ICONS } from '@/components/icons';
import ExternalLink from '@/components/external-link';
import { getJson } from '@/lib/fetch-json';
import Pill from './pill';
import { cardLine, issueCardsOf, type IssueCard } from './issue-cards.model';
import { buttonClass } from '@renkei/ui';

function Card({ icon, card }: { icon: string; card: IssueCard }) {
  return (
    <ExternalLink
      href={card.url}
      className={`${buttonClass('secondary')} flex min-w-0 items-center gap-2`}
    >
      <Icon path={icon} className="h-4 w-4 shrink-0 text-gray-400" />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{cardLine(card)}</span>
      </span>
      {card.sub ? <Pill tone="gray">{card.sub}</Pill> : null}
    </ExternalLink>
  );
}

export default function IssueCards({ spaceId, chatId }: { spaceId: string; chatId: string }) {
  const [cards, setCards] = useState<IssueCard[]>([]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const result = await getJson<unknown>(`/api/code/spaces/${spaceId}/chats/${chatId}/issues`);
      if (!cancelled && result.data) setCards(issueCardsOf(result.data));
    })();
    return () => {
      cancelled = true;
    };
  }, [spaceId, chatId]);

  if (cards.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-2">
      {cards.map((card) => (
        <Card key={card.label} icon={ICONS.approval} card={card} />
      ))}
    </div>
  );
}
