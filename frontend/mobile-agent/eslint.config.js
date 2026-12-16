// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');
const reactHooks = require('eslint-plugin-react-hooks');
const globals = require('globals');

// SDK 58 (15 December 2026): eslint-config-expo 58 adds the React Compiler rules of react-hooks as errors. As in
// AVIAM Web, only the rules of hooks stay an error; the rest warn until each screen is reviewed on its own.
const existingReactBehaviorRules = Object.fromEntries(
  Object.keys(reactHooks.configs.recommended.rules).map(rule => [
    rule,
    rule === 'react-hooks/rules-of-hooks' ? 'error' : 'warn',
  ]),
);

module.exports = defineConfig([
  expoConfig,
  { rules: existingReactBehaviorRules },
  {
    // The Jest suites run in Node with Jest's globals.
    files: ['tests/**/*.js', '**/*.test.{js,ts,tsx}'],
    languageOptions: { globals: { ...globals.jest, ...globals.node } },
  },
  {
    ignores: ['dist/*'],
  },
]);
