import { randomBytes, randomUUID } from 'node:crypto';
import {
  attachmentsSchema,
  emergencySchema,
  foundContactSchema,
  notificationsSchema,
  releasedVaultSchema,
  vaultPageSchema,
} from '@vaultx/validation';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EmergencyService } from '../src/emergency/emergency.service.js';
import { type Api, codeOf, random, startApi } from './harness.js';

const DAY = 24 * 60 * 60 * 1000;
let api: Api;
beforeAll(async () => {
  api = await startApi({ RATE_LIMIT_PER_MINUTE: '1000' });
});
afterAll(() => api.stop());

type Account = Awaited<ReturnType<Api['register']>>;
const envelope = (length: number) =>
  Buffer.concat([Buffer.from([1, 1]), randomBytes(length - 2)]).toString('base64url');
const newKey = ({ proof }: Account) => ({
  ...proof,
  publicKey: random(32),
  sealedPrivateKey: random(126),
  keyVersion: 1,
});
async function contact() {
  const account = await api.register();
  const key = newKey(account);
  expect((await account.browser.send('PUT', '/emergency/key', key)).status).toBe(204);
  return { ...account, key };
}
type Contact = Awaited<ReturnType<typeof contact>>;
const naming = (owner: Account, person: Contact, extra: object = {}) => ({
  ...owner.proof,
  id: randomUUID(),
  contactUserId: person.session.user.id,
  publicKey: person.key.publicKey,
  wrappedVaultKey: random(81),
  contact: envelope(300),
  keyVersion: 1,
  waitingDays: 7,
  ...extra,
});
async function named(extra: object = {}) {
  const [owner, person] = [await api.register(), await contact()];
  const entry = naming(owner, person, extra);
  expect((await owner.browser.post('/emergency/contacts', entry)).status).toBe(204);
  return { owner, person, entry };
}
const view = async ({ browser }: Account) =>
  emergencySchema.parse((await browser.get('/emergency')).body);
const types = async ({ browser }: Account) =>
  notificationsSchema
    .parse((await browser.get('/account/notifications')).body)
    .notifications.map(({ type }) => type);
const ask = ({ browser }: Account, id: string) => browser.post(`/emergency/owners/${id}/request`);
const read = ({ browser }: Account, id: string) => browser.post(`/emergency/owners/${id}/open`);
/** As if the waiting time had passed. */
const pass = (id: string) =>
  api.db.recoveryRequest.updateMany({
    where: { configurationId: id, status: 'WAITING' },
    data: { availableAt: new Date(Date.now() - 1000) },
  });

describe('being a contact', () => {
  it('needs the password, and cannot replace a key that others have compared', async () => {
    const account = await api.register();
    const key = newKey(account);
    const wrong = { ...key, authenticationKey: random(32) };
    const reply = await account.browser.send('PUT', '/emergency/key', wrong);
    expect(codeOf(reply)).toBe('invalid_credentials');
    expect((await view(account)).ownKey).toBeNull();
    expect((await account.browser.send('PUT', '/emergency/key', key)).status).toBe(204);
    expect((await view(account)).ownKey).toEqual({
      publicKey: key.publicKey,
      sealedPrivateKey: key.sealedPrivateKey,
    });
    const second = await account.browser.send('PUT', '/emergency/key', newKey(account));
    expect(codeOf(second)).toBe('outdated');
  });

  it('is a choice: nobody can tell who has an account but did not agree', async () => {
    const [owner, person, silent] = [await api.register(), await contact(), await api.register()];
    const find = (email: string) => owner.browser.post('/emergency/contacts/find', { email });
    const found = foundContactSchema.parse((await find(person.email)).body);
    expect(found).toEqual({ userId: person.session.user.id, publicKey: person.key.publicKey });
    const answers = await Promise.all([silent.email, 'nobody@test.invalid', owner.email].map(find));
    for (const reply of answers) {
      expect(reply.status).toBe(404);
      expect(codeOf(reply)).toBe('contact_unavailable');
    }
    for (let at = 0; at < 16; at += 1) await find(silent.email);
    expect(codeOf(await find(person.email))).toBe('too_many_attempts');
  });

  it('can end for everybody at once', async () => {
    const { owner, person, entry } = await named();
    const reply = await person.browser.post('/emergency/key/remove', person.proof);
    expect(reply.status).toBe(204);
    expect((await view(owner)).contacts).toEqual([]);
    expect(await types(owner)).toContain('emergency.unnamed');
    expect((await ask(person, entry.id)).status).toBe(404);
    await api.mailTo(owner.email, /one emergency contact less/);
  });
});

