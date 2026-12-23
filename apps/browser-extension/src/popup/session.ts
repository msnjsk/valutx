/** Signing in and unlocking. The master password goes from the field to the worker, nowhere else. */
import { type ApiClient, createApiClient } from '@vaultx/api-client';
import type { VaultKey } from '@vaultx/crypto';
import type { Session } from '@vaultx/validation';
import { openVault, type PasswordKeys, passwordKeys } from '@vaultx/vault-client';
import { forgetToken, readLocal, readToken, writeLocal, writeToken } from '../storage';
import { type Handover, HANDOVER_CHANNEL } from '../vault-host';

export function apiFor(server: string, token?: string): ApiClient {
  return createApiClient({
    baseUrl: `${server}/api/v1`,
    token: () => token,
    onSignedOut: () => void forgetToken(),
  });
}

/** Gives the key to the hidden page, which keeps it while the popup is closed. */
async function handOver(server: string, token: string, session: Session, vaultKey: VaultKey) {
  if (!(await chrome.offscreen.hasDocument())) {
    await chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: [chrome.offscreen.Reason.CLIPBOARD],
      justification: 'Empties the clipboard after a while, and keeps the vault open until then.',
    });
  }
  const handover: Handover = {
    vaultKey,
    server,
    token,
    autoLockSeconds: session.autoLockSeconds,
    clipboardClearSeconds: session.clipboardClearSeconds,
    writable: session.vaultStorage !== 'closed',
  };
  const channel = new BroadcastChannel(HANDOVER_CHANNEL);
  await new Promise<void>((resolve) => {
    channel.onmessage = () => resolve();
    channel.postMessage({ handover });
  });
  channel.close();
}

export const keysFor = async (server: string, email: string, password: string) =>
  passwordKeys(password, await apiFor(server).parameters(email));

export async function signIn(
  server: string,
  email: string,
  { authenticationKey, wrappingKey }: PasswordKeys,
  second: { code?: string; trustDevice?: boolean } = {},
): Promise<void> {
  const local = await readLocal();
  const { deviceToken: known } = local;
  const login = await apiFor(server).loginExtension({
    email,
    authenticationKey,
    ...second,
    ...(known ? { deviceToken: known } : {}),
  });
  const { session, sessionToken, deviceToken } = login;
  // Before anything else, so that this device is not lost if the next step fails.
  const isOther = local.email !== email;
  await writeLocal({
    email,
    ...(deviceToken ? { deviceToken } : {}),
    ...(isOther ? { recent: [] } : {}),
  });
  await writeToken(sessionToken);
  await handOver(server, sessionToken, session, await openVault(session, wrappingKey));
}

export async function unlock(server: string, password: string): Promise<void> {
  const token = await readToken();
  const session = await apiFor(server, token).session();
  const { wrappingKey } = await passwordKeys(password, session);
  await handOver(server, token ?? '', session, await openVault(session, wrappingKey));
}

/** The server is told if it can be reached. This browser forgets the session in any case. */
export async function signOut(server: string): Promise<void> {
  const token = await readToken();
  await forgetToken();
  if (token)
    await apiFor(server, token)
      .logout()
      .catch(() => undefined);
}
