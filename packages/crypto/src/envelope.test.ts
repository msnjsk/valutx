import { describe, expect, it } from 'vitest';
import vectors from '../test-vectors/vaultx-v1.json' with { type: 'json' };
import {
  createEnvelopeCodec,
  encodeContext,
  ENVELOPE_OVERHEAD,
  envelopes,
  type EnvelopeContext,
  type EnvelopePurpose,
} from './envelope.js';
import { MAX_PADDED_PLAINTEXT, pad, paddedLength, unpad } from './padding.js';
import { aesGcm, concat, hkdf, importHkdfKey, utf8, type Bytes } from './primitives.js';
import { expectCode, fixedRandom, fromHex, OTHER, RECORD, toHex, VAULT } from './testing.js';

const newKey = () => importHkdfKey(crypto.getRandomValues(new Uint8Array(32)));
const context: EnvelopeContext = {
  purpose: 'vault-item',
  scopeId: VAULT,
  recordId: RECORD,
  keyVersion: 3,
};
const secret = new TextEncoder().encode('hunter2 – Käse 🔑');

describe('vectors from the second implementation', () => {
  it.each(vectors.envelopes)('$name', async (vector) => {
    const key = await importHkdfKey(fromHex(vector.inputKey));
    const vectorContext = {
      ...vector.context,
      purpose: vector.context.purpose as EnvelopePurpose,
    };
    const plaintext = fromHex(vector.plaintext);
    const random = fixedRandom(fromHex(vector.salt), fromHex(vector.nonce));

    expect(toHex(encodeContext(vectorContext))).toBe(vector.contextBytes);
    expect(toHex(await envelopes.seal(key, vectorContext, plaintext, random))).toBe(
      vector.envelope,
    );
    expect(await envelopes.open(key, vectorContext, fromHex(vector.envelope))).toEqual(plaintext);
  });
});

describe('round trip', () => {
  it.each([0, 1, 255, 256, 257, 4095, 4096, 4097, 8191, 8192, MAX_PADDED_PLAINTEXT])(
    'keeps %i bytes',
    async (length) => {
      const key = await newKey();
      const plaintext = new Uint8Array(length).fill(0x80);
      const envelope = await envelopes.seal(key, context, plaintext);
      expect(envelope.length).toBe(paddedLength(length) + ENVELOPE_OVERHEAD);
      expect(Buffer.compare(await envelopes.open(key, context, envelope), plaintext)).toBe(0);
    },
  );

  it('does not change the input and does not contain it', async () => {
    const copy = secret.slice();
    const envelope = await envelopes.seal(await newKey(), context, secret);
    expect(secret).toEqual(copy);
    expect(toHex(envelope)).not.toContain(toHex(secret.slice(0, 6)));
  });

  it('refuses content that is too large', async () => {
    const large = new Uint8Array(MAX_PADDED_PLAINTEXT + 1);
    await expectCode(envelopes.seal(await newKey(), context, large), 'invalid-input');
  });
});

describe('tampering', () => {
  async function sealedKey() {
    const key = await newKey();
    const keyContext: EnvelopeContext = { ...context, purpose: 'attachment-key' };
    const envelope = await envelopes.seal(key, keyContext, new Uint8Array(32).fill(7));
    return { key, keyContext, envelope };
  }

  it('rejects a change of every single bit', async () => {
    const { key, keyContext, envelope } = await sealedKey();
    expect(envelope.length).toBe(126);
    const attempts = Array.from({ length: envelope.length * 8 }, (_, bit) => {
      const changed = envelope.slice();
      const index = bit >> 3;
      changed[index] = (changed[index] as number) ^ (1 << (bit & 7));
      const code = index < 2 ? 'unsupported-envelope' : 'decryption-failed';
      return expectCode(envelopes.open(key, keyContext, changed), code);
    });
    await Promise.all(attempts);
  });

  it('rejects every shorter length, and extra bytes', async () => {
    const { key, keyContext, envelope } = await sealedKey();
    for (let length = 0; length < envelope.length; length += 1) {
      const code = length < ENVELOPE_OVERHEAD ? 'unsupported-envelope' : 'decryption-failed';
      await expectCode(envelopes.open(key, keyContext, envelope.slice(0, length)), code);
    }
    const longer = new Uint8Array(envelope.length + 1);
    longer.set(envelope);
    await expectCode(envelopes.open(key, keyContext, longer), 'decryption-failed');
  });

  it('rejects the wrong key', async () => {
    const envelope = await envelopes.seal(await newKey(), context, secret);
    await expectCode(envelopes.open(await newKey(), context, envelope), 'decryption-failed');
  });

  it('rejects a commitment from another envelope', async () => {
    const { key, keyContext, envelope } = await sealedKey();
    const other = await envelopes.seal(key, keyContext, new Uint8Array(32));
    const mixed = envelope.slice();
    mixed.set(other.slice(34, 66), 34);
    await expectCode(envelopes.open(key, keyContext, mixed), 'decryption-failed');
  });
});

