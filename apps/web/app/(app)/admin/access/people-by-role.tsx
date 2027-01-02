'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Badge, Input } from '@renkei/ui';
import LocalTime from '@/components/local-time';
import RecordList, { type RecordColumn } from '@/components/record-list';
import { groupsOf, personHref, searchText, type ListedPerson } from './people-by-role.model';

function Name({ person }: { person: ListedPerson }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <Link
        href={personHref(person.subject)}
        className="font-medium text-blue-600 hover:underline dark:text-blue-400"
      >
        {person.name}
      </Link>
      {person.external && <Badge tone="neutral">External</Badge>}
      {person.unverified && <Badge tone="amber">Unverified</Badge>}
    </span>
  );
}

function LastActive({ person }: { person: ListedPerson }) {
  return person.lastActive ? <LocalTime at={new Date(person.lastActive)} format="date" /> : 'Never';
}

const COLUMNS: RecordColumn<ListedPerson>[] = [
  { head: 'Name', cell: (person) => <Name person={person} /> },
  { head: 'Email', cell: (person) => (person.email === person.name ? '' : (person.email ?? '')) },
  { head: 'Connectors', className: 'w-28', cell: (person) => person.connectors },
  { head: 'Last active', className: 'w-32', cell: (person) => <LastActive person={person} /> },
];

/**
 * Everyone, under each role they hold, with one search over all of it.
 * A name opens the person's own page, where what an administrator does
 * for them is. The grouping is people-by-role.model.ts's.
 */
export default function PeopleByRole({
  people,
  roles,
}: {
  people: ListedPerson[];
  roles: { id: string; name: string }[];
}) {
  const [query, setQuery] = useState('');
  const groups = groupsOf(people, roles, query);
  return (
    <div>
      <Input
        type="search"
        aria-label="Search people"
        placeholder="Search"
        className="mb-4 max-w-xs"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {groups.length === 0 && (
        <p className="text-sm text-gray-600 dark:text-gray-400">Nothing matches.</p>
      )}
      <div className="space-y-6">
        {groups.map((group) => (
          <section key={group.roleId ?? 'none'} aria-label={group.name}>
            <h2 className="mb-2 flex items-baseline gap-2 font-semibold">
              {group.roleId ? (
                <Link href={`/admin/roles/${group.roleId}`} className="hover:underline">
                  {group.name}
                </Link>
              ) : (
                group.name
              )}
              <span className="text-xs font-normal text-gray-500">{group.people.length}</span>
            </h2>
            <RecordList
              label={group.name}
              rows={group.people}
              columns={COLUMNS}
              keyOf={(person) => person.subject}
              textOf={searchText}
              query={query}
              pageSize={10}
              empty="Nobody."
              card={(person) => (
                <>
                  <Name person={person} />
                  {person.email && person.email !== person.name && (
                    <p className="truncate text-gray-600 dark:text-gray-400">{person.email}</p>
                  )}
                  <p className="mt-1 text-xs text-gray-500">
                    {person.connectors} {person.connectors === 1 ? 'connector' : 'connectors'} ·
                    last active <LastActive person={person} />
                  </p>
                </>
              )}
            />
          </section>
        ))}
      </div>
    </div>
  );
}
