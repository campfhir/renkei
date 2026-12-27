/**
 * What each component draws, as markup: the look a variant and a size
 * stand for, that a caller's own classes are added and never replace it,
 * and the small behaviours (a button that does not submit, a label tied
 * to its control, a notice that is announced).
 */

import { renderToStaticMarkup } from 'react-dom/server';
import {
  Badge,
  Button,
  Card,
  Combobox,
  Count,
  DateInput,
  Field,
  IconButton,
  Input,
  MenuItem,
  MultiSelect,
  Notice,
  Select,
  Switch,
  TimeInput,
  badgeClass,
  badgeToneClass,
  buttonClass,
  cardClass,
  chipClass,
  countClass,
  cx,
  dialogClass,
  fieldClass,
  iconButtonClass,
  insetClass,
  menuClass,
  menuItemClass,
} from './index';

const html = renderToStaticMarkup;

describe('cx', () => {
  it('joins what is there and drops what is not', () => {
    expect(cx('p-4', false, undefined, null, '', 'w-full')).toBe('p-4 w-full');
  });
});

describe('a button', () => {
  it('is the blue primary at the usual size unless told otherwise', () => {
    expect(buttonClass()).toBe(
      'rounded-md px-3 py-1.5 text-sm bg-blue-600 font-medium text-white hover:bg-blue-700 disabled:opacity-50'
    );
  });

  it('has a smaller and a larger size, the larger with a rounder corner', () => {
    expect(buttonClass('primary', 'sm')).toContain('px-2.5 py-1 text-xs');
    expect(buttonClass('primary', 'lg')).toContain('rounded-lg px-4 py-2 text-sm');
  });

  it('is outlined when secondary and red-outlined when it cannot be taken back, in both themes', () => {
    expect(buttonClass('secondary')).toContain('border border-gray-300');
    expect(buttonClass('secondary')).toContain('dark:border-gray-700');
    expect(buttonClass('danger')).toContain('text-red-700');
    expect(buttonClass('danger')).toContain('dark:text-red-300');
    // The press that does it, in a confirm dialog, is filled.
    expect(buttonClass('dangerSolid')).toContain('bg-red-600');
  });

  it('does not submit a form unless it is asked to', () => {
    expect(html(<Button>Save</Button>)).toContain('type="button"');
    expect(html(<Button type="submit">Save</Button>)).toContain('type="submit"');
  });

  it('adds the caller’s classes to its own', () => {
    expect(html(<Button className="ml-auto">Go</Button>)).toContain(
      `class="${buttonClass()} ml-auto"`
    );
  });
});

describe('a card', () => {
  it('is a bordered box on the page’s surface, padded', () => {
    expect(cardClass()).toBe(
      'rounded-lg border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-950 p-4'
    );
    expect(cardClass('none')).not.toContain('p-4');
  });

  it('has a heading row only when it has a title or actions', () => {
    expect(html(<Card>Body</Card>)).not.toContain('<h2');
    const titled = html(
      <Card title="Power BI" actions={<span>Enabled</span>}>
        Body
      </Card>
    );
    expect(titled).toContain('<h2 class="font-semibold">Power BI</h2>');
    expect(titled).toContain('<span>Enabled</span>');
  });
});

describe('a badge', () => {
  it('fills softly to say a state, and outlines to label a name — one shape for both', () => {
    expect(badgeClass('green')).toBe(
      'rounded-full px-2 py-0.5 text-xs font-medium bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300'
    );
    expect(badgeClass('neutral', 'outline')).toBe(
      'rounded-full px-2 py-0.5 text-xs font-medium border border-gray-300 text-gray-600 dark:border-gray-700 dark:text-gray-400'
    );
    expect(html(<Badge tone="red">Failed</Badge>)).toContain('bg-red-100');
  });

  it('spells every tone the same way: a 100 fill, 800 text, and 950 with 300 in the dark', () => {
    for (const tone of [
      'green',
      'blue',
      'amber',
      'red',
      'purple',
      'indigo',
      'orange',
      'teal',
    ] as const) {
      expect(badgeToneClass(tone)).toBe(
        `bg-${tone}-100 text-${tone}-800 dark:bg-${tone}-950 dark:text-${tone}-300`
      );
    }
  });

  it('has a smaller size for a tag in a dense row', () => {
    expect(badgeClass('blue', 'soft', 'xs')).toContain('px-1.5 text-[10px] leading-4');
  });

  it('has two relatives: a count on a solid dot, and a chip that is pressed', () => {
    expect(html(<Count>3</Count>)).toContain('bg-blue-600');
    expect(countClass('amber')).toContain('bg-amber-500');
    expect(chipClass()).toContain('hover:bg-gray-100');
  });
});

describe('an icon button', () => {
  it('is named for a screen reader, and does not submit a form', () => {
    const markup = html(<IconButton label="Close">×</IconButton>);
    expect(markup).toContain('aria-label="Close"');
    expect(markup).toContain('title="Close"');
    expect(markup).toContain('type="button"');
  });

  it('is grey until the pointer is on it, in two sizes', () => {
    expect(iconButtonClass()).toBe(
      'rounded-md p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-50 dark:hover:bg-gray-800 dark:hover:text-gray-200'
    );
    expect(iconButtonClass('sm')).toContain('p-1 ');
  });
});

describe('surfaces', () => {
  it('raise a menu with a shadow, a shade lighter than a card in the dark', () => {
    expect(menuClass()).toBe(
      'rounded-lg border border-gray-200 bg-white shadow-lg dark:border-gray-700 dark:bg-gray-900'
    );
  });

  it('make a menu item a whole row to press', () => {
    const markup = html(<MenuItem>Rename</MenuItem>);
    expect(markup).toContain('w-full');
    expect(markup).toContain(menuItemClass());
  });

  it('give a dialog the roundest corner and the deepest shadow, an inset the tightest', () => {
    expect(dialogClass()).toContain('rounded-xl');
    expect(dialogClass()).toContain('shadow-xl');
    expect(insetClass()).toContain('rounded-md');
  });
});

