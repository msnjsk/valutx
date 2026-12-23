import { describe, expect, it } from 'vitest';
import * as api from './index.js';
import { splitSecret, type RecordPurpose, type WrappingKey } from './keys.js';
import { expectCode, OTHER, RECORD, USER, VAULT } from './testing.js';

const {
  createNextVaultKey,
  createVaultKey,
  decryptRecord,
  encryptRecord,
  reencryptRecord,
  rewrapVaultKey,
  unwrapVaultKey,
} = api;

const id = { userId: USER, vaultId: VAULT, keyVersion: 1 };
const record = { purpose: 'vault-item', recordId: RECORD } as const;
const secret = new TextEncoder().encode('{"password":"hunter2"}');

async function wrapping(origin: WrappingKey['origin'] = 'password'): Promise<WrappingKey> {
  const random = crypto.getRandomValues(new Uint8Array(32));
  return (await splitSecret(random, origin)).wrappingKey;
}

describe('vault key', () => {
  it('is created, wrapped and opened again', async () => {
    const key = await wrapping();
    const { vaultKey, wrappedVaultKey } = await createVaultKey(key, id);
    const envelope = await encryptRecord(vaultKey, record, secret);
    const unlocked = await unwrapVaultKey(key, id, wrappedVaultKey);
    expect(await decryptRecord(unlocked, record, envelope)).toEqual(secret);
  });

  it('is different for each vault', async () => {
    const key = await wrapping();
    const [a, b] = await Promise.all([createVaultKey(key, id), createVaultKey(key, id)]);
    const envelope = await encryptRecord(a.vaultKey, record, secret);
    await expectCode(decryptRecord(b.vaultKey, record, envelope), 'decryption-failed');
  });

  it('cannot be exported', async () => {
    const key = await wrapping();
    const { vaultKey } = await createVaultKey(key, id);
    expect(vaultKey.key.extractable).toBe(false);
    expect(key.key.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('raw', vaultKey.key)).rejects.toThrow();
  });

  it.each([{ userId: OTHER }, { vaultId: OTHER }, { keyVersion: 2 }])(
    'does not open as %j',
    async (change) => {
      const key = await wrapping();
      const { wrappedVaultKey } = await createVaultKey(key, id);
      await expectCode(
        unwrapVaultKey(key, { ...id, ...change }, wrappedVaultKey),
        'decryption-failed',
      );
    },
  );
});

describe('password change and recovery', () => {
  it('keeps the vault key and locks out the old password', async () => {
    const [oldKey, newKey] = [await wrapping(), await wrapping()];
    const { vaultKey, wrappedVaultKey } = await createVaultKey(oldKey, id);
    const envelope = await encryptRecord(vaultKey, record, secret);
    const rewrapped = await rewrapVaultKey(oldKey, newKey, id, wrappedVaultKey);

    await expectCode(unwrapVaultKey(oldKey, id, rewrapped), 'decryption-failed');
    const unlocked = await unwrapVaultKey(newKey, id, rewrapped);
    expect(await decryptRecord(unlocked, record, envelope)).toEqual(secret);
  });

  it('refuses a wrong current password', async () => {
    const { wrappedVaultKey } = await createVaultKey(await wrapping(), id);
    const attempt = rewrapVaultKey(await wrapping(), await wrapping(), id, wrappedVaultKey);
    await expectCode(attempt, 'decryption-failed');
  });

  it('sets a new password with the recovery key', async () => {
    const password = await wrapping();
    const { text, wrappingKey: recovery } = await api.createRecoveryKey();
    const { vaultKey, wrappedVaultKey } = await createVaultKey(password, id);
    const envelope = await encryptRecord(vaultKey, record, secret);
    const forRecovery = await rewrapVaultKey(password, recovery, id, wrappedVaultKey);

    const typed = await api.readRecoveryKey(text);
    const newPassword = await wrapping();
    const rewrapped = await rewrapVaultKey(typed.wrappingKey, newPassword, id, forRecovery);
    const unlocked = await unwrapVaultKey(newPassword, id, rewrapped);
    expect(await decryptRecord(unlocked, record, envelope)).toEqual(secret);
  });

  it('keeps password and recovery envelopes apart, even with equal key bytes', async () => {
    const random = crypto.getRandomValues(new Uint8Array(32));
    const { wrappingKey } = await splitSecret(random, 'password');
    const { wrappedVaultKey } = await createVaultKey(wrappingKey, id);
    const relabelled: WrappingKey = { ...wrappingKey, origin: 'recovery' };
    await expectCode(unwrapVaultKey(relabelled, id, wrappedVaultKey), 'decryption-failed');
  });
});

