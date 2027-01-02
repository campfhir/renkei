'use client';

import { useEffect, useRef } from 'react';
import {
  groupLocked,
  groupTick,
  locked,
  pick,
  pickGroup,
  ticked,
  type ChecklistGroup,
} from './permission-checklist.model';

/** A group's box, which shows in between when only some of the group is ticked. */
function GroupBox({
  group,
  picked,
  given,
  onChange,
}: {
  group: ChecklistGroup;
  picked: readonly string[];
  given: readonly string[];
  onChange: (picked: string[]) => void;
}) {
  const box = useRef<HTMLInputElement>(null);
  const tick = groupTick(group, picked, given);
  useEffect(() => {
    if (box.current) box.current.indeterminate = tick === 'some';
  }, [tick]);
  return (
    <label className="flex items-center gap-2 text-sm font-semibold">
      <input
        ref={box}
        type="checkbox"
        checked={tick === 'all'}
        disabled={groupLocked(group, given)}
        onChange={() => onChange(pickGroup(picked, group, given))}
        aria-label={`All of ${group.group}`}
      />
      {group.group}
    </label>
  );
}

/**
 * Permissions by group, picked one at a time or a group at once. `given`
 * is what something else already gives (a person's roles): ticked, and
 * not changed here. The rules are permission-checklist.model.ts's.
 */
export default function PermissionChecklist({
  groups,
  picked,
  given = [],
  onChange,
}: {
  groups: readonly ChecklistGroup[];
  picked: readonly string[];
  given?: readonly string[];
  onChange: (picked: string[]) => void;
}) {
  return (
    <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
      {groups.map((group) => (
        <fieldset key={group.group} data-testid={`permissions-${group.group}`}>
          <legend className="sr-only">{group.group}</legend>
          <GroupBox group={group} picked={picked} given={given} onChange={onChange} />
          <div className="mt-1 ml-6">
            {group.permissions.map(({ id, label }) => (
              <label key={id} className="flex items-center gap-2 py-0.5 text-sm">
                <input
                  type="checkbox"
                  checked={ticked(id, picked, given)}
                  disabled={locked(id, given)}
                  onChange={(event) => onChange(pick(picked, id, event.target.checked, given))}
                />
                <span className={locked(id, given) ? 'text-gray-500' : undefined}>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>
      ))}
    </div>
  );
}
