import { contactFingerprint, createContactKeys, type VaultKey } from '@vaultx/crypto';
import {
  addContactRequestSchema,
  type CreateShare,
  createShareRequestSchema,
  NOTIFICATION_TYPES,
  type Session,
} from '@vaultx/validation';
import {
  emptyDraft,
  openVault,
  passwordKeys,
  toText,
  type VaultItem,
  VaultStore,
} from '@vaultx/vault-client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountWith, type Call, fakeVault, refuse, stubServer } from '@/testing';
import { api } from './api';
import { contactEmail, findContact, nameContact, openReleasedVault, ownCode } from './emergency';
import { localNotices, NOTICES } from './notices';
import { createShare, lookAtLink, openLink, sharedItem, shareTitles } from './shares';

const PASSWORD = 'violet anchor teaspoon glacier 9';
let owner: Session;
let contact: Session;
let ownerKey: VaultKey;
let contactKey: VaultKey;
beforeAll(async () => {
  stubServer({});
  owner = await accountWith(PASSWORD);
  contact = await accountWith(PASSWORD);
  ownerKey = await openVault(owner, (await passwordKeys(PASSWORD, owner)).wrappingKey);
  contactKey = await openVault(contact, (await passwordKeys(PASSWORD, contact)).wrappingKey);
});
let calls: Call[];
afterEach(() => vi.unstubAllGlobals());

const item = {
  id: crypto.randomUUID(),
  trashedAt: null,
  content: {
    ...emptyDraft('login'),
    title: 'Example',
    values: { username: 'ada', password: 'shared secret', totp: 'JBSWY3DPEHPK3PXP' },
    notes: 'a note',
    tagIds: [crypto.randomUUID()],
  },
} as unknown as VaultItem;

describe('shared links', () => {
  let stored: CreateShare;
  /** Like the server: it compares what it has and knows nothing else. */
  beforeEach(() => {
    calls = stubServer(
      {
        'POST /shares': (body) => {
          stored = createShareRequestSchema.parse(JSON.parse(body));
          const at = `POST /shares/${stored.id}`;
          Object.assign(open, {
            [`${at}/look`]: () => ({
              json: {
                passwordSalt: stored.password?.salt ?? null,
                oneTime: stored.oneTime,
                expiresAt: null,
              },
            }),
            [`${at}/open`]: (text: string) => {
              const { accessToken, passwordAuthenticationKey } = JSON.parse(text) as Record<
                string,
                string | null
              >;
              if (accessToken !== stored.accessToken) return refuse(404, 'share_unavailable');
              return passwordAuthenticationKey === (stored.password?.authenticationKey ?? null)
                ? { json: { payload: stored.payload } }
                : refuse(403, 'share_password_wrong');
            },
          });
          return { status: 204 };
        },
      },
      open,
    );
  });
  const open: Parameters<typeof stubServer>[0] = {};
  const share = (password = '', withTotp = false) =>
    createShare(ownerKey, [sharedItem(item, withTotp)], { oneTime: true, hours: 24, password });

  it('open for the person with the link, and nothing that was sent opens them', async () => {
    const url = new URL(await share());
    expect(url.pathname).toBe('/s');
    const received = await lookAtLink(url.hash);
    const items = await openLink(received, '');
    expect(items).toEqual([
      {
        type: 'login',
        title: 'Example',
        values: { username: 'ada', password: 'shared secret' },
        notes: 'a note',
        customFields: [],
      },
    ]);
    const secret = url.hash.split('.')[1] ?? '';
    expect(secret).toHaveLength(43);
    const sent = calls.map((call) => call.route + call.body).join();
    expect(sent).not.toContain(secret);
    expect(sent).not.toContain('Example');
  });

  it('need the password if there is one', async () => {
    const { hash } = new URL(await share('meadow'));
    const received = await lookAtLink(hash);
    await expect(openLink(received, 'meadows')).rejects.toMatchObject({
      code: 'share_password_wrong',
    });
    expect((await openLink(received, 'meadow'))[0]?.title).toBe('Example');
    expect(calls.map((call) => call.body).join()).not.toContain('meadow');
  });

  it('carry the key for one-time codes only if it is wanted', async () => {
    expect(sharedItem(item, false).values).not.toHaveProperty('totp');
    expect(sharedItem(item, true).values).toHaveProperty('totp');
    expect(JSON.stringify(sharedItem(item, true))).not.toContain(item.content.tagIds[0]);
  });

  it('refuse a link that is not complete before asking the server', async () => {
    const { hash } = new URL(await share());
    const before = calls.length;
    for (const wrong of ['', '#', hash.slice(0, -1), `${hash}A`, hash.split('.')[0] ?? '']) {
      await expect(lookAtLink(wrong)).rejects.toMatchObject({ code: 'no-link' });
    }
    expect(calls).toHaveLength(before);
  });

  it('show their names to the owner only', async () => {
    await share();
    const own = { id: stored.id, info: stored.info } as Parameters<typeof shareTitles>[1];
    expect(await shareTitles(ownerKey, own)).toEqual(['Example']);
    expect(await shareTitles(contactKey, own)).toBeUndefined();
    expect(await shareTitles(ownerKey, { ...own, id: crypto.randomUUID() })).toBeUndefined();
  });
});