describe('naming a contact', () => {
  it('needs the password, and exactly the key that was compared', async () => {
    const [owner, person] = [await api.register(), await contact()];
    const add = (extra: object) =>
      owner.browser.post('/emergency/contacts', naming(owner, person, extra));
    expect(codeOf(await add({ authenticationKey: random(32) }))).toBe('invalid_credentials');
    expect(codeOf(await add({ publicKey: random(32) }))).toBe('contact_unavailable');
    expect(codeOf(await add({ contactUserId: owner.session.user.id }))).toBe('contact_unavailable');
    expect(codeOf(await add({ keyVersion: 2 }))).toBe('outdated');
    expect((await add({ waitingDays: 0 })).status).toBe(400);
    expect((await add({})).status).toBe(204);
    expect(codeOf(await add({}))).toBe('outdated');
    expect((await view(owner)).contacts).toHaveLength(1);
    expect((await view(person)).owners).toMatchObject([
      { email: owner.email, waitingDays: 7, request: null },
    ]);
    expect(await types(person)).toContain('emergency.named');
    await api.mailTo(owner.email, /You named an emergency contact/);
    await api.mailTo(person.email, /You are an emergency contact/);
  });

  it('can be undone by both sides, and the encrypted key is deleted', async () => {
    for (const side of ['owner', 'person'] as const) {
      const all = await named();
      const stranger = await api.register();
      const path = `/emergency/contacts/${all.entry.id}`;
      expect((await stranger.browser.send('DELETE', path)).status).toBe(404);
      expect((await all[side].browser.send('DELETE', path)).status).toBe(204);
      const where = { id: all.entry.id };
      expect(await api.db.recoveryConfiguration.findUnique({ where })).toBeNull();
      const other = side === 'owner' ? all.person : all.owner;
      expect(await types(other)).toContain('emergency.unnamed');
    }
  });
});

