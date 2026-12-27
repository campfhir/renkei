/**
 * Choosing a person, anywhere in the app (components/person-combobox.tsx): how a
 * person reads in the list, who is left off it, and what choosing and
 * taking out do to a list of several. How the box itself behaves is
 * `@renkei/ui`'s combobox.model.ts.
 */

import type { ComboboxOption } from '@renkei/ui/pure';

export interface PickablePerson {
  subject: string;
  /** Null for someone known only by their address. */
  displayName: string | null;
  /** Null where the screen does not know it. */
  email: string | null;
  /** What tells them apart on this screen, said in place of the email: their role. */
  note?: string;
}

/** What a person is called: their name, else their email. */
export function personLabel(person: PickablePerson): string {
  return person.displayName || person.email || 'Someone';
}

/**
 * The people the list offers, in the order given, less the ones left out.
 * The email under a name tells two of a name apart; it is not said twice
 * for someone with no name.
 */
export function personOptions(
  people: readonly PickablePerson[],
  exclude: readonly string[] = []
): ComboboxOption[] {
  return people
    .filter((person) => !exclude.includes(person.subject))
    .map((person) => {
      const note = person.note ?? (person.displayName ? person.email : null);
      return { id: person.subject, label: personLabel(person), ...(note ? { note } : {}) };
    });
}

/** The several people chosen, named; one who is no longer listed is kept, by their id. */
export function chosenPeople(
  people: readonly PickablePerson[],
  chosen: readonly string[]
): { subject: string; name: string }[] {
  return chosen.map((subject) => {
    const person = people.find((each) => each.subject === subject);
    return { subject, name: person ? personLabel(person) : subject };
  });
}

/** One more person chosen, last; choosing someone twice is choosing them once. */
export function withPerson(chosen: readonly string[], subject: string): string[] {
  return chosen.includes(subject) ? [...chosen] : [...chosen, subject];
}

/** The rest, with this person taken out. */
export function withoutPerson(chosen: readonly string[], subject: string): string[] {
  return chosen.filter((each) => each !== subject);
}
