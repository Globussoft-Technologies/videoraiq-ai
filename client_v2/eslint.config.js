export default [
  { ignores: ['dist/**', '.vite/**'] },
  {
    files: ['**/*.{js,jsx,mjs,cjs}'],
    languageOptions: {
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    linterOptions: {
      noInlineConfig: true,
    },
    // Keep parsing errors and drop diagnostics about inline lint directives.
    processor: {
      preprocess: (source) => [source],
      postprocess: ([messages]) => messages.filter((message) => message.fatal),
    },
  },
];