describe('the waiting time', () => {
  it('keeps everything closed until it has passed, and then opens it for reading', async () => {
    const { owner, person, entry } = await named();
    const { id } = entry;
    const change = {
      op: 'put-item',
      id: randomUUID(),
      expectedRevision: 0,
      ciphertext: envelope(150),
      folderId: null,
      tagIds: [],
    };
    await owner.browser.post('/vault/changes', { keyVersion: 1, changes: [change] });
    const closed = async () => {
      const paths = [`/emergency/owners/${id}/changes`, `/emergency/owners/${id}/attachments`];
      expect((await read(person, id)).status).toBe(404);
      for (const path of paths) expect((await person.browser.get(path)).status).toBe(404);
    };
    await closed();
    expect((await ask(person, id)).status).toBe(204);
    expect(codeOf(await ask(person, id))).toBe('outdated');
    await closed();
    const request = (await view(owner)).contacts[0]?.request;
    expect(request?.status).toBe('waiting');
    const wait = Date.parse(request?.availableAt ?? '') - Date.parse(request?.requestedAt ?? '');
    expect(Math.round(wait / DAY)).toBe(7);
    const mail = await api.mailTo(owner.email, /Emergency access .* requested/);
    expect(mail.text).toContain(person.email);
    expect(await types(owner)).toContain('emergency.requested');

    await pass(id);
    const reply = await read(person, id);
    expect(releasedVaultSchema.parse(reply.body)).toEqual({
      ownerId: owner.session.user.id,
      vaultId: owner.session.vault.id,
      keyVersion: 1,
      wrappedVaultKey: entry.wrappedVaultKey,
    });
    const page = await person.browser.get(`/emergency/owners/${id}/changes`);
    expect(vaultPageSchema.parse(page.body).records.map((record) => record.id)).toEqual([
      change.id,
    ]);
    const files = await person.browser.get(`/emergency/owners/${id}/attachments`);
    expect(attachmentsSchema.parse(files.body).attachments).toEqual([]);
    expect(await types(owner)).toEqual(
      expect.arrayContaining(['emergency.released', 'emergency.opened']),
    );
    await api.mailTo(owner.email, /can now read/);
    await api.mailTo(person.email, /You can now read/);
    // There is no way to write, and other people still see nothing.
    const write = await person.browser.post(`/emergency/owners/${id}/changes`, {
      keyVersion: 1,
      changes: [change],
    });
    expect(write.status).toBe(404);
    expect((await read(await api.register(), id)).status).toBe(404);
    expect((await read(owner, id)).status).toBe(404);
  });

  it('ends when the owner refuses, and access that was given can be taken back', async () => {
    const { owner, person, entry } = await named();
    const { id } = entry;
    const answer = (body: object, by = owner) =>
      by.browser.post(`/emergency/contacts/${id}/answer`, body);
    expect(codeOf(await answer({ allow: false }))).toBe('outdated');
    await ask(person, id);
    expect((await answer({ allow: true, ...person.proof }, person)).status).toBe(404);
    expect((await answer({ allow: false })).status).toBe(204);
    await pass(id);
    expect((await read(person, id)).status).toBe(404);
    expect((await view(person)).owners[0]?.request?.status).toBe('refused');

    await ask(person, id);
    expect((await answer({ allow: true })).status).toBe(400);
    const wrong = await answer({ allow: true, authenticationKey: random(32) });
    expect(codeOf(wrong)).toBe('invalid_credentials');
    expect((await read(person, id)).status).toBe(404);
    expect((await answer({ allow: true, ...owner.proof })).status).toBe(204);
    expect((await read(person, id)).status).toBe(200);
    expect((await answer({ allow: false })).status).toBe(204);
    expect((await read(person, id)).status).toBe(404);
    expect((await person.browser.get(`/emergency/owners/${id}/changes`)).status).toBe(404);
  });

  it('can be cancelled by the contact, who cannot ask without end', async () => {
    const { person, entry } = await named();
    const cancel = () => person.browser.post(`/emergency/owners/${entry.id}/cancel`);
    expect(codeOf(await cancel())).toBe('outdated');
    for (let at = 0; at < 3; at += 1) {
      expect((await ask(person, entry.id)).status).toBe(204);
      expect((await cancel()).status).toBe(204);
    }
    expect(codeOf(await ask(person, entry.id))).toBe('too_many_attempts');
    expect((await view(person)).owners[0]?.request).toBeNull();
  });

  it('is noticed by the cleanup, and the owner is told once', async () => {
    const { owner, person, entry } = await named({ waitingDays: 1 });
    await ask(person, entry.id);
    const service = api.app.get(EmergencyService);
    const where = { configurationId: entry.id };
    await service.releaseDue(where, Date.now() + DAY - 60_000);
    expect((await read(person, entry.id)).status).toBe(404);
    await Promise.all([
      service.releaseDue(where, Date.now() + DAY + 60_000),
      service.releaseDue(where, Date.now() + DAY + 60_000),
    ]);
    expect((await types(owner)).filter((type) => type === 'emergency.released')).toHaveLength(1);
    expect((await read(person, entry.id)).status).toBe(200);
  });
});

it('lets the extension use none of this', async () => {
  const { browser } = await api.register();
  browser.bearer = random(32);
  const paths = ['/emergency', '/shares', '/vault/attachments', '/account/notifications'];
  for (const path of paths) expect((await browser.get(path)).status).toBe(403);
});

it('marks notifications as read, only the own ones', async () => {
  const { owner, person } = await named();
  const unread = async ({ browser }: Account) =>
    notificationsSchema
      .parse((await browser.get('/account/notifications')).body)
      .notifications.filter(({ read: isRead }) => !isRead).length;
  const before = await unread(owner);
  expect(before).toBeGreaterThan(0);
  expect((await person.browser.post('/account/notifications/read')).status).toBe(204);
  expect(await unread(person)).toBe(0);
  expect(await unread(owner)).toBe(before);
});
