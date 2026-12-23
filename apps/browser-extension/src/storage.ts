/**
 * What the extension keeps, and where. Nothing here opens a vault.
 * On the disk: the server, the email address, the ids of recently used logins, and the token that
 * lets the server recognise this browser. In memory, until the browser closes: the session token.
 * Never: passwords, keys, or anything out of the vault.
 */
import { z } from 'zod';

const token = z.string().regex(/^[\w-]{43}$/);
const localSchema = z.object({
  server: z.string().optional().catch(undefined),
  email: z.string().optional().catch(undefined),
  deviceToken: token.optional().catch(undefined),
  recent: z.array(z.uuid()).catch([]),
});
export type Local = z.infer<typeof localSchema>;
const MAX_RECENT = 5;

/** Scripts in websites run with our id, so they must not reach the storage. */
export async function closeStorageToPages(): Promise<void> {
  const accessLevel = 'TRUSTED_CONTEXTS';
  await chrome.storage.local.setAccessLevel({ accessLevel });
  await chrome.storage.session.setAccessLevel({ accessLevel });
}

export const readLocal = async (): Promise<Local> =>
  localSchema.parse(await chrome.storage.local.get(['server', 'email', 'deviceToken', 'recent']));
export async function writeLocal(change: Partial<Local>): Promise<void> {
  await chrome.storage.local.set(change);
}
export async function readToken(): Promise<string | undefined> {
  const { token: value } = await chrome.storage.session.get('token');
  return token.safeParse(value).data;
}
export const writeToken = (value: string) => chrome.storage.session.set({ token: value });
export const forgetToken = () => chrome.storage.session.remove('token');

export async function rememberUse(id: string): Promise<void> {
  const { recent } = await readLocal();
  await writeLocal({
    recent: [id, ...recent.filter((other) => other !== id)].slice(0, MAX_RECENT),
  });
}

/** Another server or another account: nothing of the former one may stay. */
export async function forgetAccount(): Promise<void> {
  await forgetToken();
  await chrome.storage.local.clear();
}

/** The origin, or nothing if the address is not safe to use. */
export function serverAddress(typed: string): string | undefined {
  const text = typed.trim();
  const full = /^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  if (!text || !URL.canParse(full)) return undefined;
  const { protocol, hostname, origin, username, password } = new URL(full);
  if (username || password) return undefined;
  const isLocal = hostname === '127.0.0.1' || hostname === 'localhost';
  return protocol === 'https:' || (protocol === 'http:' && isLocal) ? origin : undefined;
}
/** Permissions are for a host with all its ports. */
export const permissionFor = (server: string) => {
  const { protocol, hostname } = new URL(server);
  return `${protocol}//${hostname}/*`;
};
export const ALL_SITES = ['https://*/*', 'http://*/*'];
