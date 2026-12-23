import { randomUUID } from 'node:crypto';
import {
  createKdfSalt,
  createRecoveryKey,
  createVaultKey,
  KDF_PROFILES,
  readRecoveryKey,
  rewrapVaultKey,
  unwrapVaultKey,
} from '@vaultx/crypto';
import { deriveKeysFromPassword } from '@vaultx/crypto/password';
import { totpCode } from '@vaultx/crypto/server';
import {
  activitySchema,
  devicesSchema,
  recoveryCodesSchema,
  recoveryTicketSchema,
  sessionSchema,
  twoFactorSetupSchema,
} from '@vaultx/validation';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AUDIT_RETENTION_DAYS, CleanupService } from '../src/account/cleanup.service.js';
import { type Api, codeOf, random, randomCredentials, startApi } from './harness.js';

let api: Api;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api.stop());

type Account = Awaited<ReturnType<Api['register']>>;
const toText = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');
const toBytes = (text: string) => new Uint8Array(Buffer.from(text, 'base64url'));

function fromBase32(text: string): Uint8Array {
  const bits = [...text]
    .map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'))
    .join('');
  return Uint8Array.from(bits.match(/.{8}/g) ?? [], (byte) => parseInt(byte, 2));
}
/** `offset` 1 gives a second valid code without waiting 30 seconds. */
const codeNow = (secret: Uint8Array, offset = 0) =>
  totpCode(secret, Math.floor(Date.now() / 30_000) + offset);

/** So that a code made now is not one step older when it arrives. */
async function awayFromStepEnd() {
  const left = 30_000 - (Date.now() % 30_000);
  if (left < 4_000) await new Promise((resolve) => setTimeout(resolve, left));
}

async function withSecondFactor() {
  await awayFromStepEnd();
  const account = await api.register();
  const { browser, proof } = account;
  const setup = twoFactorSetupSchema.parse(
    (await browser.post('/account/two-factor/setup', proof)).body,
  );
  const secret = fromBase32(setup.secret);
  // The previous step, so that the current and the next one are left for the test.
  const reply = await browser.post('/account/two-factor/enable', { code: codeNow(secret, -1) });
  const { codes } = recoveryCodesSchema.parse(reply.body);
  return { ...account, secret, codes, setup };
}
async function signIn({ email, proof }: Pick<Account, 'email' | 'proof'>, extra: object = {}) {
  const browser = new api.Browser();
  const reply = await browser.post('/auth/login', { email, ...proof, ...extra });
  return { browser, reply };
}
const devicesOf = async (browser: Account['browser']) =>
  devicesSchema.parse((await browser.get('/account/devices')).body).devices;

describe('password change', () => {
  it('needs the current password, replaces it, and ends the other sessions', async () => {
    const account = await api.register();
    const { browser, email, proof } = account;
    const { browser: other } = await signIn(account);
    const thief = browser.clone();
    const credentials = randomCredentials();

    const wrong = { authenticationKey: random(32), credentials };
    expect(codeOf(await browser.post('/account/password', wrong))).toBe('invalid_credentials');
    expect((await other.get('/auth/session')).status).toBe(200);

    const changed = await browser.post('/account/password', { ...proof, credentials });
    expect(sessionSchema.parse(changed.body).vault.wrappedVaultKey).toBe(
      credentials.wrappedVaultKey,
    );
    expect((await browser.get('/auth/session')).status).toBe(200);
    expect((await other.get('/auth/session')).status).toBe(401);
    // The token of the current session is new as well.
    expect((await thief.get('/auth/session')).status).toBe(401);
    expect((await signIn(account)).reply.status).toBe(401);
    const { authenticationKey } = credentials;
    expect((await signIn({ email, proof: { authenticationKey } })).reply.status).toBe(200);
    await api.mailTo(email, /password was changed/);
  });

  it('lets only one of two changes at the same time win', async () => {
    const { browser, proof } = await api.register();
    const second = browser.clone();
    const replies = await Promise.all(
      [browser, second].map((client) =>
        client.post('/account/password', { ...proof, credentials: randomCredentials() }),
      ),
    );
    expect(replies.filter(({ status }) => status === 200)).toHaveLength(1);
  });

  it('limits guesses with a stolen session', async () => {
    const { browser } = await api.register();
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 11; attempt += 1) {
      const guess = { authenticationKey: random(32) };
      statuses.push((await browser.post('/account/two-factor/setup', guess)).status);
    }
    expect(statuses).toEqual([...Array<number>(10).fill(401), 429]);
  });
});

