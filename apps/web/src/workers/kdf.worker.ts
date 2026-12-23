/**
 * The only place that loads @vaultx/crypto/password. Used for one derivation and then ended, so the
 * memory that held the password is released. ENCRYPTION_ARCHITECTURE.md, section 7.
 */
import { CryptoError, type WrappingKey } from '@vaultx/crypto';
import type { Argon2idParams, CryptoErrorCode } from '@vaultx/crypto';
import { deriveKeysFromPassword } from '@vaultx/crypto/password';

export interface KdfRequest {
  password: string;
  salt: Uint8Array;
  params: Argon2idParams;
}
export type KdfReply =
  | { ok: true; authenticationKey: Uint8Array<ArrayBuffer>; wrappingKey: WrappingKey }
  | { ok: false; code: CryptoErrorCode };

self.addEventListener('message', (event: MessageEvent<KdfRequest>) => {
  const { password, salt, params } = event.data;
  deriveKeysFromPassword(password, salt, params)
    .then((keys): KdfReply => ({ ok: true, ...keys }))
    .catch((error: unknown): KdfReply => ({
      ok: false,
      code: error instanceof CryptoError ? error.code : 'unavailable',
    }))
    .then((reply) => self.postMessage(reply));
});
