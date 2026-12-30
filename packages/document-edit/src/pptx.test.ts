import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import JSZip from 'jszip';
import { renderDocument } from '@renkei/document-render';
import { applyEdits, readOutline, EditError, type DocumentOutline, type EditOp } from './index';

const pythonDeck = (): Uint8Array =>
  new Uint8Array(readFileSync(join(__dirname, 'fixtures', 'python-deck.pptx')));

/** A deck as chat_write_file makes one: plain text boxes on a bare layout. */
async function renderedDeck(): Promise<Uint8Array> {
  const rendered = await renderDocument(
    'pptx',
    'plan.pptx',
    '# Plan\n\nFor the team\n\n## Goals\n\n- Ship\n- Learn\n\n## Risks\n\n- Time\n'
  );
  return new Uint8Array(rendered.bytes);
}

const labels = (outline: DocumentOutline) => outline.parts.map((part) => part.label);
const edit = (bytes: Uint8Array, ops: EditOp[]) => applyEdits('deck.pptx', bytes, ops);
const part = (outline: DocumentOutline, label: string) => {
  const found = outline.parts.find((candidate) => candidate.label === label);
  if (!found) throw new Error(`no slide called ${label}`);
  return found;
};
const field = (outline: DocumentOutline, label: string, role: string) => {
  const found = part(outline, label).fields.find((candidate) => candidate.role === role);
  if (!found) throw new Error(`no ${role} on ${label}`);
  return found;
};

describe('a deck python-pptx made', () => {
  it('reads as its slides in order, with their text, notes and layouts', async () => {
    const outline = await readOutline('deck.pptx', pythonDeck());
    expect(outline.kind).toBe('slides');
    expect(labels(outline)).toEqual(['Quarterly Review', 'Revenue', 'Next Steps', 'Chart']);
    expect(field(outline, 'Quarterly Review', 'subtitle').text).toBe('Prepared for the board');
    expect(field(outline, 'Revenue', 'body').text).toBe(
      'North up 4%\nSouth flat\nDetail & <caveats>'
    );
    expect(part(outline, 'Revenue').notes).toBe('Mention the restatement.');
    expect(part(outline, 'Next Steps').notes).toBe('');
    expect(part(outline, 'Next Steps').fields.map((item) => item.role)).toEqual([
      'title',
      'body',
      'text',
    ]);
    expect(outline.layouts.map((layout) => layout.name)).toContain('Title and Content');
    const layout = outline.layouts.find((item) => item.id === part(outline, 'Revenue').layout);
    expect(layout?.name).toBe('Title and Content');
  });

  it('moves a slide, and what reads the file back sees the new order', async () => {
    const before = await readOutline('deck.pptx', pythonDeck());
    const moved = await edit(pythonDeck(), [
      { op: 'move', part: part(before, 'Next Steps').id, to: 0 },
    ]);
    expect(moved.summary).toBe('Moved slide 3 to 1');
    expect(labels(moved.outline)).toEqual(['Next Steps', 'Quarterly Review', 'Revenue', 'Chart']);
    const reread = await readOutline('deck.pptx', moved.bytes);
    expect(reread).toEqual(moved.outline);
    // Ids are the deck's own and did not change with the order.
    expect(part(reread, 'Next Steps').id).toBe(part(before, 'Next Steps').id);
    expect(moved.moved).toEqual({});
  });

  it('changes one line of a body and leaves the other paragraphs’ formatting alone', async () => {
    const before = await readOutline('deck.pptx', pythonDeck());
    const revenue = part(before, 'Revenue');
    const body = field(before, 'Revenue', 'body');
    const edited = await edit(pythonDeck(), [
      {
        op: 'setText',
        part: revenue.id,
        field: body.id,
        text: 'North up 6%\nSouth flat\nDetail & <caveats>\nWest new',
      },
    ]);
    expect(edited.summary).toBe('Edited slide 2');
    expect(field(edited.outline, 'Revenue', 'body').text).toBe(
      'North up 6%\nSouth flat\nDetail & <caveats>\nWest new'
    );
    const zip = await JSZip.loadAsync(edited.bytes);
    const xml = await zip.file('ppt/slides/slide2.xml')!.async('string');
    // The bold red run on the untouched line is still there, and the new
    // last line is at the level of the line it follows.
    expect(xml).toMatch(/<a:rPr b="1">.*C00000.*<a:t>flat<\/a:t>/s);
    expect(xml).toMatch(/<a:pPr lvl="1"\/><a:r><a:t>West new<\/a:t>/);
    expect(xml).toContain('Detail &amp; &lt;caveats&gt;');
  });

  it('removes a slide with its notes, and never the last one', async () => {
    const before = await readOutline('deck.pptx', pythonDeck());
    const removed = await edit(pythonDeck(), [{ op: 'remove', part: part(before, 'Revenue').id }]);
    expect(labels(removed.outline)).toEqual(['Quarterly Review', 'Next Steps', 'Chart']);
    expect(removed.moved).toEqual({ [part(before, 'Revenue').id]: null });
    const names = Object.keys((await JSZip.loadAsync(removed.bytes)).files);
    expect(names).not.toContain('ppt/slides/slide2.xml');
    expect(names.filter((name) => name.includes('notesSlides/notesSlide'))).toEqual([]);
    const all = before.parts.slice(1).map((item) => ({ op: 'remove' as const, part: item.id }));
    const one = await edit(pythonDeck(), all);
    await expect(edit(one.bytes, [{ op: 'remove', part: before.parts[0].id }])).rejects.toThrow(
      'at least one slide'
    );
  });

  it('duplicates a slide, notes and all, right after it', async () => {
    const before = await readOutline('deck.pptx', pythonDeck());
    const copied = await edit(pythonDeck(), [
      { op: 'duplicate', part: part(before, 'Revenue').id },
    ]);
    expect(labels(copied.outline)).toEqual([
      'Quarterly Review',
      'Revenue',
      'Revenue',
      'Next Steps',
      'Chart',
    ]);
    const [first, second] = copied.outline.parts.filter((item) => item.label === 'Revenue');
    expect(second.id).not.toBe(first.id);
    expect(second.notes).toBe('Mention the restatement.');
    expect(second.fields).toEqual(first.fields);
    // Changing the copy leaves the original as it was.
    const changed = await edit(copied.bytes, [
      { op: 'setNotes', part: second.id, text: 'Only the copy.' },
    ]);
    expect(changed.outline.parts[1].notes).toBe('Mention the restatement.');
    expect(changed.outline.parts[2].notes).toBe('Only the copy.');
  });

  it('adds an empty slide in the layout asked for, with that layout’s slots', async () => {
    const before = await readOutline('deck.pptx', pythonDeck());
    const twoContent = before.layouts.find((layout) => layout.name === 'Two Content');
    const added = await edit(pythonDeck(), [
      { op: 'add', after: part(before, 'Revenue').id, layout: twoContent!.id },
    ]);
    expect(added.summary).toBe('Added slide 3');
    const slide = added.outline.parts[2];
    expect(slide.label).toBe('Slide 3');
    expect(slide.layout).toBe(twoContent!.id);
    expect(slide.fields.map((item) => [item.role, item.text])).toEqual([
      ['title', ''],
      ['body', ''],
      ['body', ''],
    ]);
    const titled = await edit(added.bytes, [
      { op: 'setText', part: slide.id, field: slide.fields[0].id, text: 'Compare' },
    ]);
    expect(labels(titled.outline)[2]).toBe('Compare');
  });

  it('writes notes on a slide that had none, and changes ones it had', async () => {
    const before = await readOutline('deck.pptx', pythonDeck());
    const edited = await edit(pythonDeck(), [
      { op: 'setNotes', part: part(before, 'Chart').id, text: 'Two lines\nof notes' },
      { op: 'setNotes', part: part(before, 'Revenue').id, text: 'Restated in March.' },
    ]);
    expect(edited.summary).toBe('Edited the notes of slide 4 and 1 more change');
    const reread = await readOutline('deck.pptx', edited.bytes);
    expect(part(reread, 'Chart').notes).toBe('Two lines\nof notes');
    expect(part(reread, 'Revenue').notes).toBe('Restated in March.');
  });

  it('moves a slide to another layout, its words kept', async () => {
    const before = await readOutline('deck.pptx', pythonDeck());
    const section = before.layouts.find((layout) => layout.name === 'Section Header');
    const changed = await edit(pythonDeck(), [
      { op: 'setLayout', part: part(before, 'Next Steps').id, layout: section!.id },
    ]);
    const slide = part(changed.outline, 'Next Steps');
    expect(slide.layout).toBe(section!.id);
    expect(slide.fields.map((item) => item.text)).toEqual([
      'Next Steps',
      'Hire two\nShip the pilot',
      'Confidential',
    ]);
  });

  it('refuses what the deck does not have, and changes nothing', async () => {
    const before = await readOutline('deck.pptx', pythonDeck());
    await expect(edit(pythonDeck(), [{ op: 'remove', part: '999999' }])).rejects.toMatchObject({
      code: 'NO_SUCH_TARGET',
    });
    await expect(
      edit(pythonDeck(), [{ op: 'setText', part: before.parts[0].id, field: 'f99', text: 'x' }])
    ).rejects.toBeInstanceOf(EditError);
    await expect(
      edit(pythonDeck(), [{ op: 'rename', part: before.parts[0].id, name: 'x' }])
    ).rejects.toMatchObject({ code: 'UNSUPPORTED' });
    await expect(readOutline('deck.pptx', new Uint8Array([1, 2, 3]))).rejects.toMatchObject({
      code: 'UNREADABLE',
    });
  });
});

