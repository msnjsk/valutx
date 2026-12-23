import next from '@next/eslint-plugin-next';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

const noInsecureRandom = {
  object: 'Math',
  property: 'random',
  message: 'Math.random() is not a CSPRNG. Use crypto.getRandomValues().',
};

const cryptoMessage =
  'Cryptography belongs in packages/crypto only. See docs/security/ENCRYPTION_ARCHITECTURE.md.';
const cryptoLibraries = [
  'libsodium*',
  'hash-wasm',
  'argon2*',
  '@noble/*',
  'crypto-js',
  'hpke',
  'openpgp',
  'tweetnacl*',
  'node-forge',
];

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/.next/**',
      '**/node_modules/**',
      '**/next-env.d.ts',
      'apps/api/src/generated/**',
      'apps/web/public/*.js',
      'apps/browser-extension/public/*.js',
    ],
  },
  ...tseslint.configs.strict,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-definitions': 'off',
      // Nest modules are classes that carry only a decorator.
      '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }],
      'no-restricted-properties': [
        'error',
        noInsecureRandom,
        { property: 'subtle', message: cryptoMessage },
      ],
      'no-restricted-imports': [
        'error',
        { patterns: [{ group: cryptoLibraries, message: cryptoMessage }] },
      ],
      'no-console': 'error',
      'no-eval': 'error',
    },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}', 'apps/browser-extension/**/*.tsx', 'packages/ui/**/*.tsx'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
      'no-restricted-syntax': [
        'error',
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: 'Injecting raw HTML is an XSS risk in a password manager.',
        },
      ],
    },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    plugins: { '@next/next': next },
    settings: { next: { rootDir: 'apps/web' } },
    rules: { ...next.configs.recommended.rules, ...next.configs['core-web-vitals'].rules },
  },
  {
    files: ['packages/crypto/**/*.{ts,mjs}'],
    rules: {
      'no-restricted-properties': ['error', noInsecureRandom],
      'no-restricted-imports': 'off',
    },
  },
  {
    // Everything but server.ts also runs in browsers.
    files: ['packages/crypto/src/**/*.ts'],
    ignores: ['**/*.test.ts', '**/testing.ts', 'packages/crypto/src/server.ts'],
    rules: { 'no-restricted-imports': ['error', { patterns: ['node:*'] }] },
  },
  {
    // In the apps, Node's own cryptography is as much out of place as a library.
    files: ['apps/*/src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'node:crypto',
              allowImportNames: ['randomUUID'],
              message: cryptoMessage,
            },
          ],
          patterns: [{ group: cryptoLibraries, message: cryptoMessage }],
        },
      ],
    },
  },
  {
    files: [
      'apps/web/**/*.{ts,tsx}',
      'apps/browser-extension/src/**/*.{ts,tsx}',
      'packages/vault-client/src/**/*.ts',
    ],
    ignores: [
      'apps/web/src/workers/**',
      'packages/vault-client/src/kdf-worker.ts',
      '**/*.test.{ts,tsx}',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: cryptoLibraries, message: cryptoMessage },
            { group: ['node:crypto', '@vaultx/crypto/server'], message: cryptoMessage },
            {
              group: ['@vaultx/crypto/password'],
              message: 'Loads WebAssembly, which only the key derivation worker may do.',
            },
          ],
        },
      ],
    },
  },
  { files: ['scripts/**/*.mjs'], rules: { 'no-console': 'off' } },
);
