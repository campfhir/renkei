import React from 'react';
import { redirect } from 'next/navigation';
import { cardClass } from '@renkei/ui';
import CoachTarget from '@/components/coach-marks/anchor';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { loadAccessPeople } from './people';
import PeopleList from './people-list';

/**
 * Access: everyone who has signed in or linked an account, under each
 * role they hold. A name opens the person's own page ([subject]), where
 * their roles, their connectors and what an administrator does for them
 * are.
 */
export default async function AccessPage(): Promise<React.ReactNode> {
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) redirect(`/admin`);

  const now = new Date();
  const loaded = await loadAccessPeople(now).catch(() => null);
  if (!loaded) {
    return (
      <div>
        <h2 className="mb-2 text-lg font-semibold">Error</h2>
        <p className="text-sm text-gray-600 dark:text-gray-400">
          Unable to connect to the database. Please try again later.
        </p>
      </div>
    );
  }
  const { people, roles } = loaded;

  return (
    <div className="max-w-4xl">
      <h1 className="mb-4 text-xl font-bold">Access</h1>
      <CoachTarget name="admin-access-table">
        {people.length === 0 ? (
          <div
            className={`${cardClass('lg')} text-center text-sm text-gray-600 dark:text-gray-400`}
          >
            Nobody yet — people appear when they first sign in.
          </div>
        ) : (
          <PeopleList
            roles={roles}
            now={now.toISOString()}
            people={people.map((person) => ({
              subject: person.subject,
              name: person.name,
              email: person.email,
              roleIds: [...new Set([...person.given, ...person.fromIdp])],
              external: person.external,
              unverified: person.unverified,
              deactivated: person.deactivated,
              connectors: person.grants.length,
              lastActive: person.lastActive?.toISOString() ?? null,
            }))}
          />
        )}
      </CoachTarget>
    </div>
  );
}
