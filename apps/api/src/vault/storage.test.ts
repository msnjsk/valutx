import { expect, it } from 'vitest';
import { vaultStorage } from './storage.js';

it('stores nothing in production before the encryption is reviewed', () => {
  // The first line fails when the review is recorded. Update Gate C in the same commit.
  expect(vaultStorage({ NODE_ENV: 'production' })).toBe('closed');
  expect(vaultStorage({ NODE_ENV: 'development' })).toBe('test');
  expect(vaultStorage({ NODE_ENV: 'production' }, 'v1-reviewed')).toBe('open');
});
