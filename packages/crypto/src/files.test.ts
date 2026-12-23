import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import tink from '../test-vectors/tink-streaming.json' with { type: 'json' };
import vectors from '../test-vectors/vaultx-v1.json' with { type: 'json' };
import {
  createAttachmentKey,
  createBackupFileKey,
  decryptFile,
  encryptFile,
  openAttachmentKey,
  openBackupFileKey,
  sealedFileSize,
  SEGMENT_BYTES,
  type FileKey,
} from './files.js';
import { deriveBackupKey } from './password.js';
import { KDF_PROFILES } from './kdf-profiles.js';
import type { VaultKey } from './keys.js';
import { hkdf, importHkdfKey, type Bytes } from './primitives.js';
import { expectCode, fixedRandom, fromHex, OTHER, RECORD, toHex, VAULT } from './testing.js';

const random = (length: number) => crypto.getRandomValues(new Uint8Array(length));
const vaultKeyOf = async (vaultId = VAULT, keyVersion = 1): Promise<VaultKey> => ({
  vaultId,
  keyVersion,
  key: await importHkdfKey(random(32)),
});
const reader = (bytes: Uint8Array) => (start: number, end: number) =>
  Promise.resolve(bytes.slice(start, end));
/** The same content as in the Go program. */
const pattern = (size: number) =>
  Uint8Array.from({ length: size }, (_, i) => (i * 31 + Math.floor(i / 251)) & 255);
async function collect(parts: AsyncIterable<Bytes>): Promise<Buffer> {
  const all: Bytes[] = [];
  for await (const part of parts) all.push(part);
  return Buffer.concat(all);
}
const seal = (key: FileKey, plain: Uint8Array) =>
  collect(encryptFile(key, plain.length, reader(plain)));
const open = (key: FileKey, sealed: Uint8Array) =>
  collect(decryptFile(key, sealed.length, reader(sealed)));

describe("output of Google's Tink", () => {
  it.each(tink.files)('$Name', async (vector) => {
    const context = fromHex(vector.Context);
    const key: FileKey = { key: await importHkdfKey(fromHex(vector.Key)), context };
    const own = await createAttachmentKey(await vaultKeyOf(), RECORD);
    expect(toHex(own.fileKey.context)).toBe(vector.Context);

    const header = fromHex(vector.Header);
    const values = fixedRandom(header.slice(1, 33), header.slice(33));
    const plain = pattern(vector.Size);
    const sealed = await collect(encryptFile(key, plain.length, reader(plain), values));
    expect(sealed.length).toBe(vector.SealedSize);
    expect(sealedFileSize(plain.length)).toBe(vector.SealedSize);
    expect(createHash('sha512').update(sealed).digest('hex')).toBe(vector.Sha512);
    expect(Buffer.compare(await open(key, sealed), plain)).toBe(0);
  });
});

