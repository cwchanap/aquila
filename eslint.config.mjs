/* ESLint flat config for Astro + Svelte + TypeScript */
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import astro from 'eslint-plugin-astro';
import svelte from 'eslint-plugin-svelte';
import svelteParser from 'svelte-eslint-parser';

export default [
  {
    name: 'global-linter-options',
    linterOptions: {
      reportUnusedDisableDirectives: 'off',
    },
  },
  {
    name: 'ignores',
    ignores: [
      'dist',
      '**/dist/**',
      '.astro',
      'node_modules',
      '.husky',
      'public/**/*.min.js',
      'public/**/*.min.css',
      '.vercel/**',
      'test-results/**',
      'playwright-report/**',
      'coverage/**',
      '**/*.log',
      '**/generated/**',
      'packages/stories/raw/**',
      'packages/stories/vitest.config.ts',
      'packages/infra-cloudflare/vitest.config.ts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...astro.configs['flat/recommended'],
  ...svelte.configs['flat/recommended'],
  {
    files: ['**/*.svelte'],
    languageOptions: {
      parser: svelteParser,
      parserOptions: {
        // Use TypeScript parser for <script lang="ts">
        parser: tseslint.parser,
        extraFileExtensions: ['.svelte'],
      },
      globals: {
        // Browser globals for Svelte components
        document: 'readonly',
        window: 'readonly',
        console: 'readonly',
        localStorage: 'readonly',
        Event: 'readonly',
        PageTransitionEvent: 'readonly',
        KeyboardEvent: 'readonly',
        MouseEvent: 'readonly',
        PointerEvent: 'readonly',
        Node: 'readonly',
        HTMLElement: 'readonly',
        fetch: 'readonly',
        Error: 'readonly',
      },
    },
    rules: {
      // Disabled: this is an Astro app, not SvelteKit — resolve() is unavailable
      'svelte/no-navigation-without-resolve': 'off',
    },
  },
  {
    files: ['**/*.astro'],
    // Allow TS in Astro frontmatter/scripts
    languageOptions: {
      parserOptions: {
        parser: tseslint.parser,
        extraFileExtensions: ['.astro'],
      },
    },
  },
  {
    files: ['**/*.{js,jsx,ts,tsx,mjs,cjs,svelte.ts}'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        project: true,
      },
      ecmaVersion: 2022,
      sourceType: 'module',
    },
  },
  {
    // Root-level config files are not part of any package tsconfig project
    // (adding them would leak into declaration output or change lint scope),
    // so type-aware linting cannot resolve them. Pre-existing gap.
    files: [
      'eslint.config.mjs',
      'packages/game/vite.config.ts',
      'apps/web/vitest.config.ts',
    ],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        project: false,
      },
    },
  },
  {
    files: ['**/*.test.{js,jsx,ts,tsx}', '**/__tests__/**/*.{js,jsx,ts,tsx}'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        project: null,
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
  {
    files: ['apps/web/src/**/*.{ts,svelte,astro}'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@aquila/stories',
              message:
                'Use @aquila/stories/async or /translations for runtime values; root imports must be type-only.',
              allowTypeImports: true,
            },
          ],
        },
      ],
    },
  },
];
