import { Kysely, sql } from 'kysely';

/**
 * Code themes: the colours source code is drawn in become data. What used
 * to be one fixed palette in the stylesheet and the editor is now the
 * `code_themes` setting — a list of named themes an administrator edits,
 * each made for the light or the dark page, with a default for each
 * (@renkei/user-prefs' code-themes.ts). This seeds it with the two themes
 * the app drew until now, each its scheme's default, so nothing looks
 * different on the day this runs. A deployment that already has the
 * setting keeps what it has.
 *
 * The colours are frozen here on purpose: from now on a theme changes
 * when someone edits it, not when this file does. Booleans start in the
 * colour numbers have, which is how the fixed palette drew them.
 */
const SEED = {
  themes: [
    {
      id: 'renkei-light',
      name: 'Renkei Light',
      scheme: 'light',
      colors: {
        comments: '#6b7280',
        keywords: '#7e22ce',
        types: '#0f766e',
        functions: '#1d4ed8',
        strings: '#047857',
        numbers: '#b45309',
        booleans: '#b45309',
        properties: '#0369a1',
        identifiers: '#be123c',
        punctuation: '#6b7280',
        additions: '#047857',
        deletions: '#b91c1c',
      },
    },
    {
      id: 'renkei-dark',
      name: 'Renkei Dark',
      scheme: 'dark',
      colors: {
        comments: '#9ca3af',
        keywords: '#d8b4fe',
        types: '#5eead4',
        functions: '#93c5fd',
        strings: '#6ee7b7',
        numbers: '#fcd34d',
        booleans: '#fcd34d',
        properties: '#7dd3fc',
        identifiers: '#fda4af',
        punctuation: '#9ca3af',
        additions: '#6ee7b7',
        deletions: '#fca5a5',
      },
    },
  ],
  light: 'renkei-light',
  dark: 'renkei-dark',
};

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    INSERT INTO settings (key, value, updated_at)
    VALUES ('code_themes', ${JSON.stringify(SEED)}::jsonb, NOW())
    ON CONFLICT (key) DO NOTHING
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM settings WHERE key = 'code_themes'`.execute(db);
}
