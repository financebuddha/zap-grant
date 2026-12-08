import js from '@eslint/js';
import eslintConfigPrettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    // examples/** is a separate demo package with its own package.json/tsconfig
    // and its own tooling story — not part of this library's quality gate.
    ignores: ['dist/**', 'api-docs/**', 'node_modules/**', 'coverage/**', 'examples/**'],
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
  eslintConfigPrettier
);
