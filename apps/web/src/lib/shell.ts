/** Keeps the program itself on this device, so that the page opens without the server. */
import { loadWords } from './words';

export const SHELL_CACHE = 'vaultx-shell-1';
export interface StoreMessage {
  assets: string[];
}

/**
 * Only together with an offline copy. During development the files change too often.
 * Answers whether the page will open without the server.
 */
export async function installShell(): Promise<boolean> {
  if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return false;
  try {
    await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
    const { active } = await navigator.serviceWorker.ready;
    // Parts that are otherwise loaded when they are first needed.
    await Promise.all([import('./password-strength'), loadWords()]);
    const assets = performance
      .getEntriesByType('resource')
      .map(({ name }) => new URL(name))
      .filter(({ origin }) => origin === location.origin)
      .map(({ pathname }) => pathname);
    if (!active) return false;
    const { port1, port2 } = new MessageChannel();
    const answer = new Promise<boolean>((resolve) => {
      port1.onmessage = ({ data }) => resolve(data === true);
    });
    active.postMessage({ assets } satisfies StoreMessage, [port2]);
    return await answer;
  } catch {
    // The vault still opens offline while this tab stays open.
    return false;
  }
}

export async function removeShell(): Promise<void> {
  try {
    const all = await navigator.serviceWorker.getRegistrations();
    await Promise.all(all.map((registration) => registration.unregister()));
    await caches.delete(SHELL_CACHE);
  } catch {
    // Nothing secret is in it.
  }
}
