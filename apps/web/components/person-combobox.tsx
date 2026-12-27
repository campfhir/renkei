'use client';

/**
 * The one way the app asks for a person: a box that lists people with
 * their faces and narrows as a name or an email is typed. `PersonCombobox`
 * is for one person (or, held empty, for adding people to a list the
 * screen draws itself); `PeopleCombobox` is for several, drawn as pills
 * over the box. Who is offered is lib/person-combobox.model.ts's.
 */

import { useMemo } from 'react';
import { chipClass, Combobox, type FieldSize } from '@renkei/ui';
import PersonFace from './person-face';
import {
  chosenPeople,
  personOptions,
  withoutPerson,
  withPerson,
  type PickablePerson,
} from '@/lib/person-combobox.model';

interface Shared {
  /** For a `Field`'s label to point at. */
  id?: string;
  /** Who is being chosen, for a screen reader, where no label points at the box. */
  label?: string;
  people: readonly PickablePerson[];
  /** Subjects left off the list: the ones already on it. */
  exclude?: readonly string[];
  placeholder?: string;
  uiSize?: FieldSize;
  disabled?: boolean;
  autoFocus?: boolean;
  className?: string;
}

const NOBODY: readonly string[] = [];

export function PersonCombobox({
  people,
  exclude = NOBODY,
  value,
  onChange,
  none,
  placeholder = 'Name or email',
  ...rest
}: Shared & {
  /** The chosen person's subject, or ''. */
  value: string;
  onChange: (subject: string) => void;
  /** The words for choosing nobody: "Everyone", "No owner yet". */
  none?: string;
  /** A form around it is not sent while nobody is chosen. */
  required?: boolean;
}) {
  const options = useMemo(() => personOptions(people, exclude), [people, exclude]);
  return (
    <Combobox
      {...rest}
      options={options}
      value={value}
      onChange={onChange}
      none={none}
      placeholder={placeholder}
      leading={(person) => <PersonFace subject={person.id} name={person.label} size="sm" />}
    />
  );
}

export function PeopleCombobox({
  people,
  chosen,
  onChange,
  placeholder = 'Add a person by name or email',
  disabled,
  className,
  ...rest
}: Omit<Shared, 'exclude'> & {
  /** The chosen people's subjects, in the order they were chosen. */
  chosen: readonly string[];
  onChange: (chosen: string[]) => void;
}) {
  return (
    <div className={className}>
      {chosen.length > 0 ? (
        <ul className="mb-1.5 flex flex-wrap gap-1.5">
          {chosenPeople(people, chosen).map((person) => (
            <li key={person.subject} className="max-w-full">
              <button
                type="button"
                disabled={disabled}
                aria-label={`Remove ${person.name}`}
                onClick={() => onChange(withoutPerson(chosen, person.subject))}
                className={`${chipClass()} max-w-full`}
              >
                <span className="truncate">{person.name}</span> <span aria-hidden="true">✕</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <PersonCombobox
        {...rest}
        people={people}
        exclude={chosen}
        value=""
        onChange={(subject) => onChange(withPerson(chosen, subject))}
        placeholder={placeholder}
        disabled={disabled}
      />
    </div>
  );
}
