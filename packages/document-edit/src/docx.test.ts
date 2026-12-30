import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import JSZip from 'jszip';
import { renderDocument } from '@renkei/document-render';
import { applyEdits, readOutline, type DocumentOutline, type EditOp } from './index';

const memo = (): Uint8Array =>
  new Uint8Array(readFileSync(join(__dirname, 'fixtures', 'python-memo.docx')));
const edit = (bytes: Uint8Array, ops: EditOp[]) => applyEdits('memo.docx', bytes, ops);
const labels = (outline: DocumentOutline) => outline.parts.map((part) => part.label);
const part = (outline: DocumentOutline, label: string) => {
  const found = outline.parts.find((candidate) => candidate.label === label);
  if (!found) throw new Error(`no paragraph reading ${label}`);
  return found;
};
const styleName = (outline: DocumentOutline, label: string) =>
  outline.layouts.find((layout) => layout.id === part(outline, label).layout)?.name;

describe('a document python-docx made', () => {
  it('reads as its paragraphs and tables in order, blank lines left out', async () => {
    const outline = await readOutline('memo.docx', memo());
    expect(outline.kind).toBe('document');
    expect(labels(outline)).toEqual([
      'Board memo',
      'The quarter closed ahead of plan.',
      'Revenue grew twelve percent on the year.',
      'Detail',
      'North led',
      'South held',
      'Table, 2 × 2',
      'Closing & <thanks>.',
    ]);
    expect(part(outline, 'Board memo').fields[0].role).toBe('heading');
    expect(part(outline, 'North led').fields[0].role).toBe('paragraph');
    expect(styleName(outline, 'Detail')).toBe('Heading 1');
    expect(styleName(outline, 'North led')).toBe('Bulleted list');
    expect(styleName(outline, 'Board memo')).toBe('Title');
    expect(styleName(outline, 'The quarter closed ahead of plan.')).toBe('Text');
    expect(part(outline, 'Table, 2 × 2').editable).toBe(false);
    expect(part(outline, 'Table, 2 × 2').fields).toEqual([]);
  });

  it('rewrites one paragraph and leaves the bold in another alone', async () => {
    const before = await readOutline('memo.docx', memo());
    const edited = await edit(memo(), [
      {
        op: 'setText',
        part: part(before, 'The quarter closed ahead of plan.').id,
        field: 't',
        text: 'The quarter closed well ahead of plan & <budget>.',
      },
    ]);
    expect(edited.summary).toBe('Edited paragraph 2');
    expect(labels(edited.outline)[1]).toBe('The quarter closed well ahead of plan & <budget>.');
    const xml = await (
      await JSZip.loadAsync(edited.bytes)
    )
      .file('word/document.xml')!
      .async('string');
    expect(xml).toContain('<w:b/></w:rPr><w:t>twelve percent</w:t>');
    expect(xml).toContain('ahead of plan &amp; &lt;budget&gt;.');
    expect(edited.moved).toEqual({});
  });

  it('moves a paragraph, and says where every part it shifted went', async () => {
    const before = await readOutline('memo.docx', memo());
    const closing = part(before, 'Closing & <thanks>.');
    const moved = await edit(memo(), [{ op: 'move', part: closing.id, to: 1 }]);
    expect(moved.summary).toBe('Moved paragraph 8 to 2');
    expect(labels(moved.outline).slice(0, 3)).toEqual([
      'Board memo',
      'Closing & <thanks>.',
      'The quarter closed ahead of plan.',
    ]);
    // The part moved has a new id, and so has each one it passed.
    expect(moved.moved[closing.id]).toBe(part(moved.outline, 'Closing & <thanks>.').id);
    expect(moved.moved[part(before, 'Detail').id]).toBe(part(moved.outline, 'Detail').id);
    expect(moved.moved[part(before, 'Board memo').id]).toBeUndefined();
    expect(await readOutline('memo.docx', moved.bytes)).toEqual(moved.outline);
  });

  it('adds a paragraph in the look of the one before it, removes and duplicates', async () => {
    const before = await readOutline('memo.docx', memo());
    const edited = await edit(memo(), [
      { op: 'add', after: part(before, 'South held').id, text: 'West opened' },
      { op: 'remove', part: part(before, 'Revenue grew twelve percent on the year.').id },
    ]);
    expect(labels(edited.outline)).toEqual([
      'Board memo',
      'The quarter closed ahead of plan.',
      'Detail',
      'North led',
      'South held',
      'West opened',
      'Table, 2 × 2',
      'Closing & <thanks>.',
    ]);
    expect(styleName(edited.outline, 'West opened')).toBe('Bulleted list');
    expect(edited.moved[part(before, 'Revenue grew twelve percent on the year.').id]).toBeNull();
    const copied = await edit(edited.bytes, [
      { op: 'duplicate', part: part(edited.outline, 'Table, 2 × 2').id },
    ]);
    expect(labels(copied.outline).filter((label) => label === 'Table, 2 × 2')).toHaveLength(2);
  });

  it('a paragraph added after a heading is body text, not another heading', async () => {
    const before = await readOutline('memo.docx', memo());
    const edited = await edit(memo(), [{ op: 'add', after: part(before, 'Detail').id }]);
    expect(styleName(edited.outline, 'New paragraph')).toBe('Text');
  });

  it('makes a block a heading, a quote, plain text again', async () => {
    const before = await readOutline('memo.docx', memo());
    const id = part(before, 'North led').id;
    const heading = await edit(memo(), [{ op: 'setLayout', part: id, layout: 'heading2' }]);
    expect(styleName(heading.outline, 'North led')).toBe('Heading 2');
    expect(part(heading.outline, 'North led').fields[0].role).toBe('heading');
    const quote = await edit(heading.bytes, [{ op: 'setLayout', part: id, layout: 'quote' }]);
    expect(styleName(quote.outline, 'North led')).toBe('Quote');
    const plain = await edit(quote.bytes, [{ op: 'setLayout', part: id, layout: 'paragraph' }]);
    expect(styleName(plain.outline, 'North led')).toBe('Text');
    await expect(
      edit(memo(), [{ op: 'setLayout', part: id, layout: 'Nope' }])
    ).rejects.toMatchObject({ code: 'NO_SUCH_TARGET' });
  });

  it('makes text a numbered list that runs on from one item to the next', async () => {
    const before = await readOutline('memo.docx', memo());
    const edited = await edit(memo(), [
      {
        op: 'setLayout',
        part: part(before, 'The quarter closed ahead of plan.').id,
        layout: 'numbered',
      },
      {
        op: 'setLayout',
        part: part(before, 'Revenue grew twelve percent on the year.').id,
        layout: 'numbered',
      },
    ]);
    expect(styleName(edited.outline, 'The quarter closed ahead of plan.')).toBe('Numbered list');
    expect(styleName(edited.outline, 'Revenue grew twelve percent on the year.')).toBe(
      'Numbered list'
    );
    const xml = await (
      await JSZip.loadAsync(edited.bytes)
    )
      .file('word/document.xml')!
      .async('string');
    // Both items are in one list: the second took the first's.
    const lists = [...xml.matchAll(/<w:numPr><w:ilvl w:val="0"\/><w:numId w:val="(\d+)"\/>/g)].map(
      (match) => match[1]
    );
    expect(lists).toHaveLength(2);
    expect(lists[0]).toBe(lists[1]);
    // The bold run in the second is still there.
    expect(xml).toContain('<w:b/></w:rPr><w:t>twelve percent</w:t>');
  });

  it('sets a list item and a paragraph further in, and back out, and no further', async () => {
    const before = await readOutline('memo.docx', memo());
    const item = part(before, 'South held').id;
    const text = part(before, 'The quarter closed ahead of plan.').id;
    expect(part(before, 'South held').indent).toBe(0);
    const inward = await edit(memo(), [
      { op: 'indent', part: item, by: 1 },
      { op: 'indent', part: text, by: 1 },
      { op: 'indent', part: text, by: 1 },
    ]);
    expect(inward.summary).toBe('Indented paragraph 6 and 1 more change');
    expect(part(inward.outline, 'South held').indent).toBe(1);
    expect(styleName(inward.outline, 'South held')).toBe('Bulleted list');
    expect(part(inward.outline, 'The quarter closed ahead of plan.').indent).toBe(2);
    const back = await edit(inward.bytes, [
      { op: 'indent', part: item, by: -1 },
      { op: 'indent', part: text, by: -1 },
      { op: 'indent', part: text, by: -1 },
    ]);
    expect(part(back.outline, 'South held').indent).toBe(0);
    expect(part(back.outline, 'The quarter closed ahead of plan.').indent).toBe(0);
    await expect(edit(back.bytes, [{ op: 'indent', part: text, by: -1 }])).rejects.toMatchObject({
      code: 'INVALID',
    });
  });

  it('does not write in a table, or empty a paragraph', async () => {
    const before = await readOutline('memo.docx', memo());
    await expect(
      edit(memo(), [
        { op: 'setText', part: part(before, 'Table, 2 × 2').id, field: 't', text: 'x' },
      ])
    ).rejects.toMatchObject({ code: 'UNSUPPORTED' });
    await expect(
      edit(memo(), [{ op: 'setText', part: part(before, 'Detail').id, field: 't', text: '  ' }])
    ).rejects.toMatchObject({ code: 'INVALID' });
    await expect(
      edit(memo(), [{ op: 'setNotes', part: part(before, 'Detail').id, text: 'x' }])
    ).rejects.toMatchObject({ code: 'UNSUPPORTED' });
  });
});