describe('second factor', () => {
  it('is asked for only after the right password', async () => {
    const account = await withSecondFactor();
    const wrong = { email: account.email, proof: { authenticationKey: random(32) } };
    expect(codeOf((await signIn(wrong)).reply)).toBe('invalid_credentials');
    expect(codeOf((await signIn(account)).reply)).toBe('second_factor_required');
  });

  it('accepts each code once', async () => {
    const account = await withSecondFactor();
    const code = codeNow(account.secret);
    const replies = await Promise.all([signIn(account, { code }), signIn(account, { code })]);
    expect(replies.map(({ reply }) => reply.status).sort()).toEqual([200, 401]);
    expect(codeOf((await signIn(account, { code })).reply)).toBe('invalid_code');
  });

  it('limits guesses of the code', async () => {
    const account = await withSecondFactor();
    // Never valid, whatever the time is.
    const valid = [-1, 0, 1, 2].map((offset) => codeNow(account.secret, offset));
    const code = ['000000', '111111', '222222', '333333', '444444'].find((c) => !valid.includes(c));
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      statuses.push((await signIn(account, { code })).reply.status);
    }
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
  });

  it('accepts each recovery code once, however it is typed', async () => {
    const account = await withSecondFactor();
    expect(account.codes).toHaveLength(10);
    const code = (account.codes[0] ?? '').toLowerCase().replaceAll('-', ' ');
    expect((await signIn(account, { code })).reply.status).toBe(200);
    expect(codeOf((await signIn(account, { code })).reply)).toBe('invalid_code');
  });

  it('is not asked for on a trusted device until trust is withdrawn', async () => {
    const account = await withSecondFactor();
    const { email, proof } = account;
    const code = codeNow(account.secret);
    const { browser } = await signIn(account, { code, trustDevice: true });
    expect((await browser.post('/auth/login', { email, ...proof })).status).toBe(200);
    await account.browser.post('/account/sessions/end-others');
    expect(codeOf(await browser.post('/auth/login', { email, ...proof }))).toBe(
      'second_factor_required',
    );
  });

  it('ends sessions from before, and needs password and code to turn off', async () => {
    await awayFromStepEnd();
    const account = await api.register();
    const { browser, proof } = account;
    const { browser: older } = await signIn(account);
    const setup = twoFactorSetupSchema.parse(
      (await browser.post('/account/two-factor/setup', proof)).body,
    );
    // Setup alone changes nothing yet.
    expect((await signIn(account)).reply.status).toBe(200);
    const secret = fromBase32(setup.secret);
    await browser.post('/account/two-factor/enable', { code: codeNow(secret, -1) });
    expect((await older.get('/auth/session')).status).toBe(401);

    const disable = (body: object) => browser.post('/account/two-factor/disable', body);
    expect(codeOf(await disable(proof))).toBe('second_factor_required');
    expect(codeOf(await browser.post('/account/two-factor/setup', proof))).toBe(
      'second_factor_required',
    );
    expect((await disable({ ...proof, code: codeNow(secret) })).status).toBe(204);
    expect((await signIn(account)).reply.status).toBe(200);
  });

  it('stores the secret encrypted, and never shows or logs it again', async () => {
    const { session, setup, secret, codes, browser } = await withSecondFactor();
    const userId = session.user.id;
    const row = await api.db.twoFactorConfiguration.findUniqueOrThrow({ where: { userId } });
    expect(Buffer.from(row.totpSecretCiphertext).includes(Buffer.from(secret))).toBe(false);
    const hashes = JSON.stringify(await api.db.recoveryCode.findMany({ where: { userId } }));
    expect(hashes).not.toContain(codes[0]);
    const later = [await browser.get('/auth/session'), await browser.get('/account/activity')];
    const output = later.map(({ text }) => text).join('') + api.logs.join('');
    expect(output).not.toContain(setup.secret);
    expect(output).not.toContain(codes[0]);
  });
});

