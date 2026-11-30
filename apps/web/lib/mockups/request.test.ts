/**
 * A mockup request's promises: a call the model can make is parsed once,
 * the same way by the tool, the route and the thread; what is missing or
 * out of bounds is refused in words the model can act on; sizes are
 * clamped, not refused.
 */

import { followsTheme, parseMockupRequest, type MockupRequest } from './request';

const ok = { title: 'Settings', format: 'react', source: 'export default () => null;' };

describe('parseMockupRequest', () => {
  it('takes a minimal request, with the defaults filled in', () => {
    expect(parseMockupRequest(ok)).toEqual({
      ok: true,
      request: {
        title: 'Settings',
        format: 'react',
        source: 'export default () => null;',
        css: '',
        width: 1024,
        height: null,
        interactive: false,
      },
    });
  });

  it('is live in the thread only when it says so', () => {
    const live = parseMockupRequest({ ...ok, interactive: true });
    expect(live.ok && live.request.interactive).toBe(true);
    const said = parseMockupRequest({ ...ok, interactive: 'yes' });
    expect(said.ok && said.request.interactive).toBe(false);
  });

  it('names an untitled mockup rather than refusing it', () => {
    const parsed = parseMockupRequest({ ...ok, title: '   ' });
    expect(parsed.ok && parsed.request.title).toBe('Mockup');
  });

  it('clamps width and height into their range', () => {
    const parsed = parseMockupRequest({ ...ok, width: 50, height: 99_999 });
    expect(parsed.ok && [parsed.request.width, parsed.request.height]).toEqual([240, 4000]);
  });

  it.each([
    ['a format that does not exist', { ...ok, format: 'vue' }, /format must be/],
    ['no source', { ...ok, source: '  ' }, /source is required/],
    ['a huge source', { ...ok, source: 'x'.repeat(80_001) }, /most a mockup may be/],
    ['css that is not text', { ...ok, css: 3 }, /css must be text/],
    ['an svg that is not an svg', { ...ok, format: 'svg', source: '<div/>' }, /<svg>/],
    ['a width that is not a number', { ...ok, width: '800' }, /numbers of pixels/],
  ])('refuses %s', (_name, input, message) => {
    const parsed = parseMockupRequest(input);
    expect(parsed.ok).toBe(false);
    expect(!parsed.ok && parsed.message).toMatch(message);
  });

  it('refuses what is not an object', () => {
    expect(parseMockupRequest(null).ok).toBe(false);
    expect(parseMockupRequest([]).ok).toBe(false);
    expect(parseMockupRequest('<div/>').ok).toBe(false);
  });
});

describe('followsTheme', () => {
  const of = (overrides: Record<string, unknown>): MockupRequest => {
    const parsed = parseMockupRequest({
      title: 'T',
      format: 'html',
      source: '<p>x</p>',
      ...overrides,
    });
    if (!parsed.ok) throw new Error(parsed.message);
    return parsed.request;
  };

  it('is true for a mockup built from Renkei’s components', () => {
    expect(
      followsTheme(
        of({
          format: 'react',
          source: "import { Card } from '@renkei/ui';\nexport default () => <Card />;",
        })
      )
    ).toBe(true);
  });

  it('is true for one with dark: classes, in its markup or its css', () => {
    expect(followsTheme(of({ source: '<p class="dark:text-white">x</p>' }))).toBe(true);
    expect(followsTheme(of({ css: '.a { @apply dark:bg-black; }' }))).toBe(true);
  });

  it('is false for one designed for a white page, and for an svg', () => {
    expect(followsTheme(of({ source: '<p class="text-gray-900">x</p>' }))).toBe(false);
    // "dark:" inside a word or a sentence is not a class.
    expect(followsTheme(of({ source: '<p>The room was semidark: nobody spoke.</p>' }))).toBe(false);
    expect(
      followsTheme(of({ format: 'svg', source: '<svg viewBox="0 0 1 1" class="dark:x"/>' }))
    ).toBe(false);
  });
});
