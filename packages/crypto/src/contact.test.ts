import { AEAD_AES_256_GCM, CipherSuite, KDF_HKDF_SHA512, KEM_DHKEM_X25519_HKDF_SHA256 } from 'hpke';
import { describe, expect, it } from 'vitest';
import rfc from '../test-vectors/hpke-rfc9180.json' with { type: 'json' };
import vectors from '../test-vectors/vaultx-v1.json' with { type: 'json' };
import {
  CONTACT_ENVELOPE_BYTES,
  contactFingerprint,
  createContactKeys,
  openAsContact,
  ownContactFingerprint,
  wrapForContact,
} from './contact.js';
import {
  createVaultKey,
  decryptRecord,
  encryptRecord,
  splitSecret,
  type VaultKeyId,
} from './keys.js';
import { expectCode, fromHex, OTHER, RECORD, toHex, USER, VAULT } from './testing.js';

const random = (length: number) => crypto.getRandomValues(new Uint8Array(length));
async function person(userId: string, vaultId: string) {
  const id: VaultKeyId = { userId, vaultId, keyVersion: 1 };
  const { wrappingKey } = await splitSecret(random(32), 'password');
  return { id, wrappingKey, ...(await createVaultKey(wrappingKey, id)) };
}
const CONTACT = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

it('the library passes the official vectors of RFC 9180', async () => {
  const suite = new CipherSuite(KEM_DHKEM_X25519_HKDF_SHA256, KDF_HKDF_SHA512, AEAD_AES_256_GCM);
  const privateKey = await suite.DeserializePrivateKey(fromHex(rfc.skRm));
  const context = await suite.SetupRecipient(privateKey, fromHex(rfc.enc), {
    info: fromHex(rfc.info),
  });
  for (const { aad, ct, pt } of rfc.encryptions) {
    expect(toHex(await context.Open(fromHex(ct), fromHex(aad)))).toBe(pt);
  }
});

describe('emergency contact', () => {
  async function setup() {
    const owner = await person(USER, VAULT);
    const contact = await person(CONTACT, OTHER);
    const keys = await createContactKeys(contact.vaultKey, CONTACT);
    const own = { vaultKey: contact.vaultKey, userId: CONTACT, ...keys };
    const wrapped = await wrapForContact(
      owner.wrappingKey,
      owner.id,
      owner.wrappedVaultKey,
      keys.publicKey,
    );
    return { owner, contact, own, wrapped };
  }

  it('shows a code only for a public key that belongs to the own private key', async () => {
    const { own, contact } = await setup();
    const code = await ownContactFingerprint(own, own.publicKey);
    expect(code).toBe(await contactFingerprint(CONTACT, own.publicKey));
    // A server that shows both people the same false key.
    const other = await createContactKeys(contact.vaultKey, CONTACT);
    await expectCode(ownContactFingerprint(own, other.publicKey), 'decryption-failed');
    await expectCode(ownContactFingerprint(own, new Uint8Array(32)), 'decryption-failed');
    await expectCode(
      ownContactFingerprint({ ...own, userId: USER }, own.publicKey),
      'decryption-failed',
    );
  });

  it('opens the vault of the owner, with a key that cannot be exported', async () => {
    const { owner, own, wrapped } = await setup();
    expect(wrapped.length).toBe(CONTACT_ENVELOPE_BYTES);
    const record = { purpose: 'vault-item', recordId: RECORD } as const;
    const item = await encryptRecord(owner.vaultKey, record, Uint8Array.of(1, 2, 3));
    const key = await openAsContact(own, owner.id, wrapped);
    expect(await decryptRecord(key, record, item)).toEqual(Uint8Array.of(1, 2, 3));
    expect(key.key.extractable).toBe(false);
  });

  it('is of no use to anybody else, or for another vault', async () => {
    const { owner, contact, own, wrapped } = await setup();
    const strangerKeys = await createContactKeys(contact.vaultKey, CONTACT);
    await expectCode(
      openAsContact({ ...own, ...strangerKeys }, owner.id, wrapped),
      'decryption-failed',
    );
    for (const change of [{ userId: OTHER }, { vaultId: OTHER }, { keyVersion: 2 }]) {
      await expectCode(
        openAsContact(own, { ...owner.id, ...change }, wrapped),
        'decryption-failed',
      );
    }
    // The private key is tied to its owner and opens only with that person's vault.
    await expectCode(
      openAsContact({ ...own, userId: USER }, owner.id, wrapped),
      'decryption-failed',
    );
    const otherVault = { ...own, vaultKey: owner.vaultKey };
    await expectCode(openAsContact(otherVault, owner.id, wrapped), 'decryption-failed');
  });

  it('refuses every changed byte and length', async () => {
    const { owner, own, wrapped } = await setup();
    for (let index = 0; index < wrapped.length; index += 1) {
      const changed = wrapped.slice();
      changed[index] = (changed[index] as number) ^ 1;
      const code = index === 0 ? 'unsupported-envelope' : 'decryption-failed';
      await expectCode(openAsContact(own, owner.id, changed), code);
    }
    await expectCode(openAsContact(own, owner.id, wrapped.slice(1)), 'unsupported-envelope');
  });

  it('refuses public keys that would give everybody the same secret', async () => {
    const owner = await person(USER, VAULT);
    const wrap = (key: Uint8Array) =>
      wrapForContact(owner.wrappingKey, owner.id, owner.wrappedVaultKey, key);
    const one = new Uint8Array(32);
    one[0] = 1;
    const order8 = fromHex('e0eb7a7c3b41b8ae1656e3faf19fc46ada098deb9c32b1fd866205165f49b800');
    for (const key of [new Uint8Array(32), one, order8, new Uint8Array(31)]) {
      await expectCode(wrap(key), 'invalid-input');
    }
  });
});

describe('fingerprint', () => {
  it.each(vectors.fingerprints)('matches the second implementation', async (vector) => {
    const text = await contactFingerprint(vector.userId, fromHex(vector.publicKey));
    expect(text).toBe(vector.text);
    expect(text).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){5}[0-9A-HJKMNP-TV-Z]{4}$/);
  });

  it('changes with the key and with the account', async () => {
    const key = random(32);
    const other = key.slice();
    other[31] = (other[31] as number) ^ 1;
    const texts = await Promise.all([
      contactFingerprint(USER, key),
      contactFingerprint(USER, other),
      contactFingerprint(CONTACT, key),
    ]);
    expect(new Set(texts).size).toBe(3);
  });
});