describe('rotation', () => {
  it('moves records to the next key; the old key does not open them', async () => {
    const key = await wrapping();
    const { vaultKey: first } = await createVaultKey(key, id);
    const old = await encryptRecord(first, record, secret);
    const { vaultKey: second, wrappedVaultKey } = await createNextVaultKey(first, key, USER);
    const moved = await reencryptRecord(first, second, record, old);

    expect(second.keyVersion).toBe(2);
    expect(await decryptRecord(second, record, moved)).toEqual(secret);
    await expectCode(decryptRecord(first, record, moved), 'decryption-failed');
    await expectCode(decryptRecord(second, record, old), 'decryption-failed');
    // A server cannot pass the new key off as version 1.
    await expectCode(unwrapVaultKey(key, id, wrappedVaultKey), 'decryption-failed');
  });

  it('refuses to move a record into another vault', async () => {
    const key = await wrapping();
    const { vaultKey } = await createVaultKey(key, id);
    const { vaultKey: other } = await createVaultKey(key, { ...id, vaultId: OTHER });
    const envelope = await encryptRecord(vaultKey, record, secret);
    await expectCode(reencryptRecord(vaultKey, other, record, envelope), 'invalid-input');
  });
});

describe('records', () => {
  it.each(['vault-key', 'recovery-vault-key', 'backup'])(
    'cannot be encrypted with the purpose %s',
    async (name) => {
      const { vaultKey } = await createVaultKey(await wrapping(), id);
      const purpose = name as RecordPurpose;
      const attempt = encryptRecord(vaultKey, { ...record, purpose }, new Uint8Array(32));
      await expectCode(attempt, 'invalid-input');
    },
  );
});

describe('public interface', () => {
  it('offers nothing that takes a random source or returns raw vault keys', () => {
    expect(Object.keys(api).sort()).toMatchInlineSnapshot(`
      [
        "CONTACT_ENVELOPE_BYTES",
        "CRYPTO_PROTOCOL_STATUS",
        "CryptoError",
        "ENVELOPE_OVERHEAD",
        "KDF_PROFILES",
        "KDF_SALT_BYTES",
        "MAX_PADDED_PLAINTEXT",
        "SEGMENT_BYTES",
        "breachFingerprint",
        "contactFingerprint",
        "createAttachmentKey",
        "createBackupFileKey",
        "createContactKeys",
        "createKdfSalt",
        "createNextVaultKey",
        "createRecoveryKey",
        "createShareLink",
        "createVaultKey",
        "currentTotpCode",
        "decryptFile",
        "decryptRecord",
        "decryptShare",
        "encryptFile",
        "encryptRecord",
        "encryptShare",
        "isWeakerProfile",
        "kdfProfileOf",
        "openAsContact",
        "openAttachmentKey",
        "openBackupFileKey",
        "ownContactFingerprint",
        "readRecoveryKey",
        "readShareLink",
        "readTotpKey",
        "reencryptRecord",
        "rewrapVaultKey",
        "sealedFileSize",
        "shareKeys",
        "unwrapVaultKey",
        "wrapForContact",
      ]
    `);
    expect(api.createRecoveryKey.length).toBe(0);
  });
});
