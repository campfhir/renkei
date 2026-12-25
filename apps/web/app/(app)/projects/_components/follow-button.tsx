'use client';

/** Follow a public project: one press, then into the project. */

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@renkei/ui';
import { sendJsonFull } from '@/lib/fetch-json';

export default function FollowButton({ projectId, name }: { projectId: string; name: string }) {
  const router = useRouter();
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({
    busy: false,
    error: null,
  });
  const follow = async () => {
    setState({ busy: true, error: null });
    const { error } = await sendJsonFull(`/api/projects/${projectId}/follow`, 'POST');
    if (error) {
      setState({ busy: false, error });
      return;
    }
    router.push(`/projects/${projectId}`);
    router.refresh();
  };
  return (
    <span className="flex items-center gap-2">
      {state.error ? (
        <span role="alert" className="text-xs text-red-700 dark:text-red-400">
          {state.error}
        </span>
      ) : null}
      <Button
        variant="secondary"
        size="sm"
        disabled={state.busy}
        aria-label={`Follow ${name}`}
        onClick={() => void follow()}
      >
        Follow
      </Button>
    </span>
  );
}
