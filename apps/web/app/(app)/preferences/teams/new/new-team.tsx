'use client';

/**
 * A new team's page: the team's page with only its name to give. Saving
 * the name makes the team and opens its page, where people are asked in
 * and its context is written.
 */

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { recordOrNull } from '@renkei/guards';
import { sendTeams as send } from '@/lib/teams/client';
import TeamName from '../team-name';

export default function NewTeam() {
  const router = useRouter();
  return (
    <div className="space-y-4">
      <header>
        <Link
          href="/preferences/teams"
          className="text-xs text-gray-500 hover:underline dark:text-gray-400"
        >
          Teams
        </Link>
        <div className="mt-1 flex">
          <TeamName
            name=""
            canEdit
            onCancel={() => router.push('/preferences/teams')}
            onSave={async (request) => {
              const result = await send('/api/teams', 'POST', request);
              const made = recordOrNull(result.body);
              if (!result.ok || typeof made?.id !== 'string') {
                const problem = made?.error;
                return { problem: typeof problem === 'string' ? problem : 'That did not work.' };
              }
              router.replace(`/preferences/teams/${made.id}`);
              return { name: request.name };
            }}
          />
        </div>
      </header>
    </div>
  );
}