describe('key commitment', () => {
  it('is checked by itself, not only through the AES-GCM tag', async () => {
    const key = await newKey();
    const contextBytes = encodeContext(context);
    const head = Uint8Array.of(1, 1);
    const salt = new Uint8Array(32).fill(1);
    const nonce = new Uint8Array(12).fill(2);
    const info = (label: string) =>
      concat(utf8(`vaultx/v1/envelope/${label}\0`), head, contextBytes);
    const encryptionKey = await hkdf(key, salt, info('encrypt'));
    // The tag is valid in both cases, because it covers whatever commitment is in the header.
    const build = async (commitment: Bytes) => {
      const header = concat(head, salt, commitment, nonce);
      const aad = concat(header, contextBytes);
      return concat(header, await aesGcm('encrypt', encryptionKey, nonce, pad(secret), aad));
    };
    const right = await build(await hkdf(key, salt, info('commit')));
    expect(await envelopes.open(key, context, right)).toEqual(secret);
    await expectCode(envelopes.open(key, context, await build(salt)), 'decryption-failed');
  });
});

describe('context', () => {
  const changes: [string, Partial<EnvelopeContext>][] = [
    ['purpose', { purpose: 'folder' }],
    ['scope', { scopeId: OTHER }],
    ['record', { recordId: OTHER }],
    ['swapped ids', { scopeId: RECORD, recordId: VAULT }],
    ['key version', { keyVersion: 4 }],
  ];
  it.each(changes)('rejects another %s', async (_name, change) => {
    const key = await newKey();
    const envelope = await envelopes.seal(key, context, secret);
    await expectCode(envelopes.open(key, { ...context, ...change }, envelope), 'decryption-failed');
  });

  it.each([
    { scopeId: 'not-a-uuid' },
    { recordId: '' },
    { recordId: `${RECORD}0` },
    { keyVersion: 0 },
    { keyVersion: 1.5 },
    { keyVersion: 2 ** 31 },
    { keyVersion: Number.NaN },
  ])('refuses the malformed context %j', async (change) => {
    const key = await newKey();
    await expectCode(envelopes.seal(key, { ...context, ...change }, secret), 'invalid-input');
  });

  it.each(['attachment-chunk', 'backup-content', 'emergency-vault-key', 'constructor'])(
    'refuses the purpose %s, which is of another format or unknown',
    async (name) => {
      const purpose = name as EnvelopePurpose;
      const key = await newKey();
      const bytes = new Uint8Array(200);
      await expectCode(envelopes.seal(key, { ...context, purpose }, secret), 'invalid-input');
      await expectCode(envelopes.open(key, { ...context, purpose }, bytes), 'invalid-input');
    },
  );

  it.each([0, 31, 33])('refuses to wrap a key of %i bytes', async (length) => {
    const keyContext: EnvelopeContext = { ...context, purpose: 'vault-key' };
    const raw = new Uint8Array(length);
    await expectCode(envelopes.seal(await newKey(), keyContext, raw), 'invalid-input');
  });
});

describe('randomness', () => {
  it('never repeats a salt, nonce or commitment for the same input', async () => {
    const key = await newKey();
    const count = 2000;
    const sealed: Bytes[] = await Promise.all(
      Array.from({ length: count }, () => envelopes.seal(key, context, secret)),
    );
    for (const [from, to] of [
      [2, 34],
      [34, 66],
      [66, 78],
    ]) {
      expect(new Set(sealed.map((bytes) => toHex(bytes.slice(from, to)))).size).toBe(count);
    }
  });

  it('fails if the random source fails', async () => {
    const broken = () => {
      throw new Error('no entropy');
    };
    await expect(envelopes.seal(await newKey(), context, secret, broken)).rejects.toThrow();
  });
});

describe('versions', () => {
  // Suite 2 exists only here. It stands for a later suite.
  const next = createEnvelopeCodec(2, [1, 2]);
  const onlyNext = createEnvelopeCodec(2, [2]);

  it('moves a record to a newer suite, after which the old one can be dropped', async () => {
    const key = await newKey();
    const old = await envelopes.seal(key, context, secret);
    const migrated = await next.seal(key, context, await next.open(key, context, old));
    expect(migrated[1]).toBe(2);
    expect(await onlyNext.open(key, context, migrated)).toEqual(secret);
    await expectCode(onlyNext.open(key, context, old), 'unsupported-envelope');
    await expectCode(envelopes.open(key, context, migrated), 'unsupported-envelope');
  });

  it('rejects an envelope relabelled as another accepted suite', async () => {
    const key = await newKey();
    const relabelled = await next.seal(key, context, secret);
    relabelled[1] = 1;
    await expectCode(next.open(key, context, relabelled), 'decryption-failed');
  });
});

describe('padding', () => {
  it('always uses a larger class', () => {
    expect([0, 255, 256, 4095, 4096, 8192].map(paddedLength)).toEqual([
      256, 256, 512, 4096, 8192, 12288,
    ]);
  });

  it.each([
    ['nothing', new Uint8Array(0)],
    ['only zeros', new Uint8Array(256)],
    ['no marker', new Uint8Array(256).fill(1)],
    ['a class that is too large', new Uint8Array(512).fill(0x80, 0, 1)],
    ['a length that is no class', pad(secret).slice(0, 200)],
  ])('refuses %s', (_name, bytes) => {
    expect(() => unpad(bytes)).toThrow(expect.objectContaining({ code: 'decryption-failed' }));
  });
});
