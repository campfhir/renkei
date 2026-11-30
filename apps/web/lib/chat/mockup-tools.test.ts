/**
 * chat_show_mockup's promises: a mockup that builds is answered with a
 * line that tells the model what the person now sees and not to repeat the
 * code; one that does not is the error the model sees, compiler message and
 * all; it never asks permission (read-only) and stores nothing.
 */

import { createLocalToolSet, type LocalToolContext } from './local-tools';
import { mockupTools } from './mockup-tools';
import { resourceCipher } from './content-crypto';

/** A chat key for the fixtures: the ciphers under test only care that one is there. */
const testCipher = resourceCipher({
  id: '00000000-0000-4000-8000-00000000c1fe',
  key: Buffer.alloc(32, 7),
});

const context: LocalToolContext = {
  subject: 'u1',
  chatId: 'c1',
  cipher: testCipher,
  projectId: null,
  readOnly: false,
};

const set = createLocalToolSet(mockupTools());

describe('chat_show_mockup', () => {
  it('is offered, and read-only so it never asks', () => {
    expect(set.has('chat_show_mockup')).toBe(true);
    expect(set.readOnlyNames()).toContain('chat_show_mockup');
  });

  it('answers a mockup that builds with what the person sees', async () => {
    const result = await set.run(
      'chat_show_mockup',
      { title: 'Login', format: 'html', source: '<form class="p-6">…</form>', width: 390 },
      context
    );
    expect(result.isError).toBe(false);
    expect(result.content[0]).toMatchObject({ type: 'text' });
    const text = result.content.map((block) => ('text' in block ? block.text : '')).join('');
    expect(text).toContain('Login');
    expect(text).toContain('390px');
    expect(text).toContain('full screen');
    expect(text).toContain('do not paste its code again');
  });

  it('hands the compiler’s complaint back to the model', async () => {
    const result = await set.run(
      'chat_show_mockup',
      { title: 'Broken', format: 'react', source: 'export default () => <div>;' },
      context
    );
    expect(result.isError).toBe(true);
    const text = result.content.map((block) => ('text' in block ? block.text : '')).join('');
    expect(text).toMatch(/did not compile/);
  });

  it('refuses a bad request before building anything', async () => {
    const result = await set.run(
      'chat_show_mockup',
      { title: 'x', format: 'pdf', source: 'x' },
      context
    );
    expect(result.isError).toBe(true);
  });
});

describe('chat_show_chart', () => {
  const sales = {
    kind: 'bar',
    title: 'Sales by quarter',
    columns: ['Quarter', 'North'],
    rows: [
      ['Q1', 10],
      ['Q2', 20],
    ],
  };

  it('is offered, and read-only so it never asks', () => {
    expect(set.has('chat_show_chart')).toBe(true);
    expect(set.readOnlyNames()).toContain('chat_show_chart');
  });

  it('answers a chart that can be drawn with what the person can do with it', async () => {
    const result = await set.run('chat_show_chart', sales, context);
    expect(result.isError).toBe(false);
    const text = result.content.map((block) => ('text' in block ? block.text : '')).join('');
    expect(text).toContain('Sales by quarter');
    expect(text).toContain('live in the chat');
  });

  it('says what is wrong with a request it cannot draw', async () => {
    const result = await set.run('chat_show_chart', { ...sales, series: ['West'] }, context);
    expect(result.isError).toBe(true);
    const text = result.content.map((block) => ('text' in block ? block.text : '')).join('');
    expect(text).toMatch(/series must name value columns/);
  });
});

describe('chat_show_chart from a source', () => {
  const view = { kind: 'bar', title: 'Sales' };

  it('takes a source or rows of its own, not both', async () => {
    const result = await set.run(
      'chat_show_chart',
      { ...view, source: { pasted: true }, columns: ['a'], rows: [[1]] },
      context
    );
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toBe('Give source, or columns and rows — not both.');
  });

  it('refuses a source that names no place, and a shape that is not one', async () => {
    const nowhere = await set.run('chat_show_chart', { ...view, source: {} }, context);
    expect(nowhere.content[0]?.text).toMatch(/source names one place/);
    const shaped = await set.run(
      'chat_show_chart',
      { ...view, source: { pasted: true }, shape: { measures: [{ how: 'median' }] } },
      context
    );
    expect(shaped.content[0]?.text).toMatch(/one of sum, average, count, min, max/);
  });
});

describe('a mockup the person uses where it sits', () => {
  it('is told to the model as live in the thread', async () => {
    const result = await set.run(
      'chat_show_mockup',
      { title: 'Tip calculator', format: 'html', source: '<input class="p-2">', interactive: true },
      context
    );
    const text = result.content.map((block) => ('text' in block ? block.text : '')).join('');
    expect(text).toContain('live in the thread');
    expect(text).not.toContain('full screen');
  });
});
