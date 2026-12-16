/**
 * invariant: `![alt](src)` becomes a picture only where the caller's resolver
 * knows the src; anywhere else it is a link to the src, never an id the model
 * made up.
 */

import { markdownToAdf, imageSources, type AdfMediaAttrs } from './markdown';

const known: Record<string, AdfMediaAttrs> = {
  'diagram.png': { type: 'file', id: 'file-1', collection: 'contentId-42' },
  'my chart.png': { type: 'file', id: 'file-2', collection: 'contentId-42' },
};
const image = (src: string): AdfMediaAttrs | null => known[src] ?? null;

describe('markdownToAdf images', () => {
  it('shows a known image on a line of its own as a picture, not a link', () => {
    expect(markdownToAdf('![Flow](diagram.png)', { image }).content).toEqual([
      {
        type: 'mediaSingle',
        attrs: { layout: 'center' },
        content: [
          {
            type: 'media',
            attrs: { type: 'file', id: 'file-1', collection: 'contentId-42', alt: 'Flow' },
          },
        ],
      },
    ]);
  });

  it('splits a sentence around a picture in its middle', () => {
    const doc = markdownToAdf('Before ![Flow](diagram.png) after', { image });
    expect(doc.content.map((node) => node.type)).toEqual(['paragraph', 'mediaSingle', 'paragraph']);
    expect(doc.content[0]?.content?.[0]?.text).toBe('Before ');
    expect(doc.content[2]?.content?.[0]?.text).toBe(' after');
  });

  it('puts two pictures on one line one after the other, with no empty paragraph between', () => {
    const doc = markdownToAdf('![a](diagram.png) ![b](diagram.png)', { image });
    expect(doc.content.map((node) => node.type)).toEqual(['mediaSingle', 'mediaSingle']);
  });

  it('reads a src in angle brackets, which may hold spaces, and drops a title', () => {
    const doc = markdownToAdf('![x](<my chart.png> "Q3")', { image });
    expect(doc.content[0]?.content?.[0]?.attrs?.id).toBe('file-2');
  });

  it('reads a bare src with spaces, as models write attachment names', () => {
    const doc = markdownToAdf('![x](my chart.png)', { image });
    expect(doc.content[0]?.content?.[0]?.attrs?.id).toBe('file-2');
  });

  it('writes an image nothing resolves as its alt text linked to its src', () => {
    expect(markdownToAdf('See ![Flow](unknown.png)', { image }).content).toEqual([
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'See ' },
          { type: 'text', text: 'Flow', marks: [{ type: 'link', attrs: { href: 'unknown.png' } }] },
        ],
      },
    ]);
  });

  it('without a resolver no longer leaves a stray "!" before the link', () => {
    const doc = markdownToAdf('![Flow](diagram.png)');
    expect(doc.content[0]?.content).toEqual([
      { type: 'text', text: 'Flow', marks: [{ type: 'link', attrs: { href: 'diagram.png' } }] },
    ]);
  });

  it('places a picture inside a list item and a table cell', () => {
    const list = markdownToAdf('- ![a](diagram.png)', { image });
    expect(list.content[0]?.content?.[0]?.content?.map((node) => node.type)).toEqual([
      'mediaSingle',
    ]);
    const table = markdownToAdf('| h |\n|---|\n| ![a](diagram.png) |', { image });
    const cell = table.content[0]?.content?.[1]?.content?.[0];
    expect(cell?.content?.map((node) => node.type)).toEqual(['mediaSingle']);
  });

  it('keeps an image in a heading as a link, where a picture cannot go', () => {
    const doc = markdownToAdf('# Title ![a](diagram.png)', { image });
    expect(doc.content[0]?.type).toBe('heading');
    expect(doc.content[0]?.content?.[1]?.marks?.[0]?.type).toBe('link');
  });

  it('leaves an image in code, or an escaped one, as literal text', () => {
    expect(markdownToAdf('`![a](diagram.png)`', { image }).content[0]?.content?.[0]?.text).toBe(
      '![a](diagram.png)'
    );
    const escaped = markdownToAdf('\\![a](diagram.png)', { image }).content[0]?.content;
    expect(escaped?.[0]?.text).toBe('!');
    expect(escaped?.[1]?.marks?.[0]?.type).toBe('link');
  });

  it('a plain link stays a link', () => {
    const doc = markdownToAdf('[docs](diagram.png)', { image });
    expect(doc.content[0]?.content?.[0]?.marks?.[0]).toEqual({
      type: 'link',
      attrs: { href: 'diagram.png' },
    });
  });
});

describe('imageSources', () => {
  it('lists each image src once, and none from code', () => {
    expect(
      imageSources('![a](x.png) and ![b](x.png)\n\n```\n![c](y.png)\n```\n\n- ![d](<z z.png>)')
    ).toEqual(['x.png', 'z z.png']);
  });
});
