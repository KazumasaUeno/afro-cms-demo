// ESLint flat config (U2). STATUS: NOT RUN - `eslint` and a TypeScript parser (typescript-eslint) are not approved dependencies (plan 6.1).
// The ENFORCED check today is `npm run lint` (src/platform/lint/import-guard.ts: dependency-free, follows relative imports transitively).
// Once eslint + typescript-eslint are approved, add `languageOptions.parser` and run both. The rule below is the same policy.
const FIREBASE = ['firebase', 'firebase/*', 'firebase-admin', 'firebase-admin/*', 'firebase-functions', 'firebase-functions/*', '@firebase/*', '@google-cloud/firestore'];

export default [
  {
    files: ['contracts/**/*.ts', 'src/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: FIREBASE.map((group) => ({ group: [group], message: 'backend/ must not depend on Firebase (plan 5-3). Reuse pure functions via a relative read-only import or src/vendor/.' })) }],
    },
  },
];
