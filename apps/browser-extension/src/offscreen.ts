/** The hidden page that holds the open vault. It exists only while the vault is unlocked. */
import { isExtensionPage, type LockedNotice, vaultRequestSchema } from './messages';
import { type Handover, HANDOVER_CHANNEL, VaultHost } from './vault-host';

/** This page never has the focus, so the modern interface is not available to it. */
function clearClipboard() {
  const onCopy = (event: ClipboardEvent) => {
    event.preventDefault();
    event.clipboardData?.setData('text/plain', '');
  };
  document.addEventListener('copy', onCopy, { once: true });
  document.execCommand('copy');
  document.removeEventListener('copy', onCopy);
}

const host = new VaultHost({
  clearClipboard,
  onLocked: (signedOut) => {
    const notice: LockedNotice = { to: 'extension', type: 'locked', signedOut };
    // Closing the page releases its memory. The browser may do it before the message is answered.
    void chrome.runtime
      .sendMessage(notice)
      .catch(() => undefined)
      .finally(() => window.close());
  },
});
setInterval(() => host.lockIfIdle(), 10_000);

/** Unlike extension messages, which are JSON, a channel can carry a key that cannot be exported. */
const channel = new BroadcastChannel(HANDOVER_CHANNEL);
channel.onmessage = ({ data }: MessageEvent<{ handover?: Handover }>) => {
  if (!data.handover) return;
  void host.start(data.handover).finally(() => channel.postMessage({ taken: true }));
};

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  if (!isExtensionPage(sender, chrome.runtime.id)) return undefined;
  if (typeof message !== 'object' || message === null || !('to' in message)) return undefined;
  if (message.to !== 'vault' || !('request' in message)) return undefined;
  const request = vaultRequestSchema.safeParse(message.request);
  if (!request.success) return undefined;
  void host.handle(request.data).then(sendResponse);
  return true;
});
