'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Badge, Input, MultiSelect, Select } from '@renkei/ui';
import LocalTime from '@/components/local-time';
import RecordList, { type RecordColumn } from '@/components/record-list';
import {
  isStanding,
  peopleStanding,
  peopleWith,
  personHref,
  roleOptions,
  rolesOf,
  searchText,
  STANDING_OPTIONS,
  type ListedPerson,
  type Role,
  type Standing,
} from './people-list.model';

function Name({ person }: { person: ListedPerson }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <Link
        href={personHref(person.subject)}
        className="font-medium text-blue-600 hover:underline dark:text-blue-400"
      >
        {person.name}
      </Link>
      {person.deactivated && <Badge tone="red">Deactivated</Badge>}
      {person.external && <Badge tone="neutral">External</Badge>}
      {person.unverified && <Badge tone="amber">Unverified</Badge>}
    </span>
  );
}

function Roles({ person, roles }: { person: ListedPerson; roles: Role[] }) {
  const held = rolesOf(person, roles);
  if (held.length === 0) return <span className="text-gray-500">None</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {held.map((role) => (
        <Badge key={role.id} tone="blue">
          {role.name}
        </Badge>
      ))}
    </span>
  );
}

function LastActive({ person }: { person: ListedPerson }) {
  return person.lastActive ? <LocalTime at={new Date(person.lastActive)} format="date" /> : 'Never';
}

/**
 * Everyone, with the roles they hold, under a search and a filter by
 * role. A name opens the person's own page, where what an administrator
 * does for them is. What the filter keeps is people-list.model.ts's.
 */
export default function PeopleList({
  people,
  roles,
  now,
}: {
  people: ListedPerson[];
  roles: Role[];
  /** When the page was read, as an ISO time: what "not seen for 30 days" counts from. */
  now: string;
}) {
  const [query, setQuery] = useState('');
  const [standing, setStanding] = useState<Standing>('active');
  const [chosen, setChosen] = useState<string[]>([]);
  const columns: RecordColumn<ListedPerson>[] = [
    { head: 'Name', cell: (person) => <Name person={person} /> },
    { head: 'Email', cell: (person) => (person.email === person.name ? '' : (person.email ?? '')) },
    { head: 'Roles', cell: (person) => <Roles person={person} roles={roles} /> },
    { head: 'Connectors', className: 'w-28', cell: (person) => person.connectors },
    { head: 'Last active', className: 'w-32', cell: (person) => <LastActive person={person} /> },
  ];
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-start gap-2">
        <Input
          type="search"
          aria-label="Search people"
          placeholder="Search"
          className="w-full sm:w-64"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <MultiSelect
          className="w-full sm:w-72"
          label="Roles"
          options={roleOptions(roles)}
          chosen={chosen}
          onChange={setChosen}
          placeholder="All roles"
          addHint="Add a role"
        />
        <Select
          aria-label="Show"
          className="w-full sm:w-56"
          value={standing}
          onChange={(event) => {
            if (isStanding(event.target.value)) setStanding(event.target.value);
          }}
        >
          {STANDING_OPTIONS.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </Select>
      </div>
      <RecordList
        label="People"
        rows={peopleWith(peopleStanding(people, standing, now), roles, chosen)}
        columns={columns}
        keyOf={(person) => person.subject}
        textOf={(person) => searchText(person, roles)}
        query={query}
        empty="Nobody."
        card={(person) => (
          <>
            <Name person={person} />
            {person.email && person.email !== person.name && (
              <p className="truncate text-gray-600 dark:text-gray-400">{person.email}</p>
            )}
            <div className="mt-1.5">
              <Roles person={person} roles={roles} />
            </div>
            <p className="mt-1.5 text-xs text-gray-500">
              {person.connectors} {person.connectors === 1 ? 'connector' : 'connectors'} · last
              active <LastActive person={person} />
            </p>
          </>
        )}
      />
    </div>
  );
}
