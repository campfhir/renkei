import {
  aboutFormReducer,
  canOpenChat,
  canSave,
  initAboutForm,
  refusalWords,
  requestBody,
  roomLeft,
  type AboutFormAction,
} from './about-form.model';

const MAX = 100;
const run = (actions: AboutFormAction[], markdown = '# Me\nI run finance ops.') =>
  actions.reduce(aboutFormReducer, initAboutForm(markdown));

describe('About you', () => {
  it('Save is off until the text differs from what is saved, spaces at the ends aside', () => {
    expect(canSave(run([]), MAX)).toBe(false);
    expect(canSave(run([{ type: 'typed', text: '# Me\nI run finance ops.\n' }]), MAX)).toBe(false);
    expect(canSave(run([{ type: 'typed', text: '# Me\nI run payroll.' }]), MAX)).toBe(true);
  });

  it('Save sends the markdown as typed; an emptied box clears the document', () => {
    expect(requestBody(run([{ type: 'typed', text: '# Me\nPayroll.' }]))).toEqual({
      markdown: '# Me\nPayroll.',
    });
    const emptied = run([{ type: 'typed', text: '' }]);
    expect(canSave(emptied, MAX)).toBe(true);
    expect(requestBody(emptied)).toEqual({ markdown: '' });
  });

  it('a save that took becomes what is saved, and Save goes off again', () => {
    const stored = run([
      { type: 'typed', text: '# Me\nPayroll.' },
      { type: 'sent' },
      { type: 'stored', markdown: '# Me\nPayroll.' },
    ]);
    expect(stored.status).toBe('saved');
    expect(canSave(stored, MAX)).toBe(false);
  });

  it('what is typed while a save is on its way stays, and can be saved next', () => {
    const state = run([
      { type: 'typed', text: 'One' },
      { type: 'sent' },
      { type: 'typed', text: 'One two' },
      { type: 'stored', markdown: 'One' },
    ]);
    expect(state.text).toBe('One two');
    expect(canSave(state, MAX)).toBe(true);
  });

  it('a refused save keeps the text and says why', () => {
    const failed = run([
      { type: 'typed', text: 'New' },
      { type: 'sent' },
      { type: 'failed', problem: refusalWords({ error: 'It could not be encrypted.' }) },
    ]);
    expect(failed).toMatchObject({ text: 'New', problem: 'It could not be encrypted.' });
    expect(canSave(failed, MAX)).toBe(true);
    expect(refusalWords(null)).toBe('Could not save.');
  });

  it('past the limit Save is off and the count says so', () => {
    const long = run([{ type: 'typed', text: 'x'.repeat(MAX + 1) }]);
    expect(canSave(long, MAX)).toBe(false);
    expect(roomLeft(long, MAX)).toEqual({ label: '101 / 100', over: true });
  });

  it('the questions are offered only with nothing unsaved, and not twice at once', () => {
    expect(canOpenChat(run([]))).toBe(true);
    expect(canOpenChat(run([{ type: 'typed', text: 'Unsaved' }]))).toBe(false);
    expect(canOpenChat(run([{ type: 'chatOpened' }]))).toBe(false);
    expect(canOpenChat(run([{ type: 'chatOpened' }, { type: 'chatClosed' }]))).toBe(true);
  });

  it('what the questions saved replaces the box and is the saved document: nothing is left to save', () => {
    const rewritten = run([
      { type: 'chatOpened' },
      { type: 'rewritten', markdown: '# Role\n\nRuns payroll.' },
    ]);
    expect(rewritten.text).toBe('# Role\n\nRuns payroll.');
    expect(rewritten.status).toBe('saved');
    expect(canSave(rewritten, 20_000)).toBe(false);
    // Still open: they may tell it more.
    expect(rewritten.asking).toBe(true);
  });
});
