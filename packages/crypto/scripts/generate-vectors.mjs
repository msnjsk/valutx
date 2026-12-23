/**
 * Writes test-vectors/vaultx-v1.json with a second implementation of the specification. It uses
 * only node:crypto and must not import anything from ../src, so a mistake there cannot hide here.
 * Needs Node.js 24.7 or later for argon2Sync. All values are public test data.
 */
import { argon2Sync, createCipheriv, createHash, hkdfSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const hex = (bytes) => Buffer.from(bytes).toString('hex');
const fixed = (label, length) =>
  createHash('sha512').update(`vaultx test vector: ${label}`).digest().subarray(0, length);
const hkdf = (key, salt, info) => Buffer.from(hkdfSync('sha512', key, salt, info, 32));

const USER = '6f1c1e0a-3b52-4c39-9d0e-5a7b8c9d0e1f';
const VAULT = '0b8e4d7c-91a2-4f63-8c54-d3e2f1a0b9c8';
const RECORD = 'c4a5b6d7-e8f9-4a0b-9c1d-2e3f4a5b6c7d';

function contextBytes({ purpose, scopeId, recordId, keyVersion }) {
  const version = Buffer.alloc(4);
  version.writeUInt32BE(keyVersion);
  const uuid = (id) => Buffer.from(id.replaceAll('-', ''), 'hex');
  const name = Buffer.from(purpose, 'ascii');
  return Buffer.concat([Buffer.of(name.length), name, uuid(scopeId), uuid(recordId), version]);
}

function pad(content) {
  let size = 256;
  while (size <= content.length) size += size < 4096 ? 256 : 4096;
  const padded = Buffer.alloc(size);
  content.copy(padded);
  padded[content.length] = 0x80;
  return padded;
}

function envelope(name, context, plaintext, padded) {
  const inputKey = fixed(`${name} key`, 32);
  const salt = fixed(`${name} salt`, 32);
  const nonce = fixed(`${name} nonce`, 12);
  const head = Buffer.of(1, 1);
  const ctx = contextBytes(context);
  const info = (label) => Buffer.concat([Buffer.from(`${label}\0`), head, ctx]);
  const encryptionKey = hkdf(inputKey, salt, info('vaultx/v1/envelope/encrypt'));
  const commitment = hkdf(inputKey, salt, info('vaultx/v1/envelope/commit'));
  const header = Buffer.concat([head, salt, commitment, nonce]);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey, nonce);
  cipher.setAAD(Buffer.concat([header, ctx]));
  const body = [cipher.update(padded ? pad(plaintext) : plaintext), cipher.final()];
  return {
    name,
    inputKey: hex(inputKey),
    salt: hex(salt),
    nonce: hex(nonce),
    context,
    contextBytes: hex(ctx),
    plaintext: hex(plaintext),
    envelope: hex(Buffer.concat([header, ...body, cipher.getAuthTag()])),
  };
}

function split(secret, origin) {
  const none = Buffer.alloc(0);
  return {
    authenticationKey: hex(hkdf(secret, none, `vaultx/v1/${origin}/auth`)),
    wrappingKey: hex(hkdf(secret, none, `vaultx/v1/${origin}/wrap`)),
  };
}

function password(name, text, memoryKiB) {
  const salt = fixed(`${name} salt`, 16);
  const params = { algorithm: 'argon2id', memoryKiB, iterations: 3, parallelism: 1 };
  const masterKey = argon2Sync('argon2id', {
    message: Buffer.from(text.normalize('NFC'), 'utf8'),
    nonce: salt,
    memory: memoryKiB,
    passes: 3,
    parallelism: 1,
    tagLength: 32,
  });
  return { name, password: text, salt: hex(salt), params, ...split(masterKey, 'password') };
}

function recovery(name) {
  const secret = fixed(name, 20);
  const sum = createHash('sha256').update(secret).digest().subarray(0, 5);
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  let value = BigInt(`0x${hex(Buffer.concat([secret, sum]))}`);
  let text = '';
  for (let i = 0; i < 40; i += 1) {
    text = alphabet[Number(value % 32n)] + (i > 0 && i % 4 === 0 ? '-' : '') + text;
    value /= 32n;
  }
  return { name, secret: hex(secret), text, ...split(secret, 'recovery') };
}

/** Sharing by link, SHARING_FILES_BACKUP.md section 1. */
function share(name, text) {
  const none = Buffer.alloc(0);
  const secret = fixed(`${name} secret`, 32);
  const linkKey = hkdf(secret, none, 'vaultx/v1/share/wrap');
  const accessToken = hex(hkdf(secret, none, 'vaultx/v1/share/access'));
  const base = { name, link: secret.toString('base64url'), accessToken };
  if (text === null) return { ...base, shareKey: hex(linkKey) };
  const salt = fixed(`${name} salt`, 16);
  const stretched = argon2Sync('argon2id', {
    message: Buffer.from(text, 'utf8'),
    nonce: salt,
    memory: 65_536,
    passes: 3,
    parallelism: 1,
    tagLength: 32,
  });
  const passwordKey = hkdf(stretched, none, 'vaultx/v1/share-password/key');
  const both = Buffer.concat([linkKey, passwordKey]);
  return {
    ...base,
    password: text,
    salt: hex(salt),
    passwordKey: hex(passwordKey),
    passwordAuthenticationKey: hex(hkdf(both, none, 'vaultx/v1/share/password-auth')),
    shareKey: hex(hkdf(both, none, 'vaultx/v1/share/combined')),
  };
}

