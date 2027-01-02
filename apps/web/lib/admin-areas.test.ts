import { adminSections, adminSectionsFor } from './admin-areas';

const hrefs = (held: string[]) =>
  adminSectionsFor(held).flatMap((section) => section.areas.map((area) => area.href));

describe('the Organization areas a person is shown', () => {
  it('are all of them for an administrator', () => {
    expect(adminSectionsFor(['*'])).toEqual(adminSections());
  });

  it('are the ones their part of the organization covers, and no empty section', () => {
    const people = hrefs(['organization.people']);
    expect(people).toEqual(
      expect.arrayContaining(['/admin/access', '/admin/roles', '/admin/requests'])
    );
    expect(people).not.toContain('/admin/invites');
    expect(people).not.toContain('/admin/sign-in');
    expect(hrefs(['organization.invite'])).toEqual(['/admin/invites']);
    expect(adminSectionsFor(['organization.invite'])).toHaveLength(1);
  });

  it('are none for someone who runs no part of it', () => {
    expect(hrefs(['chat.use', 'projects.use'])).toEqual([]);
  });
});
