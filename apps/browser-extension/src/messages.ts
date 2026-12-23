import { CRYPTO_PROTOCOL_STATUS } from '@vaultx/crypto';

export interface VaultStatusRequest {
  type: 'vault-status';
}
export interface VaultStatusResponse {
  /** "unavailable" until the crypto package is implemented; later "locked" or "unlocked". */
  vault: 'unavailable';
  protocol: typeof CRYPTO_PROTOCOL_STATUS;
}

type Sender = Pick<chrome.runtime.MessageSender, 'id' | 'tab' | 'origin'>;

/**
 * Only this extension's own pages may talk to the vault. A content script has our id too, but it
 * runs beside untrusted page code, so anything sent from a tab is refused.
 */
export function isTrustedSender(sender: Sender, extensionId: string): boolean {
  return (
    sender.id === extensionId &&
    sender.tab === undefined &&
    sender.origin === `chrome-extension://${extensionId}`
  );
}

/** Returns undefined, which sends no reply, for everything unknown or untrusted. */
export function handleMessage(
  message: unknown,
  sender: Sender,
  extensionId: string,
): VaultStatusResponse | undefined {
  if (!isTrustedSender(sender, extensionId)) return undefined;
  if (typeof message !== 'object' || message === null || !('type' in message)) return undefined;
  if (message.type !== 'vault-status') return undefined;
  return { vault: 'unavailable', protocol: CRYPTO_PROTOCOL_STATUS };
}
