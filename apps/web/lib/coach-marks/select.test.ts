import { COACH_MARK_TOURS } from './tours';
import type { CoachAnchor } from './anchors';
import { isEligible, isSettled, pickAutoStartTour, stateLabel, toursFor } from './select';
import type { CoachMarkProgressView, CoachMarkTour } from './types';

const tour = (over: Partial<CoachMarkTour> & { id: string }): CoachMarkTour => ({
  area: 'Workspace',
  version: 1,
  title: over.id,
  description: '',
  startPath: '/',
  autoStart: true,
  audience: 'everyone',
  steps: [{ id: 'one', title: 'One', body: 'One.' }],
  ...over,
});

const row = (over: Partial<CoachMarkProgressView> & { tourId: string }): CoachMarkProgressView => ({
  version: 1,
  status: 'completed',
  stepReached: 0,
  stepsTotal: 1,
  viewCount: 1,
  completedCount: 1,
  dismissedCount: 0,
  firstViewedAt: '2026-01-01T00:00:00.000Z',
  lastViewedAt: '2026-01-01T00:00:00.000Z',
  completedAt: '2026-01-01T00:00:00.000Z',
  dismissedAt: null,
  reportedAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

/** Someone who uses the app, and someone who also runs the organization. */
const USER = ['chat.use', 'bots.use', 'projects.use', 'connectors.use'];
const EVERYTHING = ['*'];

const progressOf = (...rows: CoachMarkProgressView[]) =>
  new Map(rows.map((entry) => [entry.tourId, entry]));

const onScreen = (...anchors: CoachAnchor[]): ReadonlySet<CoachAnchor> => new Set(anchors);

describe('toursFor', () => {
  it('hides operator tours from everyone else, in registry order', () => {
    const tours = [
      tour({ id: 'a' }),
      tour({ id: 'ops', audience: 'operators' }),
      tour({ id: 'b' }),
    ];
    expect(toursFor(tours, USER).map((entry) => entry.id)).toEqual(['a', 'b']);
    expect(toursFor(tours, EVERYTHING).map((entry) => entry.id)).toEqual(['a', 'ops', 'b']);
  });

  it('hides a tour of a page the person cannot open, wherever in the tour that page is', () => {
    const tours = [
      tour({ id: 'projects', startPath: '/projects' }),
      tour({ id: 'chat', startPath: '/chat/new' }),
      tour({ id: 'connectors', startPath: '/preferences/connectors' }),
      tour({ id: 'security', startPath: '/preferences/security' }),
      tour({
        id: 'walks-into-bots',
        startPath: '/projects',
        steps: [{ id: 's', title: 't', body: 'b', path: '/agents' }],
      }),
    ];
    // Someone invited onto a project: projects, and their own account.
    expect(toursFor(tours, ['projects.use']).map((entry) => entry.id)).toEqual([
      'projects',
      'security',
    ]);
    expect(toursFor(tours, EVERYTHING)).toHaveLength(5);
  });

  it('leaves out a step about something the person does not have, or rewords it', () => {
    const tours = [
      tour({
        id: 'account',
        startPath: '/preferences/security',
        steps: [
          { id: 'plain', title: 'Plain', body: 'For everyone.' },
          { id: 'bots', title: 'Your bots', body: 'What bots did.', needs: ['bots.use'] },
          {
            id: 'reworded',
            title: 'Events',
            body: 'With overrides per bot.',
            needs: ['bots.use'],
            otherwise: { body: 'Event by event.' },
          },
          { id: 'walks', title: 'Bots', body: 'Their page.', path: '/agents' },
        ],
      }),
    ];
    const [theirs] = toursFor(tours, ['projects.use']);
    expect(theirs!.steps.map((step) => [step.id, step.title, step.body])).toEqual([
      ['plain', 'Plain', 'For everyone.'],
      ['reworded', 'Events', 'Event by event.'],
    ]);
    // Someone who has it all takes the tour as it is written.
    expect(toursFor(tours, EVERYTHING)[0]).toBe(tours[0]);
  });

  it('no tour speaks of bots or connectors to someone who has neither', () => {
    const held = ['projects.use', 'project.read', 'chat.use'];
    const said = toursFor(COACH_MARK_TOURS, held)
      .flatMap((entry) => [
        entry.title,
        entry.description,
        ...entry.steps.flatMap((step) => [step.title, step.body]),
      ])
      .filter((text) => /\bbots?\b|connector/i.test(text));
    expect(said).toEqual([]);
  });
});

describe('isEligible', () => {
  it('belongs where every required anchor is on screen — whatever the path', () => {
    const agents = tour({ id: 'agents', requires: ['agents-new', 'agents-list'] });
    expect(isEligible(agents, '/agents', onScreen('agents-new', 'agents-list'))).toBe(true);
    expect(isEligible(agents, '/anything', onScreen('agents-new', 'agents-list'))).toBe(true);
    expect(isEligible(agents, '/agents', onScreen('agents-new'))).toBe(false);
    expect(isEligible(agents, '/agents', onScreen())).toBe(false);
  });

  it('belongs everywhere when it requires nothing', () => {
    expect(isEligible(tour({ id: 'news' }), '/wherever', onScreen())).toBe(true);
  });

  it('honours a path gate on top of the anchors', () => {
    const gated = tour({ id: 'g', requires: ['nav-account'], matches: (path) => path === '/' });
    expect(isEligible(gated, '/', onScreen('nav-account'))).toBe(true);
    expect(isEligible(gated, '/agents', onScreen('nav-account'))).toBe(false);
  });
});

describe('isSettled', () => {
  const current = tour({ id: 'a', version: 2 });

  it('is false with no row, or a row still mid-way', () => {
    expect(isSettled(undefined, current)).toBe(false);
    expect(isSettled(row({ tourId: 'a', version: 2, status: 'viewed' }), current)).toBe(false);
  });

  it('is true for a completion or a dismissal of the current edition', () => {
    expect(isSettled(row({ tourId: 'a', version: 2, status: 'completed' }), current)).toBe(true);
    expect(isSettled(row({ tourId: 'a', version: 2, status: 'dismissed' }), current)).toBe(true);
  });

  it('is false for an older edition — a reworked tour shows again', () => {
    expect(isSettled(row({ tourId: 'a', version: 1, status: 'completed' }), current)).toBe(false);
  });
});

describe('pickAutoStartTour', () => {
  const tours = [
    tour({ id: 'welcome', requires: ['home-feed'] }),
    tour({ id: 'manual', autoStart: false }),
    tour({ id: 'ops', audience: 'operators' }),
    tour({ id: 'agents', requires: ['agents-new'] }),
  ];
  const base = {
    tours,
    path: '/',
    held: USER,
    autoStart: true,
    progress: progressOf(),
  };

  it('picks the first unseen auto-start tour whose anchors are on screen', () => {
    expect(pickAutoStartTour({ ...base, mounted: onScreen('home-feed') })?.id).toBe('welcome');
    expect(pickAutoStartTour({ ...base, mounted: onScreen('agents-new') })?.id).toBe('agents');
    expect(pickAutoStartTour({ ...base, mounted: onScreen('nav-account') })).toBeNull();
  });

  it('skips a settled tour, a manual one, and an operator one for a non-operator', () => {
    expect(
      pickAutoStartTour({
        ...base,
        mounted: onScreen('home-feed'),
        progress: progressOf(row({ tourId: 'welcome' })),
      })
    ).toBeNull();
    // 'ops' requires nothing, so it belongs on every page — for an operator.
    expect(pickAutoStartTour({ ...base, mounted: onScreen(), held: EVERYTHING })?.id).toBe('ops');
  });

  it('offers a tour again after a pass that was neither finished nor skipped', () => {
    const abandoned = row({ tourId: 'welcome', status: 'viewed', completedCount: 0 });
    expect(
      pickAutoStartTour({
        ...base,
        mounted: onScreen('home-feed'),
        progress: progressOf(abandoned),
      })?.id
    ).toBe('welcome');
  });

  it('picks nothing at all when the person has auto-start off', () => {
    expect(
      pickAutoStartTour({ ...base, mounted: onScreen('home-feed'), autoStart: false })
    ).toBeNull();
  });
});

describe('stateLabel', () => {
  const current = tour({ id: 'a', version: 2 });

  it('names each state', () => {
    expect(stateLabel(undefined, current)).toBe('Not started');
    expect(stateLabel(row({ tourId: 'a', version: 2, status: 'viewed' }), current)).toBe(
      'In progress'
    );
    expect(stateLabel(row({ tourId: 'a', version: 2, status: 'completed' }), current)).toBe(
      'Completed'
    );
    expect(stateLabel(row({ tourId: 'a', version: 2, status: 'dismissed' }), current)).toBe(
      'Skipped'
    );
  });

  it('calls a settled row from an older edition Updated', () => {
    expect(stateLabel(row({ tourId: 'a', version: 1, status: 'completed' }), current)).toBe(
      'Updated'
    );
    expect(stateLabel(row({ tourId: 'a', version: 1, status: 'viewed' }), current)).toBe(
      'In progress'
    );
  });
});
