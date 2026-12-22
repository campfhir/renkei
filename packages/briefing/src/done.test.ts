import { EMPTY_BRIEFING, type BriefingDocument } from './document';
import { knowsWhatIsDone, parseDoneItem, withoutDone } from './done';

const item = (title: string, detail: string | null = null) => ({
  title,
  detail,
  url: null,
  actions: [],
});
const BRIEFING: BriefingDocument = {
  ...EMPTY_BRIEFING,
  lead: { title: 'Reply to Grace', why: 'Before noon.', url: null, actions: [] },
  waitingOnYou: [item('Review the notes', 'Asked yesterday'), item('Approve the plan')],
};

describe('what is marked done', () => {
  it('is a title, with the line under it when there was one', () => {
    expect(parseDoneItem({ title: ' Reply ', detail: 'Before noon', url: 'x' })).toEqual({
      title: 'Reply',
      detail: 'Before noon',
    });
    expect(parseDoneItem({ title: 'Reply' })).toEqual({ title: 'Reply', detail: null });
    expect(parseDoneItem({ title: '  ' })).toBeNull();
    expect(parseDoneItem('Reply')).toBeNull();
  });

  it('is known to a briefing written with exactly those things done', () => {
    const written = { doneIds: ['a', 'b'] };
    expect(knowsWhatIsDone(written, [{ id: 'b' }, { id: 'a' }])).toBe(true);
    // One more marked since, or one put back.
    expect(knowsWhatIsDone(written, [{ id: 'a' }, { id: 'b' }, { id: 'c' }])).toBe(false);
    expect(knowsWhatIsDone(written, [{ id: 'a' }])).toBe(false);
  });

  it('is left out of the briefing, the lead too, and an item in other words stays', () => {
    const open = withoutDone(BRIEFING, [
      { title: 'Reply to Grace', detail: 'Before noon.' },
      { title: 'Review the notes', detail: 'Asked yesterday' },
      { title: 'Approve the plan', detail: 'Now urgent' },
    ]);
    expect(open.lead).toBeNull();
    expect(open.waitingOnYou.map((entry) => entry.title)).toEqual(['Approve the plan']);
  });
});
