import { buttonLabel, logoFor, logoTypeOf, parseButtonText } from './branding-rules';

const bytes = (...values: number[]) => new Uint8Array(values);
const text = (value: string) => new TextEncoder().encode(value);

describe('the organization’s sign-in, as shown', () => {
  it('the button says the organization’s words, or the app’s own with none', () => {
    expect(buttonLabel(' Sign in with SSO ')).toBe('Sign in with SSO');
    expect(buttonLabel('  ')).toBe('Your organization');
  });

  it('stored words are read whatever was stored', () => {
    expect(parseButtonText({ buttonText: ' SSO ' })).toBe('SSO');
    expect(parseButtonText({ buttonText: 7 })).toBe('');
    expect(parseButtonText(undefined)).toBe('');
  });

  it('a page with no logo of its own draws the other’s', () => {
    expect(logoFor({ light: 'L', dark: null })).toEqual({ light: 'L', dark: 'L' });
    expect(logoFor({ light: null, dark: 'D' })).toEqual({ light: 'D', dark: 'D' });
    expect(logoFor({ light: 'L', dark: 'D' })).toEqual({ light: 'L', dark: 'D' });
    expect(logoFor({ light: null, dark: null })).toBeNull();
  });

  it('a picture is known by its own beginning, not by what it was called', () => {
    expect(logoTypeOf(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d))).toBe('image/png');
    expect(logoTypeOf(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg');
    expect(logoTypeOf(text('RIFF\u0000\u0000\u0000\u0000WEBPVP8 '))).toBe('image/webp');
    expect(logoTypeOf(text('<?xml version="1.0"?>\n<!-- a logo -->\n<svg xmlns="x"></svg>'))).toBe(
      'image/svg+xml'
    );
    expect(logoTypeOf(text('<svg viewBox="0 0 1 1"/>'))).toBe('image/svg+xml');
  });

  it('anything else is no logo: a page, a script, a GIF', () => {
    expect(logoTypeOf(text('<html><svg></svg></html>'))).toBeNull();
    expect(logoTypeOf(text('\uFEFF<!-- a --><!-- b -->\n<!DOCTYPE svg PUBLIC "x">\n<svg>'))).toBe(
      'image/svg+xml'
    );
    expect(logoTypeOf(text('<!-- never closed <svg>'))).toBeNull();
    expect(logoTypeOf(text('<svgx>'))).toBeNull();
    // Comment openings by the hundred, none an SVG: answered at once.
    expect(logoTypeOf(text(`<!--${'--><!--'.repeat(300)}`))).toBeNull();
    expect(logoTypeOf(text('alert(1)'))).toBeNull();
    expect(logoTypeOf(text('GIF89a'))).toBeNull();
    expect(logoTypeOf(bytes())).toBeNull();
  });
});