describe('form fields', () => {
  it('look alike: an input and a select share their classes, full width', () => {
    expect(fieldClass()).toBe(
      'w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-900'
    );
    expect(fieldClass('xs')).toContain('px-2 py-1 text-xs');
    expect(html(<Input />)).toContain(`class="${fieldClass()}"`);
    expect(html(<Select />)).toContain(`class="${fieldClass()}"`);
  });

  it('have a denser size, and may be as wide as their content', () => {
    expect(fieldClass('sm')).toContain('px-2 py-1.5');
    expect(fieldClass('md', true).split(' ')).not.toContain('w-full');
    expect(fieldClass('md', true).split(' ')).toContain('max-w-full');
  });

  it('tie the label to the control, and show an error in place of the hint', () => {
    const field = html(
      <Field label="Client ID" hint="From the app registration.">
        {(id) => <Input id={id} />}
      </Field>
    );
    const id = /for="([^"]+)"/.exec(field)?.[1];
    expect(id).toBeTruthy();
    expect(field).toContain(`id="${id}"`);
    expect(field).toContain('From the app registration.');

    const wrong = html(
      <Field label="Client ID" hint="From the app registration." error="Required.">
        {(id) => <Input id={id} />}
      </Field>
    );
    expect(wrong).toContain('Required.');
    expect(wrong).not.toContain('From the app registration.');
  });
});

describe('a notice', () => {
  it('announces an error as it appears, and plain information politely', () => {
    expect(html(<Notice tone="error">Could not save.</Notice>)).toContain('role="alert"');
    expect(html(<Notice>Saved.</Notice>)).toContain('role="status"');
  });
});

describe('a multi-select box', () => {
  const options = [
    { id: 'jira', label: 'Jira', note: '2 results' },
    { id: 'notes', label: 'My notes' },
  ];

  it('says everything is included while nothing is chosen, with its list closed', () => {
    const markup = html(
      <MultiSelect
        label="Sources"
        options={options}
        chosen={[]}
        onChange={() => {}}
        placeholder="All sources"
        addHint="Add a source"
      />
    );
    expect(markup).toContain('placeholder="All sources"');
    expect(markup).toContain('role="combobox"');
    expect(markup).toContain('aria-label="Sources"');
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).not.toContain('type="checkbox"');
  });

  it('shows what is chosen as pills that say what a press on them does', () => {
    const markup = html(
      <MultiSelect
        label="Sources"
        options={options}
        chosen={['notes']}
        onChange={() => {}}
        placeholder="All sources"
        addHint="Add a source"
      />
    );
    expect(markup).toContain('aria-label="Remove My notes"');
    expect(markup).toContain(chipClass());
    expect(markup).toContain('placeholder="Add a source"');
    expect(markup).not.toContain('aria-label="Remove Jira"');
  });
});

describe('a combobox', () => {
  const options = [
    { id: 'grace', label: 'Grace Hopper', note: 'grace@example.test' },
    { id: 'alan', label: 'Alan Turing' },
  ];

  it('shows who is chosen, with its list closed', () => {
    const markup = html(
      <Combobox
        label="Person"
        options={options}
        value="grace"
        onChange={() => {}}
        none="Everyone"
      />
    );
    expect(markup).toContain('role="combobox"');
    expect(markup).toContain('aria-label="Person"');
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).toContain('value="Grace Hopper"');
    expect(markup).not.toContain('role="option"');
  });

  it('with nobody chosen says so in its own words, or leaves the box to its hint', () => {
    expect(
      html(<Combobox options={options} value="" onChange={() => {}} none="Everyone" />)
    ).toContain('value="Everyone"');
    const empty = html(
      <Combobox options={options} value="" onChange={() => {}} placeholder="Name or email" />
    );
    expect(empty).toContain('value=""');
    expect(empty).toContain('placeholder="Name or email"');
  });
});

describe('Switch', () => {
  it('says what it switches and where it stands, and does not submit a form', () => {
    const on = html(<Switch checked label="Jira for this bot" onChange={() => {}} />);
    expect(on).toContain('role="switch"');
    expect(on).toContain('aria-checked="true"');
    expect(on).toContain('aria-label="Jira for this bot"');
    expect(on).toContain('type="button"');
    expect(on).toContain('bg-green-500');
    const off = html(<Switch checked={false} label="Jira for this bot" onChange={() => {}} />);
    expect(off).toContain('aria-checked="false"');
    expect(off).not.toContain('bg-green-500');
  });
});

describe('a day and a time', () => {
  it('an empty one shows its placeholder and nothing to clear', () => {
    const day = html(<DateInput value="" onValue={() => {}} />);
    expect(day).toContain('Add a date');
    expect(day).not.toContain('Clear date');
    expect(html(<TimeInput value="" onValue={() => {}} placeholder="End of day" />)).toContain(
      'End of day'
    );
  });

  it('one with a value can be cleared, unless it is needed', () => {
    const day = html(<DateInput value="2026-12-26" onValue={() => {}} />);
    expect(day).toContain('Clear date');
    expect(day).not.toContain('Add a date');
    expect(html(<DateInput value="2026-12-26" required onValue={() => {}} />)).not.toContain(
      'Clear date'
    );
    expect(html(<TimeInput value="09:30" clearable={false} onValue={() => {}} />)).not.toContain(
      'Clear time'
    );
  });
});
