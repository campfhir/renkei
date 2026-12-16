import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import safeFunctions from '@campfhir/safe-functions';
import logTemplateFields from './scripts/eslint-rules/log-template-fields.js';
import commentTags from './scripts/eslint-rules/comment-tags.js';
import { readFileSync } from 'node:fs';

// How many untagged comments each file had when `renkei/comment-tags` was
// turned on; a file may keep that many and no more. Lowered by
// `pnpm comment-tags:baseline`, which reads every file with none allowed.
const untaggedComments =
  process.env.COMMENT_TAGS_BASELINE === 'none'
    ? {}
    : JSON.parse(
        readFileSync(
          new URL('./scripts/eslint-rules/comment-tags-baseline.json', import.meta.url),
          'utf8'
        )
      );

export default [
  {
    ignores: [
      '**/.next/**',
      '**/dist/**',
      '**/node_modules/**',
      '.claude/worktrees/**',
      '**/*.config.js',
      '**/*.config.mjs',
      // Cleaner-library scripts are pasteable payloads, not module code:
      // nothing imports them, so the exported function is "unused" by
      // definition, and their exact text is what an admin copies into the
      // editor. Correctness is enforced by `verify:cleaners`, which runs
      // each one in the real sandbox against recorded cases.
      //
      // Numbered, so this covers the payloads and NOT cleaner-globals.d.ts
      // beside them, which is ordinary source and wants ordinary linting.
      'packages/email-sanitizer/scripts/cleaner-library/[0-9]*.ts',
      'packages/db/scripts/build-migrations.js',
      'apps/web/scripts/fix-async-warnings.ts',
      'apps/web/scripts/generate-log-ship-keys.mjs',
      // Standalone widget-bundle build script, same category.
      'apps/web/lib/mcp-widgets/build.mjs',
      // Plain Node CJS jest setupFiles entry — no tsconfig project covers it,
      // same category as the standalone scripts above.
      'apps/web/jest.env-integration.js',
      // Plain Node CJS jest transform for ESM-only packages (jose) — same
      // category as the setupFiles entry above.
      'apps/web/jest.esm-transform.cjs',
      // Service worker: runs in its own global scope (`self`, `clients`),
      // served as-is from public/, outside every tsconfig project — same
      // category as the standalone scripts above.
      'apps/web/public/sw.js',
      // Audio worklet: runs on the audio thread in its own global scope
      // (`AudioWorkletProcessor`, `registerProcessor`), loaded by URL from
      // public/ — same category as the service worker above.
      'apps/web/public/voice-capture-worklet.js',
      // Standalone vendoring script: runs via tsx, no tsconfig project covers it.
      'scripts/trim-graph-openapi.ts',
      // Changelog guard: plain Node ESM run directly (`pnpm changelog`) and
      // its test, outside every tsconfig project — same category as above.
      'scripts/changelog.mjs',
      'scripts/changelog.test.mjs',
      // The compose and Node-version guards: plain Node ESM run directly in
      // CI, and the latter's test — same category as the changelog guard.
      'scripts/check-compose-secrets.mjs',
      'scripts/check-node-version.mjs',
      'scripts/check-node-version.test.mjs',
      // The test database launcher and the release version: plain Node ESM
      // run directly (`pnpm test`, CI's release job), and the latter's test.
      'scripts/test-db.mjs',
      'scripts/release-version.mjs',
      'scripts/release-version.test.mjs',
      // The unit test groups CI runs side by side, and its test.
      'scripts/test-groups.mjs',
      'scripts/test-groups.test.mjs',
      // The local ESLint rules themselves — plain ESM consumed by this config,
      // outside every tsconfig project, same category as the scripts above.
      'scripts/eslint-rules/**',
      // The audit (`pnpm code-audit`): plain Node ESM run by hand, and its
      // own lint config — same category as the scripts above.
      'scripts/audit/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: {
      // No type information (no parserOptions.project): no rule enabled
      // here reads it. The type-aware rules are safe-functions' `result/*`,
      // and they are not on: the `rules` key below replaces the
      // recommended config's `rules`, so only its plugin registration
      // survives the spread. Building the programs anyway cost ~9GB and
      // ~2.5 minutes for no finding (one TS program per package tsconfig,
      // each re-checking the workspace packages it imports from source).
      //
      // Turning `result/*` on means bringing types back. Do it with one
      // shared lint program (a root tsconfig.eslint.json over the Node-only
      // packages) plus their own tsconfig for the packages that type
      // differently (apps/web: Next's globals and JSX; worker-sandbox,
      // voice, delegate-client: the DOM lib; the cleaner payloads), not
      // with `project: true`: ~6GB instead of 9GB+.
      parser: tseslint.parser,
    },
    ...safeFunctions.configs.recommended,
    plugins: {
      ...safeFunctions.configs.recommended.plugins,
      // Local rules live in scripts/eslint-rules. See that file for why a
      // type cannot catch what this one catches.
      renkei: { rules: { 'log-template-fields': logTemplateFields, 'comment-tags': commentTags } },
    },
    rules: {
      // `application`, `version` and `commit` are handed to createLogger as
      // global attributes in each app's logger.ts, so they resolve on every
      // record without a call site repeating them.
      'renkei/log-template-fields': [
        'error',
        { globalAttributes: ['application', 'version', 'commit'] },
      ],
      // A comment starts with what kind of comment it is (`why:`,
      // `invariant:`, `security:`, `vendor:`, `example:`, `todo:`).
      'renkei/comment-tags': ['error', { baseline: untaggedComments }],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-assertions': [
        'error',
        {
          assertionStyle: 'never',
        },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
        },
      ],
    },
  },
  {
    // A migration is history: it is never edited again, and its comment is
    // the record of why the schema changed.
    files: ['packages/db/src/migrations/**'],
    rules: { 'renkei/comment-tags': 'off' },
  },
  {
    files: [
      'packages/db/src/**/*.ts',
      'apps/web/lib/mcp-tools/**/*.ts',
      'apps/web/lib/mcp-tools/**/*.tsx',
      'apps/web/app/api/**/*.ts',
      'apps/web/app/**/*page.tsx',
      'apps/web/app/**/*layout.tsx',
      'apps/web/app/tenant/**/*.tsx',
      'apps/web/lib/auth-utils.ts',
      'apps/web/lib/actionable-items.ts',
      'apps/web/lib/logging/bored-logger.ts',
      'apps/web/lib/util/retry.ts',
      'apps/web/lib/ui/**/*.tsx',
    ],
    rules: {
      'result/no-unwrapped-async': 'off',
    },
  },
  {
    files: ['apps/web/lib/mcp-tools/**/*.ts', 'apps/web/lib/mcp-tools/**/*.tsx'],
    rules: {
      'result/no-throw': 'off',
    },
  },
];
