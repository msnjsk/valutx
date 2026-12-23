/** Sharing by link. docs/security/SHARING_FILES_BACKUP.md, section 1. */
import { envelopes, type EnvelopeContext } from './envelope.js';
import { CryptoError } from './errors.js';
import {
  concat,
  hkdf,
  importHkdfKey,
  KEY_BYTES,
  systemRandomBytes,
  utf8,
  wipe,
  type Bytes,
  type RandomBytes,
} from './primitives.js';

/** What the link holds after `#`. `text` must never be sent, logged or stored. */
export interface ShareLink {
  readonly text: string;
  /** For the server, which stores only its hash. Opens nothing. */
  readonly accessToken: Bytes;
  readonly linkKey: Bytes;
}
export interface ShareKey {
  readonly use: 'share';
  readonly key: CryptoKey;
}

const NO_SALT = new Uint8Array(0);
const derive = async (secret: Bytes, label: string) =>
  hkdf(await importHkdfKey(secret), NO_SALT, utf8(`vaultx/v1/share/${label}`));

async function linkFrom(secret: Bytes): Promise<ShareLink> {
  const text = btoa(String.fromCharCode(...secret))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
  return {
    text,
    accessToken: await derive(secret, 'access'),
    linkKey: await derive(secret, 'wrap'),
  };
}

/** Inside the package only: tests pass their own random source. */
export async function createLink(randomBytes: RandomBytes = systemRandomBytes): Promise<ShareLink> {
  const secret = randomBytes(KEY_BYTES);
  try {
    return await linkFrom(secret);
  } finally {
    wipe(secret);
  }
}

export async function readShareLink(text: string): Promise<ShareLink> {
  // 43 characters are 258 bits. The last two must be zero, so that there is one text for each secret.
  if (!/^[\w-]{42}[AEIMQUYcgkosw048]$/.test(text)) throw new CryptoError('invalid-input');
  const secret = Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) =>
    c.charCodeAt(0),
  );
  try {
    return await linkFrom(secret);
  } finally {
    wipe(secret);
  }
}

/**
 * `passwordKey` comes from `deriveSharePassword`. Both results need the link and the password. So the
 * server, which does not know the link, cannot test guesses with what it stores.
 */
export async function shareKeys(
  link: ShareLink,
  passwordKey: Bytes | undefined,
): Promise<{ shareKey: ShareKey; passwordAuthenticationKey: Bytes | undefined }> {
  if (!passwordKey) {
    const key = await importHkdfKey(link.linkKey);
    return { shareKey: { use: 'share', key }, passwordAuthenticationKey: undefined };
  }
  if (passwordKey.length !== KEY_BYTES) throw new CryptoError('invalid-input');
  const both = concat(link.linkKey, passwordKey);
  const combined = await derive(both, 'combined');
  try {
    return {
      shareKey: { use: 'share', key: await importHkdfKey(combined) },
      passwordAuthenticationKey: await derive(both, 'password-auth'),
    };
  } finally {
    wipe(both, combined);
  }
}

const shareContext = (shareId: string): EnvelopeContext => ({
  purpose: 'share-payload',
  scopeId: shareId,
  recordId: shareId,
  keyVersion: 1,
});

export const encryptShare = (
  shareKey: ShareKey,
  shareId: string,
  plaintext: Uint8Array,
): Promise<Bytes> => envelopes.seal(shareKey.key, shareContext(shareId), plaintext);

export const decryptShare = (
  shareKey: ShareKey,
  shareId: string,
  envelope: Uint8Array,
): Promise<Bytes> => envelopes.open(shareKey.key, shareContext(shareId), envelope);
