/**
 * Emergency contacts: the vault key encrypted for another person with HPKE (RFC 9180), base mode,
 * DHKEM(X25519, HKDF-SHA-256), HKDF-SHA-512, AES-256-GCM.
 * docs/security/SHARING_FILES_BACKUP.md, section 4.
 */
import { AEAD_AES_256_GCM, CipherSuite, KDF_HKDF_SHA512, KEM_DHKEM_X25519_HKDF_SHA256 } from 'hpke';
import { encodeContext, envelopes, type EnvelopeContext } from './envelope.js';
import { CryptoError } from './errors.js';
import { wrappingContext, type VaultKey, type VaultKeyId, type WrappingKey } from './keys.js';
import {
  concat,
  importHkdfKey,
  KEY_BYTES,
  subtle,
  systemRandomBytes,
  TAG_BYTES,
  utf8,
  wipe,
  type Bytes,
} from './primitives.js';

const suite = () => {
  subtle();
  return new CipherSuite(KEM_DHKEM_X25519_HKDF_SHA256, KDF_HKDF_SHA512, AEAD_AES_256_GCM);
};
/** First byte of the result. Another suite gets another number. */
const FORMAT = 1;
const PUBLIC_KEY_BYTES = 32;
export const CONTACT_ENVELOPE_BYTES = 1 + PUBLIC_KEY_BYTES + KEY_BYTES + TAG_BYTES;
/** Crockford Base32: no I, L, O or U. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Of the person who is somebody's contact. The private key lies under that person's vault key. */
export interface ContactKeys {
  publicKey: Bytes;
  sealedPrivateKey: Bytes;
}
const privateKeyContext = (vaultKey: VaultKey, userId: string): EnvelopeContext => ({
  purpose: 'private-key',
  scopeId: vaultKey.vaultId,
  recordId: userId,
  keyVersion: vaultKey.keyVersion,
});

export async function createContactKeys(vaultKey: VaultKey, userId: string): Promise<ContactKeys> {
  const hpke = suite();
  const pair = await hpke.GenerateKeyPair(true).catch(() => {
    // Browsers from before X25519.
    throw new CryptoError('unavailable');
  });
  const raw = new Uint8Array(await hpke.SerializePrivateKey(pair.privateKey));
  try {
    return {
      publicKey: new Uint8Array(await hpke.SerializePublicKey(pair.publicKey)),
      sealedPrivateKey: await envelopes.seal(
        vaultKey.key,
        privateKeyContext(vaultKey, userId),
        raw,
      ),
    };
  } finally {
    wipe(raw);
  }
}

/**
 * What two people compare: 120 bits as six groups of four characters. It covers the user id as well,
 * so that a server cannot show a real key under another account.
 */
export async function contactFingerprint(userId: string, publicKey: Uint8Array): Promise<string> {
  if (publicKey.length !== PUBLIC_KEY_BYTES) throw new CryptoError('invalid-input');
  const label = utf8(`vaultx/v1/contact-fingerprint\0${userId.toLowerCase()}\0`);
  const hash = new Uint8Array(await subtle().digest('SHA-256', concat(label, publicKey)));
  const bits = Array.from(hash.slice(0, 15), (byte) => byte.toString(2).padStart(8, '0')).join('');
  const text = (bits.match(/.{5}/g) ?? []).map((five) => ALPHABET.charAt(parseInt(five, 2)));
  return (text.join('').match(/.{4}/g) ?? []).join('-');
}

/**
 * The code that the contact reads out. The public key comes from the server, so it is first shown to
 * belong to the own private key: something encrypted for it must open. Otherwise a server could show
 * both people the same false key, and their codes would agree.
 */
export async function ownContactFingerprint(
  own: { vaultKey: VaultKey; userId: string; sealedPrivateKey: Uint8Array },
  publicKey: Uint8Array,
): Promise<string> {
  const context = privateKeyContext(own.vaultKey, own.userId);
  const secret = await envelopes.open(own.vaultKey.key, context, own.sealedPrivateKey);
  const probe = systemRandomBytes(KEY_BYTES);
  try {
    const hpke = suite();
    const info = utf8('vaultx/v1/contact-key-check');
    const recipient = await hpke.DeserializePublicKey(new Uint8Array(publicKey));
    const { encapsulatedSecret, ciphertext } = await hpke.Seal(recipient, probe, { info });
    const privateKey = await hpke.DeserializePrivateKey(secret);
    const opened = await hpke.Open(privateKey, encapsulatedSecret, ciphertext, { info });
    if (toHex(new Uint8Array(opened)) !== toHex(probe)) throw new Error('Not the same');
  } catch {
    throw new CryptoError('decryption-failed');
  } finally {
    wipe(secret, probe);
  }
  return contactFingerprint(own.userId, publicKey);
}
const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

const contactInfo = (id: VaultKeyId) =>
  encodeContext({
    purpose: 'emergency-vault-key',
    scopeId: id.userId,
    recordId: id.vaultId,
    keyVersion: id.keyVersion,
  });

/** Only for a public key whose fingerprint the user has compared outside VaultX (T9). */
export async function wrapForContact(
  from: WrappingKey,
  id: VaultKeyId,
  wrappedVaultKey: Uint8Array,
  publicKey: Uint8Array,
): Promise<Bytes> {
  if (publicKey.length !== PUBLIC_KEY_BYTES) throw new CryptoError('invalid-input');
  const raw = await envelopes.open(from.key, wrappingContext(from, id), wrappedVaultKey);
  try {
    const hpke = suite();
    const recipient = await hpke.DeserializePublicKey(new Uint8Array(publicKey));
    const sealed = await hpke.Seal(recipient, raw, { info: contactInfo(id) });
    return concat(Uint8Array.of(FORMAT), sealed.encapsulatedSecret, sealed.ciphertext);
  } catch {
    throw new CryptoError('invalid-input');
  } finally {
    wipe(raw);
  }
}

/**
 * The key of another person's vault, for reading it. Anybody could have made this envelope, so
 * nothing may be encrypted with the result.
 */
export async function openAsContact(
  own: { vaultKey: VaultKey; userId: string; sealedPrivateKey: Uint8Array },
  id: VaultKeyId,
  envelope: Uint8Array,
): Promise<VaultKey> {
  if (envelope.length !== CONTACT_ENVELOPE_BYTES || envelope[0] !== FORMAT) {
    throw new CryptoError('unsupported-envelope');
  }
  const context = privateKeyContext(own.vaultKey, own.userId);
  const secret = await envelopes.open(own.vaultKey.key, context, own.sealedPrivateKey);
  let raw: Bytes | undefined;
  try {
    const hpke = suite();
    const privateKey = await hpke.DeserializePrivateKey(secret);
    const bytes = new Uint8Array(envelope);
    const enc = bytes.slice(1, 1 + PUBLIC_KEY_BYTES);
    const ciphertext = bytes.slice(1 + PUBLIC_KEY_BYTES);
    raw = new Uint8Array(await hpke.Open(privateKey, enc, ciphertext, { info: contactInfo(id) }));
    return { vaultId: id.vaultId, keyVersion: id.keyVersion, key: await importHkdfKey(raw) };
  } catch {
    throw new CryptoError('decryption-failed');
  } finally {
    wipe(secret);
    if (raw) wipe(raw);
  }
}
