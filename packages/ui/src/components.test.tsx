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
  Field,
  Input,
  Notice,
  Select,
  badgeClass,
  buttonClass,
  cardClass,
  cx,
  fieldClass,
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
  it('fills softly to say a state, and outlines to label a name', () => {
    expect(badgeClass('green')).toBe(
      'rounded-full px-2.5 py-0.5 text-xs font-medium bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300'
    );
    expect(badgeClass('neutral', 'outline')).toBe(
      'rounded-full px-2 py-0.5 text-xs font-normal border border-gray-300 text-gray-600 dark:border-gray-700 dark:text-gray-400'
    );
    expect(html(<Badge tone="red">Failed</Badge>)).toContain('bg-red-100');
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
    expect(fieldClass('md', true)).not.toContain('w-full');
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
