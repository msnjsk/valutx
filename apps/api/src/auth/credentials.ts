import { BadRequestException } from '@nestjs/common';
import { kdfProfileOf } from '@vaultx/crypto';
import { createVerifier } from '@vaultx/crypto/server';
import type { Credentials } from '@vaultx/validation';
import { fromBase64Url } from '../common/zod.js';

/** The columns of UserCredential that follow from the master password. */
export async function credentialColumns({ kdf, kdfSalt, authenticationKey }: Credentials) {
  try {
    kdfProfileOf(kdf);
  } catch {
    throw new BadRequestException();
  }
  return {
    authVerifier: await createVerifier(fromBase64Url(authenticationKey)),
    kdfSalt: fromBase64Url(kdfSalt),
    kdfAlgorithm: kdf.algorithm,
    kdfMemoryKiB: kdf.memoryKiB,
    kdfIterations: kdf.iterations,
    kdfParallelism: kdf.parallelism,
  };
}

export const isUniqueViolation = (error: unknown) =>
  (error as { code?: unknown } | null)?.code === 'P2002';