describe('vault recovery key', () => {
  it('sets a new password for the same vault key, once', async () => {
    const userId = randomUUID();
    const vaultId = randomUUID();
    const id = { userId, vaultId, keyVersion: 1 };
    const derive = async (password: string) => {
      const salt = createKdfSalt();
      const keys = await deriveKeysFromPassword(password, salt, KDF_PROFILES.standard);
      return { ...keys, kdfSalt: toText(salt), kdf: { ...KDF_PROFILES.standard } };
    };
    const old = await derive('the old password');
    const { wrappedVaultKey } = await createVaultKey(old.wrappingKey, id);
    const { browser, email, session } = await api.register({
      userId,
      credentials: {
        kdf: old.kdf,
        kdfSalt: old.kdfSalt,
        authenticationKey: toText(old.authenticationKey),
        wrappedVaultKey: toText(wrappedVaultKey),
      },
    });
    // register() chose its own vault id; the wrapped key belongs to this one.
    await api.db.vault.update({ where: { id: session.vault.id }, data: { id: vaultId } });

    const recovery = await createRecoveryKey();
    const forRecovery = await rewrapVaultKey(
      old.wrappingKey,
      recovery.wrappingKey,
      id,
      wrappedVaultKey,
    );
    const stored = await browser.send('PUT', '/account/recovery-key', {
      authenticationKey: toText(old.authenticationKey),
      recoveryAuthenticationKey: toText(recovery.authenticationKey),
      wrappedVaultKey: toText(forRecovery),
    });
    expect(stored.status).toBe(204);

    // Later, on another computer, with only the paper.
    const typed = await readRecoveryKey(recovery.text);
    const stranger = new api.Browser();
    const start = {
      email,
      recoveryAuthenticationKey: toText(typed.authenticationKey),
    };
    const wrong = { ...start, recoveryAuthenticationKey: random(32) };
    expect(codeOf(await stranger.post('/auth/recovery/start', wrong))).toBe('invalid_credentials');
    const ticket = recoveryTicketSchema.parse(
      (await stranger.post('/auth/recovery/start', start)).body,
    );
    const fresh = await derive('the new password');
    const rewrapped = await rewrapVaultKey(
      typed.wrappingKey,
      fresh.wrappingKey,
      id,
      toBytes(ticket.vault.wrappedVaultKey),
    );
    const finish = {
      ticket: ticket.ticket,
      credentials: {
        kdf: fresh.kdf,
        kdfSalt: fresh.kdfSalt,
        authenticationKey: toText(fresh.authenticationKey),
        wrappedVaultKey: toText(rewrapped),
      },
    };
    expect((await stranger.post('/auth/recovery/finish', finish)).status).toBe(204);
    expect((await browser.get('/auth/session')).status).toBe(401);
    await api.mailTo(email, /recovery key was used/);

    const reply = await stranger.post('/auth/login', {
      email,
      authenticationKey: toText(fresh.authenticationKey),
    });
    const { vault, recoveryKeyCreatedAt } = sessionSchema.parse(reply.body);
    await unwrapVaultKey(fresh.wrappingKey, id, toBytes(vault.wrappedVaultKey));
    expect(recoveryKeyCreatedAt).toBeNull();
    expect((await stranger.post('/auth/recovery/start', start)).status).toBe(401);
    expect(codeOf(await stranger.post('/auth/recovery/finish', finish))).toBe('recovery_expired');
  });

  it('still needs the second factor, and does not outlive a password change', async () => {
    const { browser, email, proof, secret, codes } = await withSecondFactor();
    const recoveryAuthenticationKey = random(32);
    const code = codes[0];
    const wrappedVaultKey = random(126);
    const body = { ...proof, code, recoveryAuthenticationKey, wrappedVaultKey };
    expect((await browser.send('PUT', '/account/recovery-key', body)).status).toBe(204);

    const stranger = new api.Browser();
    const start = { email, recoveryAuthenticationKey };
    expect(codeOf(await stranger.post('/auth/recovery/start', start))).toBe(
      'second_factor_required',
    );
    const started = await stranger.post('/auth/recovery/start', {
      ...start,
      code: codeNow(secret),
    });
    const { ticket } = recoveryTicketSchema.parse(started.body);
    // The owner notices and changes the password while the stranger still types.
    const change = { ...proof, code: codes[1], credentials: randomCredentials() };
    expect((await browser.post('/account/password', change)).status).toBe(200);
    const finish = { ticket, credentials: randomCredentials() };
    expect(codeOf(await stranger.post('/auth/recovery/finish', finish))).toBe('recovery_expired');
    // Nothing was changed by the refused attempt.
    expect((await browser.get('/auth/session')).status).toBe(200);
  });
});

