import { CryptoError } from './errors.js';
import { systemRandomBytes, type Bytes } from './primitives.js';

/** Argon2id cost parameters as stored next to the account. */
export interface Argon2idParams {
  algorithm: 'argon2id';
  memoryKiB: number;
  iterations: number;
  parallelism: number;
}

/** Ordered from weakest to strongest. The client accepts nothing else, in either direction. */
export const KDF_PROFILES = {
  standard: { algorithm: 'argon2id', memoryKiB: 65_536, iterations: 3, parallelism: 1 },
  strong: { algorithm: 'argon2id', memoryKiB: 131_072, iterations: 3, parallelism: 1 },
} as const satisfies Record<string, Argon2idParams>;
export type KdfProfile = keyof typeof KDF_PROFILES;

export const KDF_SALT_BYTES = 16;

/** Parameters come from the server and are not trusted. Throws unless they match a profile. */
export function kdfProfileOf(params: Argon2idParams): KdfProfile {
  for (const name of Object.keys(KDF_PROFILES) as KdfProfile[]) {
    const profile = KDF_PROFILES[name];
    if (
      params.algorithm === profile.algorithm &&
      params.memoryKiB === profile.memoryKiB &&
      params.iterations === profile.iterations &&
      params.parallelism === profile.parallelism
    ) {
      return name;
    }
  }
  throw new CryptoError('unsupported-kdf');
}

/** True if the server now offers less than this device has seen for the account. Warn the user. */
export function isWeakerProfile(offered: KdfProfile, known: KdfProfile): boolean {
  return KDF_PROFILES[offered].memoryKiB < KDF_PROFILES[known].memoryKiB;
}

export function createKdfSalt(): Bytes {
  return systemRandomBytes(KDF_SALT_BYTES);
}
