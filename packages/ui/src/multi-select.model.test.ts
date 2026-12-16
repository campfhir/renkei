import {
  chosenOptions,
  matchingOptions,
  multiSelectKey,
  toggledChoice,
  type MultiSelectOption,
} from './multi-select.model';

const OPTIONS: MultiSelectOption[] = [
  { id: 'jira', label: 'Jira' },
  { id: 'confluence', label: 'Confluence' },
  { id: 'notes', label: 'My notes' },
];

describe('a multi-select box', () => {
  it('lists every option until a word is typed, then those whose label holds it', () => {
    expect(matchingOptions(OPTIONS, '')).toEqual(OPTIONS);
    expect(matchingOptions(OPTIONS, '  ')).toEqual(OPTIONS);
    expect(matchingOptions(OPTIONS, 'NO').map((option) => option.id)).toEqual(['notes']);
    expect(matchingOptions(OPTIONS, 'zoom')).toEqual([]);
  });

  it('a tick adds an option after the ones already chosen; a second tick takes it out', () => {
    expect(toggledChoice([], 'jira')).toEqual(['jira']);
    expect(toggledChoice(['jira'], 'notes')).toEqual(['jira', 'notes']);
    expect(toggledChoice(['jira', 'notes'], 'jira')).toEqual(['notes']);
  });

  it('shows what is chosen in the order it was chosen, skipping an option that is gone', () => {
    expect(chosenOptions(OPTIONS, ['notes', 'gone', 'jira']).map((option) => option.label)).toEqual(
      ['My notes', 'Jira']
    );
  });

  it('Escape closes the list', () => {
    expect(multiSelectKey('Escape', 'ji', [], OPTIONS)).toEqual({ type: 'close' });
  });

  it('Enter takes the one option the typed word leaves, and nothing while it leaves several or none', () => {
    expect(multiSelectKey('Enter', 'conf', [], [OPTIONS[1]])).toEqual({
      type: 'toggle',
      id: 'confluence',
    });
    expect(multiSelectKey('Enter', 'i', [], OPTIONS)).toBeNull();
    expect(multiSelectKey('Enter', 'zoom', [], [])).toBeNull();
    // why: an empty box with one option is not a choice somebody made.
    expect(multiSelectKey('Enter', '', [], [OPTIONS[0]])).toBeNull();
  });

  it('Backspace in an empty box takes out the option chosen last; with a word typed it edits the word', () => {
    expect(multiSelectKey('Backspace', '', ['jira', 'notes'], OPTIONS)).toEqual({
      type: 'remove',
      id: 'notes',
    });
    expect(multiSelectKey('Backspace', 'j', ['jira'], OPTIONS)).toBeNull();
    expect(multiSelectKey('Backspace', '', [], OPTIONS)).toBeNull();
  });
});
