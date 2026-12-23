/** For tests only: a real vault key, without the slow derivation from a password. */
import { createRecoveryKey, createVaultKey, type VaultKey } from '@vaultx/crypto';

export async function testVaultKey(): Promise<VaultKey> {
  const { wrappingKey } = await createRecoveryKey();
  const id = { userId: crypto.randomUUID(), vaultId: crypto.randomUUID(), keyVersion: 1 };
  return (await createVaultKey(wrappingKey, id)).vaultKey;
}
