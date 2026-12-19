// 40 §17.1 aşama 2: modül sınırları (dependency-cruiser ayrıca), dangerouslySetInnerHTML yasağı,
// no-floating-promises. Tip bilgisiyle çalışır.
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/.next/**',
      'apps/admin/out/**',
      '**/node_modules/**',
      'packages/contract/src/generated/**',
      '**/*.cjs',
      '**/next-env.d.ts',
      'tools/api-docs/public/**',
      '**/.venv/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      globals: { ...globals.node },
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': [
        'error',
        {
          allowForKnownSafeCalls: [
            { from: 'package', package: 'node:test', name: ['test', 'it', 'describe', 'suite'] },
          ],
        },
      ],
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      'no-restricted-syntax': [
        'error',
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: 'WEB-01: kullanıcı ya da AI metni düz metin olarak render edilir.',
        },
        {
          selector: "CallExpression[callee.name='eval']",
          message: 'eval yasak.',
        },
      ],
    },
  },
  {
    files: ['**/*.mjs', '**/*.js'],
    ...tseslint.configs.disableTypeChecked,
  },
  {
    // Panel (apps/admin): tarayıcıda çalışır.
    files: ['apps/admin/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    // NestJS DI, sınıf düzeyinde dekoratör meta verisiyle çalışır; tip içe aktarımı yerine değer gerekir.
    files: ['apps/api/src/**/*.ts'],
    rules: { '@typescript-eslint/consistent-type-imports': 'off' },
  },
);
