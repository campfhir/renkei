'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Badge, Button, Notice } from '@renkei/ui';
import Modal from '@/components/modal';
import { useNotifications } from '@/components/notification-center';
import { PeopleCombobox } from '@/components/person-combobox';
import RecordList, { type RecordColumn } from '@/components/record-list';
import { sendJsonFull } from '@/lib/fetch-json';
import type { PickablePerson } from '@/lib/person-combobox.model';
import {
  addLabel,
  canAdd,
  canRemove,
  membersRequest,
  notAddable,
  skippedNotice,
  type Member,
} from './role-members.model';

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
 * Who holds a role: Add people opens a dialog where several are chosen
 * and added at once, and a person is taken off with their row's button. Searched and paged, a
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
  const { say } = useNotifications();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** The people chosen in the Add people dialog; null while it is closed. */
  const [adding, setAdding] = useState<string[] | null>(null);

  async function set(subjects: readonly string[], held: boolean) {
    const request = membersRequest(roleId, subjects, held);
    setBusy(true);
    setError(null);
    const answer = await sendJsonFull<{ skipped?: string[] }>(request.url, 'PUT', request.body);
    setBusy(false);
    if (answer.error !== null) {
      setError(answer.error);
      return;
    }
    const skipped = skippedNotice(answer.data?.skipped ?? [], (subject) => {
      const person = people.find((one) => one.subject === subject);
      return person?.displayName || person?.email || subject;
    });
    if (skipped) say(skipped);
    setAdding(null);
    router.refresh();
  }

  const left = new Set(notAddable(members, me));
  const addable = people.filter((person) => !left.has(person.subject));

  const remove = (member: Member) =>
    canRemove(member, me) ? (
      <Button
        variant="quiet"
        size="sm"
        disabled={busy}
        aria-label={`Remove ${member.name}`}
        onClick={() => void set([member.subject], false)}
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
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 id="role-people" className="font-semibold">
          People
        </h2>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            setError(null);
            setAdding([]);
          }}
        >
          Add people
        </Button>
      </div>
      {error && adding === null && (
        <Notice tone="error" className="mb-2">
          {error}
        </Notice>
      )}
      {adding !== null && (
        <Modal title="Add people" onClose={() => (busy ? undefined : setAdding(null))}>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (canAdd(adding, busy)) void set(adding, true);
            }}
          >
            <PeopleCombobox
              label="People"
              people={addable}
              chosen={adding}
              onChange={setAdding}
              disabled={busy}
            />
            {error && <Notice tone="error">{error}</Notice>}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" disabled={busy} onClick={() => setAdding(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!canAdd(adding, busy)}>
                {busy ? 'Adding…' : addLabel(adding)}
              </Button>
            </div>
          </form>
        </Modal>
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
