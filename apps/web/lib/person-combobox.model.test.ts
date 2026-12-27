import {
  chosenPeople,
  personOptions,
  withoutPerson,
  withPerson,
  type PickablePerson,
} from './person-combobox.model';

const GRACE: PickablePerson = {
  subject: 'grace',
  displayName: 'Grace Hopper',
  email: 'grace@example.test',
};
const SAM: PickablePerson = { subject: 'sam', displayName: null, email: 'sam@example.test' };
const KAT: PickablePerson = { subject: 'kat', displayName: 'Katherine Johnson', email: null };

describe('the people offered', () => {
  it('read by name with their email under it, or by email alone', () => {
    expect(personOptions([GRACE, SAM, KAT])).toEqual([
      { id: 'grace', label: 'Grace Hopper', note: 'grace@example.test' },
      { id: 'sam', label: 'sam@example.test' },
      { id: 'kat', label: 'Katherine Johnson' },
    ]);
  });

  it('read with what the screen knows them by, where it says so: a role', () => {
    expect(personOptions([{ ...KAT, note: 'Contributor' }])).toEqual([
      { id: 'kat', label: 'Katherine Johnson', note: 'Contributor' },
    ]);
  });

  it('leave out whoever is already on the list', () => {
    expect(personOptions([GRACE, SAM], ['grace']).map((option) => option.id)).toEqual(['sam']);
  });
});

describe('choosing several', () => {
  it('adds a person last, and only once', () => {
    expect(withPerson(['grace'], 'sam')).toEqual(['grace', 'sam']);
    expect(withPerson(['grace', 'sam'], 'grace')).toEqual(['grace', 'sam']);
  });

  it('takes a person out and leaves the rest', () => {
    expect(withoutPerson(['grace', 'sam'], 'grace')).toEqual(['sam']);
  });

  it('names who is chosen, and keeps someone who has left the directory', () => {
    expect(chosenPeople([GRACE], ['gone', 'grace'])).toEqual([
      { subject: 'gone', name: 'gone' },
      { subject: 'grace', name: 'Grace Hopper' },
    ]);
  });
});
