/**
 * The only place that loads @vaultx/crypto/password. Used for one derivation and then ended, so the
 * memory that held the password is released. ENCRYPTION_ARCHITECTURE.md, section 7.
 */
import { type BackupKey, CryptoError, type WrappingKey } from '@vaultx/crypto';
import type { Argon2idParams, CryptoErrorCode } from '@vaultx/crypto';
import {
  deriveBackupKey,
  deriveKeysFromPassword,
  deriveSharePassword,
} from '@vaultx/crypto/password';

export interface KdfRequest {
  /** Each use has its own labels, so the same password never gives the same key twice. */
  use: 'master' | 'share' | 'backup';
  password: string;
  salt: Uint8Array;
  params: Argon2idParams;
}
export interface KdfResults {
  master: { authenticationKey: Uint8Array<ArrayBuffer>; wrappingKey: WrappingKey };
  share: Uint8Array<ArrayBuffer>;
  backup: BackupKey;
}
export type KdfReply<Use extends keyof KdfResults = keyof KdfResults> =
  { ok: true; result: KdfResults[Use] } | { ok: false; code: CryptoErrorCode };

const DERIVE = {
  master: deriveKeysFromPassword,
  share: deriveSharePassword,
  backup: deriveBackupKey,
};

self.addEventListener('message', (event: MessageEvent<KdfRequest>) => {
  const { use, password, salt, params } = event.data;
  DERIVE[use](password, salt, params)
    .then((result): KdfReply => ({ ok: true, result }))
    .catch((error: unknown): KdfReply => ({
      ok: false,
      code: error instanceof CryptoError ? error.code : 'unavailable',
    }))
    .then((reply) => self.postMessage(reply));
});