function backup(name, text) {
  const salt = fixed(`${name} salt`, 16);
  const stretched = argon2Sync('argon2id', {
    message: Buffer.from(text, 'utf8'),
    nonce: salt,
    memory: 131_072,
    passes: 3,
    parallelism: 1,
    tagLength: 32,
  });
  const key = hkdf(stretched, Buffer.alloc(0), 'vaultx/v1/backup/wrap');
  return { name, password: text, salt: hex(salt), key: hex(key) };
}

function fingerprint(userId, publicKey) {
  const input = Buffer.concat([
    Buffer.from(`vaultx/v1/contact-fingerprint\0${userId}\0`, 'utf8'),
    publicKey,
  ]);
  const hash = createHash('sha256').update(input).digest().subarray(0, 15);
  let value = BigInt(`0x${hex(hash)}`);
  let text = '';
  for (let i = 0; i < 24; i += 1) {
    text =
      '0123456789ABCDEFGHJKMNPQRSTVWXYZ'[Number(value % 32n)] +
      (i > 0 && i % 4 === 0 ? '-' : '') +
      text;
    value /= 32n;
  }
  return { userId, publicKey: hex(publicKey), text };
}

const wrapped = { scopeId: USER, recordId: VAULT };
const record = { scopeId: VAULT, recordId: RECORD };
const own = { scopeId: RECORD, recordId: RECORD, keyVersion: 1 };
const item = Buffer.from('{"schemaVersion":1,"title":"Beispiel für Tests"}', 'utf8');

const vectors = {
  description: 'VaultX encryption protocol, version 1. Public test data. Byte strings are hex.',
  password: [
    password('standard', 'correct horse battery staple', 65_536),
    password('strong, decomposed umlaut and spaces', ' Schlu\u0308ssel \u{1F511} ', 131_072),
  ],
  recovery: [recovery('recovery one'), recovery('recovery two')],
  shares: [share('share without password', null), share('share with password', 'open sesame 42')],
  backups: [backup('backup', 'a password only for backups')],
  fingerprints: [fingerprint(USER, fixed('public key', 32))],
  envelopes: [
    envelope(
      'vault key',
      { purpose: 'vault-key', ...wrapped, keyVersion: 1 },
      fixed('vk', 32),
      false,
    ),
    envelope(
      'vault key for recovery',
      { purpose: 'recovery-vault-key', ...wrapped, keyVersion: 7 },
      fixed('vk', 32),
      false,
    ),
    envelope('item', { purpose: 'vault-item', ...record, keyVersion: 1 }, item, true),
    envelope(
      'empty folder name',
      { purpose: 'folder', ...record, keyVersion: 2 },
      Buffer.alloc(0),
      true,
    ),
    envelope(
      'tag, 255 bytes',
      { purpose: 'tag', ...record, keyVersion: 2 },
      Buffer.alloc(255, 0x80),
      true,
    ),
    envelope(
      'history, 256 zero bytes',
      { purpose: 'password-history', ...record, keyVersion: 2 ** 31 - 1 },
      Buffer.alloc(256),
      true,
    ),
    envelope(
      'file key',
      { purpose: 'attachment-key', ...record, keyVersion: 1 },
      fixed('fk', 32),
      false,
    ),
    envelope(
      'file metadata, 4096 bytes',
      { purpose: 'attachment-metadata', ...record, keyVersion: 1 },
      Buffer.alloc(4096, 0x61),
      true,
    ),
    envelope('share', { purpose: 'share-payload', ...own }, item, true),
    envelope('backup key', { purpose: 'backup', ...own }, fixed('bk', 32), false),
    envelope(
      'private key of a contact',
      { purpose: 'private-key', scopeId: VAULT, recordId: USER, keyVersion: 1 },
      fixed('sk', 32),
      false,
    ),
    envelope('contact', { purpose: 'emergency-contact', ...record, keyVersion: 1 }, item, true),
    envelope(
      'TOTP secret, key held by the server',
      { purpose: 'totp-secret', scopeId: USER, recordId: USER, keyVersion: 1 },
      fixed('totp', 20),
      true,
    ),
  ],
};
writeFileSync(
  new URL('../test-vectors/vaultx-v1.json', import.meta.url),
  `${JSON.stringify(vectors, null, 2)}\n`,
);
