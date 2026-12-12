import { saveRefusal } from './save-refusal';

describe('why a save was refused', () => {
  it('reads out the issues the save found, one after the other', () => {
    expect(
      saveRefusal(
        {
          issues: [
            { path: 'name', message: 'Name it.' },
            { path: 'triggers.0', message: 'A schedule needs at least one rule.' },
          ],
        },
        'It could not be saved.'
      )
    ).toBe('Name it. A schedule needs at least one rule.');
  });

  it('says the error when the request could not be read', () => {
    expect(saveRefusal({ error: 'triggers must be a list' }, 'It could not be saved.')).toBe(
      'triggers must be a list'
    );
  });

  it('falls back when the answer says nothing', () => {
    expect(saveRefusal(null, 'It could not be saved.')).toBe('It could not be saved.');
    expect(saveRefusal({ issues: [] }, 'It could not be saved.')).toBe('It could not be saved.');
    expect(saveRefusal({ issues: [{ path: 'x' }] }, 'It could not be saved.')).toBe(
      'It could not be saved.'
    );
  });
});
