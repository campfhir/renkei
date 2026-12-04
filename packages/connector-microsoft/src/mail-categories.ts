/**
 * The mailbox's category list (Graph's masterCategories): the names a
 * message can be tagged with and the colour each one shows in. Graph spells
 * a colour as one of 25 presets ("preset0" … "preset24") or "none"; people
 * say "red". This is the map between the two, in Graph's own order.
 */

const COLORS = [
  'red',
  'orange',
  'brown',
  'yellow',
  'green',
  'teal',
  'olive',
  'blue',
  'purple',
  'cranberry',
  'steel',
  'dark steel',
  'gray',
  'dark gray',
  'black',
  'dark red',
  'dark orange',
  'dark brown',
  'dark yellow',
  'dark green',
  'dark teal',
  'dark olive',
  'dark blue',
  'dark purple',
  'dark cranberry',
] as const;

/** Every colour a category can take, as a person names it; "none" first. */
export const CATEGORY_COLORS: readonly string[] = ['none', ...COLORS];

const squashed = (value: string): string => value.toLowerCase().replace(/[\s_-]+/g, '');

/** A colour name ("Dark Blue", "darkblue", "grey") or a preset as Graph's value, else null. */
export function categoryPreset(color: string): string | null {
  const wanted = squashed(color).replace('grey', 'gray');
  if (!wanted) return null;
  if (wanted === 'none') return 'none';
  const preset = /^preset(\d{1,2})$/.exec(wanted);
  if (preset) return Number(preset[1]) < COLORS.length ? `preset${Number(preset[1])}` : null;
  const index = COLORS.findIndex((name) => squashed(name) === wanted);
  return index >= 0 ? `preset${index}` : null;
}

/** Graph's preset as the colour's name; an unknown value is shown as given. */
export function categoryColorName(preset: string): string {
  if (!preset || preset.toLowerCase() === 'none') return 'none';
  const match = /^preset(\d{1,2})$/i.exec(preset);
  return (match && COLORS[Number(match[1])]) || preset;
}
