import {
  canSave,
  followLabel,
  initTimeZone,
  refusalWords,
  timeZoneReducer,
  timeZoneRequest,
  timeZoneSummary,
  zoneChoices,
} from './time-zone-form.model';

describe('Preferences › Time zone', () => {
  it('follows the browser until a zone is chosen, and Save is off until then', () => {
    const fresh = initTimeZone(null);
    expect(canSave(fresh)).toBe(false);
    const chosen = timeZoneReducer(fresh, { type: 'chosen', choice: 'Asia/Tokyo' });
    expect(canSave(chosen)).toBe(true);
    expect(timeZoneRequest(chosen)).toEqual({ account: { timeZone: 'Asia/Tokyo' } });
  });

  it('goes back to following the browser by clearing the choice', () => {
    const back = timeZoneReducer(initTimeZone('Asia/Tokyo'), { type: 'chosen', choice: '' });
    expect(canSave(back)).toBe(true);
    expect(timeZoneRequest(back)).toEqual({ account: { timeZone: null } });
  });

  it('has nothing left to save once stored', () => {
    const stored = [
      { type: 'chosen', choice: 'UTC' } as const,
      { type: 'sent' } as const,
      { type: 'stored' } as const,
    ].reduce(timeZoneReducer, initTimeZone(null));
    expect(stored.status).toBe('saved');
    expect(canSave(stored)).toBe(false);
  });

  it('keeps the choice and says why when the server refuses it', () => {
    const chosen = timeZoneReducer(initTimeZone(null), { type: 'chosen', choice: 'UTC' });
    const failed = timeZoneReducer(chosen, { type: 'failed', problem: refusalWords(null) });
    expect(failed).toMatchObject({ choice: 'UTC', problem: 'Could not save.' });
    expect(canSave(failed)).toBe(true);
  });

  it('names zones without underscores, and the browser’s own when it has said', () => {
    expect(followLabel('America/New_York')).toBe('Follow my browser (America/New York)');
    expect(followLabel(null)).toBe('Follow my browser');
    expect(timeZoneSummary('America/New_York')).toBe('America/New York');
    expect(timeZoneSummary(null)).toBe('Follows your browser');
  });

  it('offers UTC, and a saved zone the list knows by a newer name', () => {
    expect(zoneChoices(['Asia/Calcutta'], 'Asia/Kolkata')).toEqual([
      'Asia/Calcutta',
      'Asia/Kolkata',
      'UTC',
    ]);
  });
});