describe('devices', () => {
  it('lists, renames and revokes; a revoked device is signed out and forgotten', async () => {
    const account = await api.register();
    const { browser, email, proof } = account;
    const { browser: phone } = await signIn(account);
    const phoneId = sessionSchema.parse((await phone.get('/auth/session')).body).deviceId;
    expect(await devicesOf(browser)).toHaveLength(2);

    await browser.send('PATCH', `/account/devices/${phoneId}`, { name: ' Kitchen ' });
    const renamed = (await devicesOf(browser)).find(({ id }) => id === phoneId);
    expect(renamed).toMatchObject({ name: 'Kitchen', browser: 'Chrome', os: 'Windows' });
    expect(renamed?.sessions).toHaveLength(1);

    expect((await browser.send('DELETE', `/account/devices/${phoneId}`)).status).toBe(204);
    expect((await phone.get('/auth/session')).status).toBe(401);
    // With the password it can come back, but only as a new device.
    const back = await phone.post('/auth/login', { email, ...proof });
    expect(sessionSchema.parse(back.body).deviceId).not.toBe(phoneId);
  });

  it('ends one session, or all others', async () => {
    const account = await api.register();
    const { browser: second, reply } = await signIn(account);
    const { browser: third } = await signIn(account);
    const { sessionId } = sessionSchema.parse(reply.body);
    await account.browser.send('DELETE', `/account/sessions/${sessionId}`);
    expect((await second.get('/auth/session')).status).toBe(401);
    expect((await third.get('/auth/session')).status).toBe(200);
    await account.browser.post('/account/sessions/end-others');
    expect((await third.get('/auth/session')).status).toBe(401);
    expect((await account.browser.get('/auth/session')).status).toBe(200);
  });

  it('gives no access to devices, sessions or activity of another user', async () => {
    const victim = await api.register();
    const attacker = await api.register();
    const { deviceId, sessionId } = victim.session;
    const attempts = await Promise.all([
      attacker.browser.send('PATCH', `/account/devices/${deviceId}`, { name: 'x' }),
      attacker.browser.send('DELETE', `/account/devices/${deviceId}`),
      attacker.browser.send('DELETE', `/account/sessions/${sessionId}`),
    ]);
    expect(attempts.map(({ status }) => status)).toEqual([404, 404, 404]);
    expect((await victim.browser.get('/auth/session')).status).toBe(200);
    expect((await devicesOf(attacker.browser)).map(({ id }) => id)).not.toContain(deviceId);

    // A device cookie of somebody else is not a known device.
    const cookie = victim.browser.cookies.get('vaultx_device') ?? '';
    attacker.browser.cookies.set('vaultx_device', cookie);
    const { email, proof } = attacker;
    const reply = await attacker.browser.post('/auth/login', { email, ...proof });
    expect(sessionSchema.parse(reply.body).deviceId).not.toBe(deviceId);
  });
});

describe('activity and settings', () => {
  it('shows a failed sign-in to the owner', async () => {
    const { browser, email } = await api.register();
    const stranger = new api.Browser();
    await stranger.post('/auth/login', { email, authenticationKey: random(32) });
    const { events } = activitySchema.parse((await browser.get('/account/activity')).body);
    expect(events[0]).toMatchObject({ event: 'login.failed' });
    expect(events.map(({ event }) => event)).toContain('account.created');
  });

  it('stores the lock time and accepts only the offered values', async () => {
    const { browser } = await api.register();
    const save = (autoLockSeconds: number) =>
      browser.send('PATCH', '/account/settings', { autoLockSeconds });
    expect((await save(900)).status).toBe(204);
    expect((await save(999_999)).status).toBe(400);
    const session = sessionSchema.parse((await browser.get('/auth/session')).body);
    expect(session.autoLockSeconds).toBe(900);
  });

  it('deletes old activity and expired sessions, and nothing newer', async () => {
    const { session, browser } = await api.register();
    const userId = session.user.id;
    const createdAt = new Date(Date.now() - (AUDIT_RETENTION_DAYS + 1) * 86_400_000);
    const old = await api.db.auditLog.create({ data: { userId, event: 'old', createdAt } });
    await api.app.get(CleanupService).run();
    const rows = await api.db.auditLog.findMany({ where: { userId } });
    expect(rows.map(({ id }) => id)).not.toContain(old.id);
    expect(rows.length).toBeGreaterThan(0);
    expect((await browser.get('/auth/session')).status).toBe(200);
  });
});