describe('segments', () => {
  const size = 2 * SEGMENT_BYTES + 5000;
  const setup = async () => {
    const { fileKey } = await createAttachmentKey(await vaultKeyOf(), RECORD);
    return { fileKey, sealed: await seal(fileKey, pattern(size)) };
  };

  it('are noticed when cut off, exchanged, repeated or changed', async () => {
    const { fileKey, sealed } = await setup();
    const [a, b, c] = [0, 1, 2].map((i) =>
      sealed.subarray(i * SEGMENT_BYTES, (i + 1) * SEGMENT_BYTES),
    ) as [Buffer, Buffer, Buffer];
    const wrong: Record<string, Uint8Array> = {
      'last one missing': Buffer.concat([a, b]),
      'two missing': a,
      'cut inside': sealed.subarray(0, sealed.length - 1),
      'only a header': sealed.subarray(0, 40),
      exchanged: Buffer.concat([b, a, c]),
      repeated: Buffer.concat([a, b, b, c]),
      'one byte more': Buffer.concat([sealed, Buffer.of(0)]),
    };
    for (const [name, bytes] of Object.entries(wrong)) {
      const code =
        name === 'only a header' || name === 'exchanged'
          ? 'unsupported-envelope'
          : 'decryption-failed';
      await expectCode(open(fileKey, bytes), code);
    }
    for (const at of [1, 33, 39, 40, SEGMENT_BYTES, sealed.length - 1]) {
      const changed = Uint8Array.from(sealed);
      changed[at] = (changed[at] as number) ^ 1;
      await expectCode(open(fileKey, changed), 'decryption-failed');
    }
  });

  it('refuses an empty last segment, also with the right key', async () => {
    const { fileKey } = await setup();
    const plain = pattern(SEGMENT_BYTES - 56);
    const sealed = await seal(fileKey, plain);
    await expectCode(open(fileKey, Buffer.concat([sealed, Buffer.alloc(16)])), 'decryption-failed');
  });

  it('refuses a source that gives less than promised', async () => {
    const { fileKey, sealed } = await setup();
    const short = () => Promise.resolve(new Uint8Array(3));
    await expectCode(collect(encryptFile(fileKey, 10, short)), 'invalid-input');
    await expectCode(collect(decryptFile(fileKey, sealed.length, short)), 'decryption-failed');
    for (const bad of [-1, 1.5, Number.NaN, 2 ** 41]) {
      await expectCode(collect(encryptFile(fileKey, bad, short)), 'invalid-input');
    }
  });

  it('never uses the same salt or nonce again', async () => {
    const { fileKey } = await setup();
    const headers = await Promise.all(
      Array.from({ length: 500 }, async () =>
        toHex((await seal(fileKey, random(3))).subarray(1, 40)),
      ),
    );
    expect(new Set(headers.map((text) => text.slice(0, 64))).size).toBe(500);
    expect(new Set(headers.map((text) => text.slice(64))).size).toBe(500);
  });
});

describe('file keys', () => {
  it('open one attachment of one vault', async () => {
    const vaultKey = await vaultKeyOf();
    const { fileKey, wrappedFileKey } = await createAttachmentKey(vaultKey, RECORD);
    const sealed = await seal(fileKey, pattern(100));
    const again = await openAttachmentKey(vaultKey, RECORD, wrappedFileKey);
    expect(Buffer.compare(await open(again, sealed), pattern(100))).toBe(0);
    expect(again.key.extractable).toBe(false);

    await expectCode(openAttachmentKey(vaultKey, OTHER, wrappedFileKey), 'decryption-failed');
    await expectCode(
      openAttachmentKey(await vaultKeyOf(), RECORD, wrappedFileKey),
      'decryption-failed',
    );
    // The same key bytes under another name do not open the content.
    const moved = {
      ...again,
      context: (await createAttachmentKey(vaultKey, OTHER)).fileKey.context,
    };
    await expectCode(open(moved, sealed), 'decryption-failed');
  });
});

describe('backups', () => {
  it.each(vectors.backups)('derive the key of the second implementation', async (vector) => {
    const salt = fromHex(vector.salt);
    const { key } = await deriveBackupKey(vector.password, salt, KDF_PROFILES.strong);
    const none = new Uint8Array(0);
    const expected = await hkdf(await importHkdfKey(fromHex(vector.key)), none, none);
    expect(await hkdf(key, none, none)).toEqual(expected);
  });

  it('open with their password only, and not as an attachment', async () => {
    const salt = random(16);
    const params = KDF_PROFILES.standard;
    const key = await deriveBackupKey('for the backup', salt, params);
    const { fileKey, wrappedFileKey } = await createBackupFileKey(key, RECORD);
    const sealed = await seal(fileKey, pattern(2000));
    const again = await openBackupFileKey(
      await deriveBackupKey('for the backup', salt, params),
      RECORD,
      wrappedFileKey,
    );
    expect(Buffer.compare(await open(again, sealed), pattern(2000))).toBe(0);
    const wrong = await deriveBackupKey('For the backup', salt, params);
    await expectCode(openBackupFileKey(wrong, RECORD, wrappedFileKey), 'decryption-failed');
    await expectCode(openBackupFileKey(key, OTHER, wrappedFileKey), 'decryption-failed');
    const { fileKey: attachment } = await createAttachmentKey(await vaultKeyOf(), RECORD);
    await expectCode(
      open({ ...fileKey, context: attachment.context }, sealed),
      'decryption-failed',
    );
  });
});
