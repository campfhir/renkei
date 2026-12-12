import { initialsOf, photoAddress, photoKey, photoTypeOf, squareCrop } from './photo';

describe('what a photo may be', () => {
  it('a PNG, a JPEG or a WebP', () => {
    expect(photoTypeOf('image/png')).toBe('image/png');
    expect(photoTypeOf('image/jpeg')).toBe('image/jpeg');
    expect(photoTypeOf('image/webp')).toBe('image/webp');
  });

  it('not an SVG, a GIF, or anything that is not a picture', () => {
    expect(photoTypeOf('image/svg+xml')).toBeNull();
    expect(photoTypeOf('image/gif')).toBeNull();
    expect(photoTypeOf('text/html')).toBeNull();
    expect(photoTypeOf(null)).toBeNull();
  });
});

describe('where a photo is fetched from', () => {
  it('a bot’s by its id and a person’s by their subject, with when it was set', () => {
    expect(photoAddress('agent', 'a1', '2026-01-01T00:00:00.000Z')).toBe(
      '/api/agents/a1/photo?v=2026-01-01T00%3A00%3A00.000Z'
    );
    expect(photoAddress('person', 'ada@example.com', 'v2')).toBe(
      '/api/people/ada%40example.com/photo?v=v2'
    );
  });

  it('a bot and a person with the same id are told apart in the page’s list', () => {
    expect(photoKey('agent', 'x')).not.toBe(photoKey('person', 'x'));
  });
});

describe('the square taken from a picture', () => {
  it('a square picture is taken whole', () => {
    expect(squareCrop(400, 400)).toEqual({ x: 0, y: 0, side: 400 });
  });

  it('a wide picture loses its sides evenly', () => {
    expect(squareCrop(600, 400)).toEqual({ x: 100, y: 0, side: 400 });
  });

  it('a tall picture loses its top and bottom evenly', () => {
    expect(squareCrop(300, 501)).toEqual({ x: 0, y: 100, side: 300 });
  });
});

describe('the letters shown where there is no photo', () => {
  it('first and last name give two letters', () => {
    expect(initialsOf('Ada Lovelace')).toBe('AL');
    expect(initialsOf('  ada   king  lovelace ')).toBe('AL');
  });

  it('one word or an email gives its first letter; nothing gives a question mark', () => {
    expect(initialsOf('ada@example.com')).toBe('A');
    expect(initialsOf('')).toBe('?');
  });
});
