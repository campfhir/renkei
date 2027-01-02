'use client';

import { Badge } from '@renkei/ui';
import RecordList, { type RecordColumn } from '@/components/record-list';

/** Someone who holds the role, and where it came from. */
export interface Member {
  subject: string;
  name: string;
  email: string | null;
  /** An administrator gave it. */
  given: boolean;
  /** The organization's identity provider gives it at sign-in. */
  fromProvider: boolean;
}

function Source({ member }: { member: Member }) {
  return (
    <span className="flex flex-wrap gap-1">
      {member.given && <Badge tone="blue">Given</Badge>}
      {member.fromProvider && <Badge tone="neutral">From your provider</Badge>}
    </span>
  );
}

const COLUMNS: RecordColumn<Member>[] = [
  { head: 'Name', cell: (member) => member.name },
  { head: 'Email', cell: (member) => member.email ?? '' },
  { head: 'Source', className: 'w-48', cell: (member) => <Source member={member} /> },
];

/** Who holds a role: searched and paged, a table on a wide screen and cards on a narrow one. */
export default function RoleMembers({ members }: { members: Member[] }) {
  return (
    <section aria-labelledby="role-people">
      <h2 id="role-people" className="mb-2 font-semibold">
        People
      </h2>
      <RecordList
        label="People"
        rows={members}
        columns={COLUMNS}
        keyOf={(member) => member.subject}
        textOf={(member) => `${member.name} ${member.email ?? ''}`}
        empty="Nobody holds this role."
        card={(member) => (
          <>
            <p className="font-medium">{member.name}</p>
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
