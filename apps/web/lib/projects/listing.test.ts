import { groupedByRole, listGroupOf } from './listing';
import type { ProjectRole } from './roles';

const on = (id: string, myRole: ProjectRole, sponsors: string[] = []) => ({ id, myRole, sponsors });

describe('the Projects list', () => {
  it('lists a project once, under what the person is on it as, in the headings’ order', () => {
    const groups = groupedByRole(
      [
        on('f', 'follower'),
        on('s', 'stakeholder'),
        on('sp', 'stakeholder', ['me']),
        on('po', 'product_owner'),
        on('c', 'contributor'),
        on('m', 'manager'),
        on('m2', 'manager'),
      ],
      'me'
    );
    expect(groups.map((entry) => [entry.group, entry.projects.map((p) => p.id)])).toEqual([
      ['manager', ['m', 'm2']],
      ['contributor', ['c']],
      ['product_owner', ['po']],
      ['sponsor', ['sp']],
      ['stakeholder', ['s']],
      ['follower', ['f']],
    ]);
  });

  it('leaves out a heading with nothing under it', () => {
    expect(groupedByRole([on('c', 'contributor')], 'me').map((entry) => entry.group)).toEqual([
      'contributor',
    ]);
  });

  it('someone who works on a project they sponsor is listed by their work', () => {
    expect(listGroupOf(on('m', 'manager', ['me']), 'me')).toBe('manager');
    expect(listGroupOf(on('s', 'stakeholder', ['other']), 'me')).toBe('stakeholder');
  });
});
