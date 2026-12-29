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
    expect(styleName(outline, 'North led')).toBe('List Bullet');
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
    expect(styleName(edited.outline, 'West opened')).toBe('List Bullet');
    expect(edited.moved[part(before, 'Revenue grew twelve percent on the year.').id]).toBeNull();
    const copied = await edit(edited.bytes, [
      { op: 'duplicate', part: part(edited.outline, 'Table, 2 × 2').id },
    ]);
    expect(labels(copied.outline).filter((label) => label === 'Table, 2 × 2')).toHaveLength(2);
  });

  it('a paragraph added after a heading is body text, not another heading', async () => {
    const before = await readOutline('memo.docx', memo());
    const edited = await edit(memo(), [{ op: 'add', after: part(before, 'Detail').id }]);
    expect(styleName(edited.outline, 'New paragraph')).toBe('Normal');
  });

  it('changes a paragraph’s style to one the document has', async () => {
    const before = await readOutline('memo.docx', memo());
    const heading2 = before.layouts.find((layout) => layout.name === 'Heading 2')!;
    const edited = await edit(memo(), [
      { op: 'setLayout', part: part(before, 'North led').id, layout: heading2.id },
    ]);
    expect(styleName(edited.outline, 'North led')).toBe('Heading 2');
    expect(part(edited.outline, 'North led').fields[0].role).toBe('heading');
    await expect(
      edit(memo(), [{ op: 'setLayout', part: part(before, 'North led').id, layout: 'Nope' }])
    ).rejects.toMatchObject({ code: 'NO_SUCH_TARGET' });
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
