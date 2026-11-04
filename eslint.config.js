import js from '@eslint/js';
import eslintConfigPrettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    // examples/** is a separate demo package with its own package.json/tsconfig
    // and its own tooling story — not part of this library's quality gate.
    // legacy-reference/** holds frozen pre-redesign file snapshots (see
    // specs/pluggable-adapters/tasks.md task 0) — not part of the tsconfig
    // project, never built or imported, kept only for side-by-side diffing.
    ignores: [
      'dist/**',
      'api-docs/**',
      'node_modules/**',
      'coverage/**',
      'examples/**',
      'specs/**/legacy-reference/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // SQL/column-name strings are intentionally built from compile-time
      // declarations (see scope.ts) — template-literal SQL is reviewed by
      // hand, not something a generic `no-template-curly-in-string`-style
      // rule would help with. No relaxations beyond the defaults needed yet.
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
    },
  },
  {
    files: ['*.config.ts', '*.config.js', 'scripts/*.mjs', 'scripts/**/*.mjs'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: {
      globals: { ...globals.node },
    },
  },
  {
    // The playground's browser client: plain JS, runs in a browser (not
    // Node), not part of the tsconfig project — so it gets browser globals
    // and no TS project-service type-checking, same treatment as the
    // Node-side .mjs scripts above.
    files: ['scripts/playground/web/client/**/*.js'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: {
      globals: { ...globals.browser },
    },
  },
  eslintConfigPrettier
);
