import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';

/**
 * ESLint flat config for the React app.
 *
 * The two plugins here earn their place by catching bugs a human reviewer
 * reliably misses.
 */
export default [
  {
    files: ['src/**/*.{js,jsx}'],

    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: {
        ...globals.browser,
      },
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
    },

    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },

    rules: {
      /**
       * The Rules of Hooks. `rules-of-hooks` catches conditional hook calls,
       * which corrupt React's internal hook ordering and produce errors that
       * point at entirely the wrong component.
       *
       * `exhaustive-deps` is set to ERROR, not the usual warn. A missing
       * dependency means an effect closes over a stale value -- the single most
       * common source of "why is my state one render behind?" bugs. Left as a
       * warning it gets ignored until there are 200 of them.
       */
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',

      /**
       * Fast Refresh only preserves component state when a module exports
       * components exclusively. Mixing a component and a helper in one file
       * silently degrades hot reload to a full remount, and you lose form state
       * on every save without understanding why.
       */
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],

      // --- General correctness -------------------------------------------
      'no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^[A-Z_]', caughtErrors: 'all' },
      ],
      'no-var': 'error',
      'prefer-const': 'error',
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-empty': ['error', { allowEmptyCatch: true }],

      // console.warn and console.error are legitimate in an ErrorBoundary and
      // for developer warnings; console.log left in shipped code is not.
      'no-console': ['warn', { allow: ['warn', 'error'] }],
    },
  },
];
