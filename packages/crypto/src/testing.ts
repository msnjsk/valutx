/** Test helpers. Excluded from the build. */
import { expect } from 'vitest';
import { CryptoError, type CryptoErrorCode } from './errors.js';
import type { Bytes, RandomBytes } from './primitives.js';

export const USER = '6f1c1e0a-3b52-4c39-9d0e-5a7b8c9d0e1f';
export const VAULT = '0b8e4d7c-91a2-4f63-8c54-d3e2f1a0b9c8';
export const RECORD = 'c4a5b6d7-e8f9-4a0b-9c1d-2e3f4a5b6c7d';
export const OTHER = '11111111-2222-4333-8444-555555555555';

export const fromHex = (hex: string): Bytes => new Uint8Array(Buffer.from(hex, 'hex'));
export const toHex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

/** Hands out the given buffers in order, then fails. */
export function fixedRandom(...values: Bytes[]): RandomBytes {
  const queue = values.map((value) => value.slice());
  return (length) => {
    const next = queue.shift();
    if (next?.length !== length) throw new Error('unexpected request for random bytes');
    return next;
  };
}

export async function expectCode(promise: Promise<unknown>, code: CryptoErrorCode): Promise<void> {
  const error: unknown = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(CryptoError);
  expect((error as CryptoError).code).toBe(code);
  expect(error).not.toHaveProperty('cause');
}
