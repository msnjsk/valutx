/**
 * Copies a value and empties the clipboard later. Limits: a clipboard manager may keep its own copy,
 * and a page cannot see whether something else was copied in another program since.
 */
import { LocalError } from '@vaultx/vault-client';

let timer: ReturnType<typeof setTimeout> | undefined;
let pending = false;

/** Browsers allow writing only while the page has the focus, so it may have to wait for that. */
export async function clearClipboard(): Promise<void> {
  if (!pending) return;
  clearTimeout(timer);
  try {
    await navigator.clipboard.writeText('');
    pending = false;
  } catch {
    window.addEventListener('focus', () => void clearClipboard(), { once: true });
  }
}
/** Something else was copied on this page. That must stay. */
function onCopy() {
  pending = false;
  clearTimeout(timer);
}

export async function copySecret(text: string, clearAfterSeconds: number): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    throw new LocalError('no-clipboard');
  }
  pending = true;
  clearTimeout(timer);
  timer = setTimeout(() => void clearClipboard(), clearAfterSeconds * 1000);
  document.addEventListener('copy', onCopy, { once: true });
}