describe('a deck the chat’s own renderer made', () => {
  it('reads the same way, whatever made it', async () => {
    const outline = await readOutline('plan.pptx', await renderedDeck());
    expect(labels(outline)).toEqual(['Plan', 'Goals', 'Risks']);
    expect(part(outline, 'Goals').fields.map((item) => item.text)).toContain('Ship\nLearn');
  });

  it('takes every change a styled deck takes', async () => {
    const bytes = await renderedDeck();
    const before = await readOutline('plan.pptx', bytes);
    const goals = part(before, 'Goals');
    const body = goals.fields.find((item) => item.text === 'Ship\nLearn')!;
    const edited = await edit(bytes, [
      { op: 'setText', part: goals.id, field: body.id, text: 'Ship\nLearn\nRest' },
      { op: 'setNotes', part: goals.id, text: 'Keep it short.' },
      { op: 'move', part: part(before, 'Risks').id, to: 1 },
      { op: 'add', after: goals.id },
    ]);
    const after = await readOutline('plan.pptx', edited.bytes);
    expect(labels(after)).toEqual(['Plan', 'Risks', 'Goals', 'Slide 4']);
    expect(part(after, 'Goals').notes).toBe('Keep it short.');
    expect(part(after, 'Goals').fields.map((item) => item.text)).toContain('Ship\nLearn\nRest');
    // The new slide has its neighbour's slots, emptied.
    expect(after.parts[3].fields.every((item) => item.text === '')).toBe(true);
    expect(after.parts[3].fields.length).toBeGreaterThan(0);
  });
});
