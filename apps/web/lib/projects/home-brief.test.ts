import { projectsBrief } from './home-brief';

jest.mock('./projects', () => ({ loadProjects: jest.fn() }));

const project = (extra = {}) => ({
  id: 'p1',
  name: 'Client portal',
  goal: 'Clients onboard themselves',
  myRole: 'contributor' as const,
  milestones: [
    {
      id: 'm1',
      name: 'Design',
      dueDate: '2026-12-18',
      doneOn: null,
      color: null,
      deliverables: [],
    },
  ],
  closed: null,
  ...extra,
});

describe('what goes with a message from the Projects page', () => {
  it('is a line for each running project: its id, the person’s role, how it stands, what is next', () => {
    expect(projectsBrief([project()], '2026-12-10')).toBe(
      '- Client portal (id p1); you are its contributor; planning; next: Design, due 2026-12-18; goal: Clients onboard themselves'
    );
  });

  it('leaves out a project that ended, and is nothing with none running', () => {
    const closed = { as: 'completed' as const, at: '', by: null, note: null, archived: false };
    expect(projectsBrief([project({ closed })], '2026-12-10')).toBeNull();
    expect(projectsBrief([], '2026-12-10')).toBeNull();
  });
});
