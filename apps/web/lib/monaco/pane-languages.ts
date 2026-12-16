/**
 * vendor: Monaco's TypeScript worker attaches itself to every `typescript` and
 * `javascript` model on the page (the admin script editor wants that, one file
 * with its types supplied) and cannot be detached from a language once it has.
 * It knows one file at a time, so it would underline every import of a
 * repository it cannot see and double every completion a real language server
 * offers.
 *
 * why: so the code pane's models speak languages of their own, coloured by the
 * same grammars and configured the same way (registered in setup.ts), that the
 * worker never hears of. Kept apart from setup.ts because that module imports
 * Monaco itself, which cannot load on the server, and the pane's state hook
 * needs these names on both sides.
 */

export const PANE_LANGUAGE_ALIASES: Readonly<Record<string, string>> = {
  typescript: 'renkei-typescript',
  javascript: 'renkei-javascript',
};

export function paneLanguageId(language: string): string {
  return PANE_LANGUAGE_ALIASES[language] ?? language;
}
