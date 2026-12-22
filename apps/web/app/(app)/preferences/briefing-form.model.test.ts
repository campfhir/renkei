import {
  briefingFormReducer,
  briefingRequest,
  briefingSummary,
  canSave,
  detailsEnabled,
  initBriefingForm,
  minutesOf,
  refusalWords,
  saveLabel,
  timeOf,
  type BriefingFormAction,
} from './briefing-form.model';

const PREFS = {
  enabled: true,
  morningAt: 450,
  afternoonAt: 780,
  weekdaysOnly: true,
  activeFrom: 480,
  activeTo: 1200,
  excludedConnectors: [],
  readAloud: false,
};

const after = (...actions: BriefingFormAction[]) =>
  actions.reduce(briefingFormReducer, initBriefingForm(PREFS));

describe('the briefing preferences form', () => {
  it('shows the stored times as a time field holds them', () => {
    expect(after().fields).toMatchObject({ morning: '07:30', afternoon: '13:00' });
    expect(timeOf(5)).toBe('00:05');
    expect(minutesOf('23:59')).toBe(1439);
    expect(minutesOf('24:00')).toBeNull();
    expect(minutesOf('')).toBeNull();
  });

  it('Save is off until something differs from what is saved', () => {
    expect(canSave(after())).toBe(false);
    expect(canSave(after({ type: 'timeTyped', which: 'morning', value: '06:00' }))).toBe(true);
    expect(
      canSave(
        after(
          { type: 'timeTyped', which: 'morning', value: '06:00' },
          { type: 'timeTyped', which: 'morning', value: '07:30' }
        )
      )
    ).toBe(false);
  });

  it('having it read aloud is off until asked for, and is saved with the rest', () => {
    expect(after().fields.readAloud).toBe(false);
    const asked = after({ type: 'readAloudSet', on: true });
    expect(canSave(asked)).toBe(true);
    expect(briefingRequest(asked.fields)).toMatchObject({ briefing: { readAloud: true } });
  });

  it('sends the times as minutes after midnight, with everything else as it stands', () => {
    const state = after(
      { type: 'timeTyped', which: 'afternoon', value: '16:15' },
      { type: 'weekdaysOnlySet', on: false }
    );
    expect(briefingRequest(state.fields)).toEqual({
      briefing: {
        enabled: true,
        morningAt: 450,
        afternoonAt: 975,
        weekdaysOnly: false,
        activeFrom: 480,
        activeTo: 1200,
        excludedConnectors: [],
        readAloud: false,
      },
    });
  });

  it('shows the working day as 08:00 to 20:00 until the person says otherwise, and sends what they say', () => {
    expect(after().fields).toMatchObject({ dayFrom: '08:00', dayTo: '20:00' });
    const state = after(
      { type: 'timeTyped', which: 'dayFrom', value: '09:00' },
      { type: 'timeTyped', which: 'dayTo', value: '17:30' }
    );
    expect(canSave(state)).toBe(true);
    expect(briefingRequest(state.fields)).toMatchObject({
      briefing: { activeFrom: 540, activeTo: 1050 },
    });
  });

  it('refuses a day that ends before it starts, or has an end left blank', () => {
    const backwards = after({ type: 'timeTyped', which: 'dayTo', value: '07:00' });
    expect(briefingRequest(backwards.fields)).toEqual({
      error: 'Your day must end after it starts.',
    });
    const blank = after({ type: 'timeTyped', which: 'dayTo', value: '' });
    expect(briefingRequest(blank.fields)).toEqual({
      error: 'Enter when your day starts and ends, like 08:00 and 20:00.',
    });
  });

  it('refuses a time that is not one before it leaves the page', () => {
    const state = after({ type: 'timeTyped', which: 'morning', value: '' });
    expect(briefingRequest(state.fields)).toEqual({
      error: 'Enter both times as hours and minutes, like 07:30.',
    });
  });

  it('clearing a connector leaves it out, ticking it again reads it', () => {
    const out = after(
      { type: 'connectorSet', key: 'zoom', included: false },
      { type: 'connectorSet', key: 'jira', included: false }
    );
    expect(out.fields.excluded).toEqual(['jira', 'zoom']);
    const back = briefingFormReducer(out, { type: 'connectorSet', key: 'jira', included: true });
    expect(back.fields.excluded).toEqual(['zoom']);
  });

  it('turning it off greys the rest but keeps what was chosen', () => {
    const off = after(
      { type: 'timeTyped', which: 'morning', value: '06:00' },
      { type: 'enabledSet', on: false }
    );
    expect(detailsEnabled(off)).toBe(false);
    expect(off.fields.morning).toBe('06:00');
  });

  it('a save that lands becomes what Save compares against', () => {
    const saved = after({ type: 'enabledSet', on: false }, { type: 'sent' }, { type: 'stored' });
    expect(saved.status).toBe('saved');
    expect(canSave(saved)).toBe(false);
  });

  it('while saving, Save is off and says so', () => {
    const saving = after({ type: 'enabledSet', on: false }, { type: 'sent' });
    expect(canSave(saving)).toBe(false);
    expect(saveLabel(saving)).toBe('Saving…');
  });

  it('a refused save keeps the form as typed and shows why', () => {
    const refused = after(
      { type: 'timeTyped', which: 'morning', value: '06:00' },
      { type: 'sent' },
      { type: 'failed', problem: refusalWords({ error: 'Not a time' }) }
    );
    expect(refused.fields.morning).toBe('06:00');
    expect(refused.problem).toBe('Not a time');
    expect(canSave(refused)).toBe(true);
    expect(refusalWords(null)).toBe('Could not save.');
  });

  it('typing again clears the last problem', () => {
    const typed = after(
      { type: 'failed', problem: 'Could not save.' },
      { type: 'weekdaysOnlySet', on: false }
    );
    expect(typed.problem).toBeNull();
    expect(typed.status).toBe('idle');
  });
});

describe('the overview line', () => {
  it('says the days and the times, earliest first', () => {
    expect(briefingSummary(PREFS)).toBe('Weekdays at 07:30 and 13:00');
    expect(
      briefingSummary({ ...PREFS, weekdaysOnly: false, morningAt: 900, afternoonAt: 360 })
    ).toBe('Every day at 06:00 and 15:00');
  });

  it('says one time when both are the same, and off when it is off', () => {
    expect(briefingSummary({ ...PREFS, afternoonAt: 450 })).toBe('Weekdays at 07:30');
    expect(briefingSummary({ ...PREFS, enabled: false })).toBe(
      'Off: Home shows the chat box alone'
    );
  });
});
