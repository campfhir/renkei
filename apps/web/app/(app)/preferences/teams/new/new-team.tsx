'use client';

/**
 * A new team's page: the team's page with its name still to give, and its
 * context and people switched off until then. Saving the name makes the
 * team and opens its page, where those wake.
 */

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { recordOrNull } from '@renkei/guards';
import { Button, Input, cardClass, fieldClass } from '@renkei/ui';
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

      {/* The team's page as it will be: these wake once the name is kept. */}
      <section aria-labelledby="team-context" className={`${cardClass()} flex items-center gap-3`}>
        <h2 id="team-context" className="min-w-0 flex-1 text-sm font-semibold">
          Team context
        </h2>
        <Button variant="secondary" size="sm" disabled>
          Update with chat
        </Button>
        <Button variant="secondary" size="sm" disabled>
          Edit
        </Button>
      </section>

      <section aria-labelledby="team-people" className={`${cardClass('none')} overflow-hidden`}>
        <h2
          id="team-people"
          className="border-b border-gray-200 bg-gray-50 px-4 py-2 text-xs font-semibold tracking-wide text-gray-500 uppercase dark:border-gray-800 dark:bg-gray-900"
        >
          People
        </h2>
        <div className="flex flex-wrap items-center gap-2 px-4 py-3">
          <Input
            aria-label="Someone to ask"
            placeholder="Name or email"
            disabled
            className="min-w-0 flex-1"
          />
          <select className={fieldClass('md', true)} aria-label="Ask them in as" disabled>
            <option>As a member</option>
          </select>
          <Button disabled>Invite</Button>
        </div>
      </section>
    </div>
  );
}