describe('emergency access', () => {
  const ENTRY = crypto.randomUUID();
  let own: { publicKey: string; sealedPrivateKey: string };
  beforeAll(async () => {
    const keys = await createContactKeys(contactKey, contact.user.id);
    own = { publicKey: toText(keys.publicKey), sealedPrivateKey: toText(keys.sealedPrivateKey) };
  });
  const setUp = async (vault: ReturnType<typeof fakeVault>) => {
    let sent = '';
    const routes: Parameters<typeof stubServer>[0] = {
      'POST /emergency/contacts/find': () => ({
        json: { userId: contact.user.id, publicKey: own.publicKey },
      }),
      'POST /emergency/contacts': (body) => {
        sent = body;
        return { status: 204 };
      },
    };
    calls = stubServer(routes, vault.routes);
    const candidate = await findContact(' Contact@Test.invalid ');
    const { authenticationKey, wrappingKey } = await passwordKeys(PASSWORD, owner);
    const proof = { proof: { authenticationKey }, wrappingKey };
    await nameContact(owner, ownerKey, candidate, 7, proof);
    const added = addContactRequestSchema.parse(JSON.parse(sent));
    return { routes, candidate, added };
  };

  it('shows both people the same code, and none for a key that is not the own one', async () => {
    const { candidate } = await setUp(fakeVault());
    expect(await ownCode(contact, contactKey, own)).toBe(candidate.code);
    const other = await createContactKeys(ownerKey, owner.user.id);
    const falseKey = { ...own, publicKey: toText(other.publicKey) };
    await expect(ownCode(contact, contactKey, falseKey)).rejects.toMatchObject({
      code: 'false-key',
    });
    expect(await contactFingerprint(contact.user.id, other.publicKey)).not.toBe(candidate.code);
  });

  it('opens the vault for the contact, for reading only', async () => {
    const vault = fakeVault();
    const { routes, added } = await setUp(vault);
    const store = new VaultStore(api, ownerKey, 1);
    await store.load();
    await store.save([{ op: 'put-item', id: item.id, content: { ...item.content, tagIds: [] } }]);
    const entry = { id: added.id, contact: added.contact } as Parameters<typeof contactEmail>[1];
    expect(await contactEmail(ownerKey, entry)).toBe('contact@test.invalid');
    expect(await contactEmail(contactKey, entry)).toBeUndefined();

    const released = {
      ownerId: owner.user.id,
      vaultId: owner.vault.id,
      keyVersion: 1,
      wrappedVaultKey: added.wrappedVaultKey,
    };
    routes[`POST /emergency/owners/${ENTRY}/open`] = () => ({ json: released });
    const changes = vault.routes['GET /vault/changes'];
    routes[`GET /emergency/owners/${ENTRY}/changes`] = () => changes?.('') ?? refuse(500, 'none');
    const open = () => openReleasedVault(contact, contactKey, own.sealedPrivateKey, ENTRY);
    const { store: reader } = await open();
    await reader.load();
    expect(reader.snapshot().items.get(item.id)?.content.values['password']).toBe('shared secret');

    const before = calls.length;
    await reader.save([{ op: 'trash-item', id: item.id }]).catch(() => undefined);
    expect(calls.slice(before).filter(({ route }) => !route.startsWith('GET'))).toEqual([]);

    // The envelope is for one vault. A server cannot pass it off as another.
    released.vaultId = crypto.randomUUID();
    await expect(open()).rejects.toMatchObject({ code: 'damaged-file' });
  });
});

describe('notifications', () => {
  it('have a text for everything the server sends', () => {
    expect(Object.keys(NOTICES).sort()).toEqual([...NOTIFICATION_TYPES].sort());
  });
  it('from this device count, and name nothing', () => {
    const quiet = { stale: false, status: 'ready', refused: null } as unknown as Parameters<
      typeof localNotices
    >[1];
    expect(localNotices(undefined, quiet)).toEqual([]);
    expect(localNotices(undefined, { ...quiet, stale: true })).toHaveLength(1);
  });
});
