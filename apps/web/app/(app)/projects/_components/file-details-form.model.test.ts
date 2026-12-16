import {
  detailsCall,
  detailsReducer,
  hasChanged,
  initDetails,
  type DetailsAction,
} from './file-details-form.model';

const FILE = {
  id: 'f1',
  title: 'Portal brief',
  description: 'What the portal is for.',
  tags: ['portal', 'brief'],
};

const typed = (...actions: DetailsAction[]) => actions.reduce(detailsReducer, initDetails(FILE));

describe('saying what a project’s file is about', () => {
  it('starts from what the file already says', () => {
    expect(initDetails(FILE)).toEqual({
      title: 'Portal brief',
      description: 'What the portal is for.',
      tags: 'portal, brief',
    });
    expect(initDetails({ title: null, description: null, tags: [] })).toEqual({
      title: '',
      description: '',
      tags: '',
    });
  });

  it('sends nothing until something has changed', () => {
    expect(detailsCall('p1', FILE, initDetails(FILE))).toBeNull();
    // invariant: spacing alone is not a change.
    const spaced = typed({ type: 'typed', field: 'tags', value: ' portal ,brief ' });
    expect(hasChanged(FILE, spaced)).toBe(false);
  });

  it('saves the title, description and tags as typed', () => {
    const form = typed(
      { type: 'typed', field: 'title', value: ' Client portal brief ' },
      { type: 'typed', field: 'tags', value: 'portal, onboarding,, brief' }
    );
    expect(detailsCall('p1', FILE, form)).toEqual({
      url: '/api/projects/p1/files/f1',
      method: 'PATCH',
      body: {
        title: 'Client portal brief',
        description: 'What the portal is for.',
        tags: ['portal', 'onboarding', 'brief'],
      },
    });
  });

  it('may empty what the model wrote', () => {
    const form = typed({ type: 'typed', field: 'description', value: '' });
    expect(detailsCall('p1', FILE, form)?.body).toMatchObject({ description: '' });
  });
});
