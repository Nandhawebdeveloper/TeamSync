import globals from 'globals';

/**
 * ESLint 9 flat config.
 *
 * Flat config replaced the old `.eslintrc` cascade. It is a plain array of
 * config objects evaluated in order, which removes the guesswork about which
 * nested rc file won.
 *
 * The rules below are deliberately few. A large rule set that everyone disables
 * with inline comments is worse than a small one that is actually enforced, so
 * these target real defect classes rather than style (style is Prettier's job).
 */
export default [
  {
    files: ['src/**/*.js'],

    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: {
        ...globals.node,
      },
    },

    linterOptions: {
      // Flags `eslint-disable` comments that no longer suppress anything, so
      // stale suppressions do not accumulate and hide real problems later.
      reportUnusedDisableDirectives: 'error',
    },

    rules: {
      // --- Real bug catchers -------------------------------------------------

      // An unhandled promise rejection in Node 15+ terminates the process. This
      // catches the single most common async mistake: a forgotten `await`.
      'no-async-promise-executor': 'error',
      'require-atomic-updates': 'error',

      // `catch (e) {}` throws away the reason a request failed. If a failure is
      // genuinely ignorable, that deserves a comment explaining why.
      'no-empty': ['error', { allowEmptyCatch: false }],

      // Assigning to a function parameter makes the caller's value and the local
      // value diverge, which reads as a bug even when it is not.
      'no-param-reassign': ['error', { props: false }],

      // `==` performs type coercion, so '' == 0 and null == undefined are true.
      // `null` is exempted because `x != null` is the idiomatic null-or-undefined check.
      eqeqeq: ['error', 'always', { null: 'ignore' }],

      'no-var': 'error',
      'prefer-const': 'error',

      // Unused variables are usually a leftover from a refactor, or a typo. The
      // leading-underscore escape hatch covers intentionally ignored arguments,
      // which matters for Express error middleware where arity is significant.
      'no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'all' },
      ],

      // --- Consistency -------------------------------------------------------

      // In an ESM project a stray `require()` fails at runtime, not at lint time.
      'no-restricted-globals': [
        'error',
        { name: 'require', message: 'This package is ESM. Use `import` instead.' },
        { name: '__dirname', message: 'Not defined in ESM. Derive from import.meta.url.' },
        { name: '__filename', message: 'Not defined in ESM. Derive from import.meta.url.' },
      ],

      // Logging must go through the pino logger so it is structured and
      // redacted. console.* bypasses both. `error` and `warn` stay allowed for
      // the boot path, which runs before the logger exists.
      'no-console': ['error', { allow: ['error', 'warn'] }],
    },
  },

  {
    // The env loader and the database CLIs legitimately write to stdout before
    // (or entirely without) the logger, so they are exempt.
    files: ['src/config/env.js', 'src/db/migrate.js', 'src/db/setup.js'],
    rules: {
      'no-console': 'off',
    },
  },
];
