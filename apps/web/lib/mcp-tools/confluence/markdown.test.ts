/**
 * Confluence images: a file name resolves against the page's attachments,
 * a URL is shown as it is, and reading turns attachments back into the
 * names, so a page read and written back keeps its pictures.
 */

import {
  attachmentImages,
  confluenceBodyToMarkdown,
  bodyHasAttachments,
  imagesNotAttached,
  markdownToConfluenceBody,
  type AttachedFiles,
} from './markdown';

const files: AttachedFiles = {
  contentId: '42',
  byName: new Map([
    ['diagram.png', 'file-1'],
    ['my chart.png', 'file-2'],
  ]),
};

function written(markdown: string, attached?: AttachedFiles): unknown {
  return JSON.parse(markdownToConfluenceBody(markdown, attached).value);
}

function asBody(document: unknown): unknown {
  return { atlas_doc_format: { value: JSON.stringify(document) } };
}

describe('Confluence images', () => {
  it('shows an attached file by its name, in the page’s media collection', () => {
    expect(written('![Flow](diagram.png)', files)).toMatchObject({
      content: [
        {
          type: 'mediaSingle',
          content: [
            {
              type: 'media',
              attrs: { type: 'file', id: 'file-1', collection: 'contentId-42', alt: 'Flow' },
            },
          ],
        },
      ],
    });
  });

  it('finds a name written URL-encoded or after ./', () => {
    const doc = written('![a](my%20chart.png)\n\n![b](./diagram.png)', files);
    expect(doc).toMatchObject({
      content: [
        { content: [{ attrs: { id: 'file-2' } }] },
        { content: [{ attrs: { id: 'file-1' } }] },
      ],
    });
  });

  it('shows an image by URL without looking anything up', () => {
    expect(attachmentImages('![a](https://example.test/a.png)')).toEqual([]);
    expect(written('![a](https://example.test/a.png)')).toMatchObject({
      content: [
        {
          type: 'mediaSingle',
          content: [{ attrs: { type: 'external', url: 'https://example.test/a.png' } }],
        },
      ],
    });
  });

  it('names the images whose files are not attached', () => {
    expect(imagesNotAttached('![a](diagram.png) ![b](missing.png)', files)).toEqual([
      'missing.png',
    ]);
  });

  it('reads an attached image back as the Markdown that writes it', () => {
    const document = written('Intro\n\n![Flow](my chart.png)', files);
    const body = asBody(document);
    expect(bodyHasAttachments(body)).toBe(true);
    const names = new Map([...files.byName].map(([name, id]) => [id, name]));
    const markdown = confluenceBodyToMarkdown(body, names);
    expect(markdown).toBe('Intro\n\n![Flow](<my chart.png>)');
    expect(written(markdown, files)).toEqual(document);
  });

  it('without the names, still reads an attachment as one, not as nothing', () => {
    const body = asBody(written('![Flow](diagram.png)', files));
    expect(confluenceBodyToMarkdown(body)).toBe('[attachment: Flow]');
  });

  it('a body with only an image by URL needs no lookup', () => {
    expect(bodyHasAttachments(asBody(written('![a](https://example.test/a.png)')))).toBe(false);
  });
});
