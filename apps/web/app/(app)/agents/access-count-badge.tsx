'use client';

import { useEffect, useState } from 'react';
import { badgeClass } from '@renkei/ui';

export default function AccessCountBadge({ agentId }: { agentId: string }) {
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    const fetchCount = async () => {
      try {
        const response = await fetch(`/api/agents/${agentId}/access-count`);
        if (!response.ok) return;
        const data: { count?: number } = await response.json().catch(() => ({}));
        setCount(data.count ?? 0);
      } catch {
        // why: fail silently if the endpoint doesn't exist.
      }
    };
    void fetchCount();
  }, [agentId]);

  if (count === null || count === 0) return null;

  return (
    <span
      title={`${count} ${count === 1 ? 'colleague' : 'colleagues'} can read and edit this bot`}
      className={`${badgeClass('green')} shrink-0`}
    >
      Shared with {count}
    </span>
  );
}
