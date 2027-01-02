'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Badge, Button, Notice } from '@renkei/ui';
import { PersonCombobox } from '@/components/person-combobox';
import RecordList, { type RecordColumn } from '@/components/record-list';
import { sendJsonFull } from '@/lib/fetch-json';
import type { PickablePerson } from '@/lib/person-combobox.model';
import { canRemove, memberRequest, notAddable, type Member } from './role-members.model';

export type { Member };

function Source({ member }: { member: Member }) {
  return (
    <span className="flex flex-wrap gap-1">
      {member.given && <Badge tone="blue">Given</Badge>}
      {member.fromProvider && <Badge tone="neutral">From your provider</Badge>}
    </span>
  );
}

function Name({ member }: { member: Member }) {
  return (
    <Link
      href={`/admin/access/${encodeURIComponent(member.subject)}`}
      className="font-medium text-blue-600 hover:underline dark:text-blue-400"
    >
      {member.name}
    </Link>
  );
}

/**
 * Who holds a role: a person is added with the picker and taken off with
 * their row's button, each saved as it is made. Searched and paged, a
 * table on a wide screen and cards on a narrow one. The rules are
 * role-members.model.ts's.
 */
export default function RoleMembers({
  roleId,
  members,
  people,
  me,
}: {
  roleId: string;
  members: Member[];
  /** Everyone who could be given the role. */
  people: PickablePerson[];
  /** The administrator looking, whose own roles another gives. */
  me: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function set(subject: string, held: boolean) {
    const request = memberRequest(roleId, subject, held);
    setBusy(true);
    setError(null);
    const answer = await sendJsonFull(request.url, 'PUT', request.body);
    setBusy(false);
    if (answer.error !== null) {
      setError(answer.error);
      return;
    }
    router.refresh();
  }

  const remove = (member: Member) =>
    canRemove(member, me) ? (
      <Button
        variant="quiet"
        size="sm"
        disabled={busy}
        aria-label={`Remove ${member.name}`}
        onClick={() => void set(member.subject, false)}
      >
        Remove
      </Button>
    ) : null;

  const columns: RecordColumn<Member>[] = [
    { head: 'Name', cell: (member) => <Name member={member} /> },
    { head: 'Email', cell: (member) => member.email ?? '' },
    { head: 'Source', className: 'w-44', cell: (member) => <Source member={member} /> },
    { head: '', className: 'w-24 text-right', cell: remove },
  ];

  return (
    <section aria-labelledby="role-people">
      <h2 id="role-people" className="mb-2 font-semibold">
        People
      </h2>
      <div className="mb-3 max-w-xs">
        <PersonCombobox
          label="Add a person"
          placeholder="Add a person"
          people={people}
          exclude={notAddable(members, me)}
          value=""
          onChange={(subject) => {
            if (subject) void set(subject, true);
          }}
        />
      </div>
      {error && (
        <Notice tone="error" className="mb-2">
          {error}
        </Notice>
      )}
      <RecordList
        label="People"
        rows={members}
        columns={columns}
        keyOf={(member) => member.subject}
        textOf={(member) => `${member.name} ${member.email ?? ''}`}
        empty="Nobody holds this role."
        card={(member) => (
          <>
            <div className="flex items-start justify-between gap-2">
              <Name member={member} />
              {remove(member)}
            </div>
            {member.email && (
              <p className="truncate text-gray-600 dark:text-gray-400">{member.email}</p>
            )}
            <div className="mt-1.5">
              <Source member={member} />
            </div>
          </>
        )}
      />
    </section>
  );
}