describe('a document the chat’s own renderer made', () => {
  it('reads and takes the same changes', async () => {
    const rendered = await renderDocument(
      'docx',
      'memo.docx',
      '# Board memo\n\nThe frog has the nuggets.\n\n- First point\n- Second point\n'
    );
    const bytes = new Uint8Array(rendered.bytes);
    const before = await readOutline('memo.docx', bytes);
    expect(labels(before)).toEqual([
      'Board memo',
      'The frog has the nuggets.',
      'First point',
      'Second point',
    ]);
    const edited = await edit(bytes, [
      { op: 'setText', part: part(before, 'First point').id, field: 't', text: 'Only point' },
      { op: 'remove', part: part(before, 'Second point').id },
      { op: 'move', part: part(before, 'The frog has the nuggets.').id, to: 2 },
    ]);
    expect(labels(await readOutline('memo.docx', edited.bytes))).toEqual([
      'Board memo',
      'Only point',
      'The frog has the nuggets.',
    ]);
  });
});

describe('a document with no style or list of the kind asked for', () => {
  it('gets a plain one, and still opens as what it was made', async () => {
    const rendered = await renderDocument('docx', 'memo.docx', 'One line.\n\nAnother line.\n');
    const bytes = new Uint8Array(rendered.bytes);
    const before = await readOutline('memo.docx', bytes);
    const edited = await edit(bytes, [
      { op: 'setLayout', part: before.parts[0].id, layout: 'quote' },
      { op: 'setLayout', part: before.parts[1].id, layout: 'bullet' },
      { op: 'add', after: before.parts[1].id, layout: 'subtitle', text: 'A subtitle' },
    ]);
    const after = await readOutline('memo.docx', edited.bytes);
    expect(after.parts.map((block) => [block.label, block.layout])).toEqual([
      ['One line.', 'quote'],
      ['Another line.', 'bullet'],
      ['A subtitle', 'subtitle'],
    ]);
  });
});
