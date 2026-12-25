import type { UpdateView } from '@/lib/projects/updates';
import {
  correctCall,
  corrects,
  deleteCall,
  changed,
  discardCall,
  draftedLine,
  draftText,
  initUpdates,
  openDraft,
  postCall,
  saveCall,
  updatesReducer,
  writeCall,
  type UpdatesAction,
} from './updates-tab.model';

const update = (over: Partial<UpdateView> = {}): UpdateView => ({
  id: 'u1',
  status: 'draft',
  text: 'On track.',
  periodStart: '2026-12-07',
  periodEnd: '2026-12-13',
  draftedBy: 'ada',
  draftedByBot: null,
  postedBy: null,
  postedAt: null,
  editedAt: null,
  createdAt: '2026-12-13T09:00:00.000Z',
  ...over,
});

const posted = update({ id: 'u0', status: 'posted', postedBy: 'ada' });
const project = (
  myRole: 'manager' | 'product_owner' | 'stakeholder' | 'contributor',
  updates = [update(), posted]
) => ({ id: 'p1', myRole, updates }) as const;

const after = (...actions: UpdatesAction[]) => actions.reduce(updatesReducer, initUpdates());

describe('the Updates tab', () => {
  it('shows the draft to whoever runs the plan and to nobody else', () => {
    expect(openDraft(project('manager'))?.id).toBe('u1');
    expect(openDraft(project('contributor'))).toBeNull();
    expect(openDraft(project('stakeholder'))).toBeNull();
    expect(openDraft(project('manager', [posted]))).toBeNull();
  });

  it('writes a draft with one call that says nothing of its words', () => {
    expect(writeCall(project('manager'))).toEqual({
      url: '/api/projects/p1/updates',
      method: 'POST',
      body: {},
    });
  });

  it('has nothing to save until the draft is changed', () => {
    expect(saveCall(after(), project('manager'))).toBeNull();
    expect(saveCall(after({ type: 'typed', text: 'On track. ' }), project('manager'))).toBeNull();
    expect(changed(after({ type: 'typed', text: 'Late.' }), update())).toBe(true);
  });

  it('saves the draft as edited', () => {
    expect(saveCall(after({ type: 'typed', text: ' A week late. ' }), project('manager'))).toEqual({
      url: '/api/projects/p1/updates/u1',
      method: 'PATCH',
      body: { text: 'A week late.' },
    });
  });

  it('posts the draft as it reads on screen, saved or not', () => {
    expect(postCall(after(), project('manager'))?.body).toEqual({ post: true, text: 'On track.' });
    expect(
      postCall(after({ type: 'typed', text: 'A week late.' }), project('manager'))?.body
    ).toEqual({ post: true, text: 'A week late.' });
  });

  it('neither saves nor posts an emptied draft', () => {
    const state = after({ type: 'typed', text: '  ' });
    expect(saveCall(state, project('manager'))).toBeNull();
    expect(postCall(state, project('manager'))).toBeNull();
  });

  it('gives nobody but whoever runs the plan a call to post or discard', () => {
    expect(postCall(after(), project('stakeholder'))).toBeNull();
    expect(discardCall(project('stakeholder'))).toBeNull();
    expect(discardCall(project('manager'))).toEqual({
      url: '/api/projects/p1/updates/u1',
      method: 'DELETE',
    });
  });

  it('shows what the server holds once a call went through', () => {
    const state = after({ type: 'typed', text: 'A week late.' }, { type: 'saved' });
    expect(draftText(state, update({ text: 'Fresh draft.' }))).toBe('Fresh draft.');
  });

  it('says whose bot drafted it', () => {
    const nameOf = () => 'Ada';
    expect(draftedLine(update(), nameOf)).toBe('Drafted by Ada.');
    expect(draftedLine(update({ draftedByBot: 'Status bot' }), nameOf)).toBe(
      'Drafted by Status bot, Ada’s bot.'
    );
  });
});

describe('a posted update that turned out wrong', () => {
  it('is the project manager’s to correct and delete, nobody else’s', () => {
    expect(corrects(project('manager'))).toBe(true);
    expect(corrects(project('product_owner'))).toBe(false);
    expect(corrects(project('contributor'))).toBe(false);
  });

  it('opens with its words, telling everyone unless the manager says not to', () => {
    expect(after({ type: 'correctOpened', update: posted }).correcting).toEqual({
      id: 'u0',
      text: 'On track.',
      tell: true,
    });
  });

  it('has nothing to save while it says the same, or nothing', () => {
    const opened = after({ type: 'correctOpened', update: posted });
    expect(correctCall(opened, project('manager'))).toBeNull();
    const emptied = updatesReducer(opened, { type: 'correctTyped', text: '  ' });
    expect(correctCall(emptied, project('manager'))).toBeNull();
  });

  it('saves the correction, and whether to tell everyone', () => {
    const corrected = after(
      { type: 'correctOpened', update: posted },
      { type: 'correctTyped', text: ' A week late. ' },
      { type: 'tellSet', tell: false }
    );
    expect(correctCall(corrected, project('manager'))).toEqual({
      url: '/api/projects/p1/updates/u0',
      method: 'PATCH',
      body: { text: 'A week late.', tell: false },
    });
    expect(correctCall(corrected, project('product_owner'))).toBeNull();
  });

  it('a delete asks first, and only then has something to send', () => {
    expect(deleteCall(after(), project('manager'))).toBeNull();
    const asked = after({ type: 'deleteAsked', id: 'u0' });
    expect(deleteCall(asked, project('manager'))).toEqual({
      url: '/api/projects/p1/updates/u0',
      method: 'DELETE',
    });
    expect(deleteCall(updatesReducer(asked, { type: 'closed' }), project('manager'))).toBeNull();
  });

  it('asking about a delete puts an open correction away, and the other way round', () => {
    const both = after(
      { type: 'correctOpened', update: posted },
      { type: 'deleteAsked', id: 'u0' }
    );
    expect(both).toMatchObject({ correcting: null, deleting: 'u0' });
    expect(updatesReducer(both, { type: 'correctOpened', update: posted }).deleting).toBeNull();
  });

  it('a draft is never corrected or deleted this way', () => {
    const draft = after({ type: 'deleteAsked', id: 'u1' });
    expect(deleteCall(draft, project('manager'))).toBeNull();
  });

  it('once a call goes through, the tab reads as the server has it', () => {
    expect(after({ type: 'correctOpened', update: posted }, { type: 'saved' })).toEqual(
      initUpdates()
    );
  });
});
