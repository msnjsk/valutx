/**
 * Runs beside a website, in a world of its own. It never asks for anything and shows nothing in the
 * page, so there is nothing that the page could imitate or cover. It gets one login, at the moment
 * when the user chose it in the popup.
 */
import { findLogin, isOpenlySent, readLogin, type } from './login-form';
import type { FillMessage, FillResult, PageMessage } from './messages';

declare global {
  var vaultxStarted: boolean | undefined;
}

const isMainFrame = window.top === window && window.origin === location.origin;
/** The web app of VaultX, at whatever address. The master password is typed there. */
const isVault = () =>
  document.querySelector('meta[name="application-name"][content="VaultX"]') !== null;

/** After an update of the extension, scripts in open pages have lost their connection. */
const tell = (message: PageMessage) => {
  try {
    void chrome.runtime.sendMessage(message).catch(() => undefined);
  } catch {
    // The page has to be loaded again.
  }
};

function fill({ origin, username, password }: FillMessage): FillResult {
  if (!isMainFrame || location.origin !== origin || isVault()) return 'refused';
  const fields = findLogin(document);
  if (!fields) return 'no-form';
  const target = fields.password ?? fields.username;
  if (target && isOpenlySent(target)) return 'refused';
  if (fields.username && username) type(fields.username, username);
  // Typing can change the page. The field must still be what it was.
  const { password: field } = fields;
  if (!field?.isConnected || field.type !== 'password' || !password) {
    return fields.username && username ? 'username-only' : 'no-form';
  }
  type(field, password);
  return fields.username ? 'filled' : 'password-only';
}

function watch() {
  let form: boolean | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const look = () => {
    timer = undefined;
    const found = findLogin(document, { sure: true }) !== undefined;
    if (found !== form) tell({ type: 'page', form: found });
    form = found;
  };
  look();
  new MutationObserver(() => {
    timer ??= setTimeout(look, 500);
  }).observe(document, { childList: true, subtree: true });

  let last = '';
  const read = () => {
    const login = readLogin(document);
    const text = JSON.stringify(login);
    if (!login || text === last) return;
    last = text;
    tell({ type: 'submitted', ...login });
  };
  // Before the page's own listeners, which may empty the fields. Only what the user does counts.
  const BUTTON =
    'button, input[type="submit"], input[type="button"], input[type="image"], [role="button"]';
  const NOT_SENDING = /show|hide|reveal|toggle|forgot|reset|cancel|close|back/i;
  // A page can press its own button, and the browser then calls the sending genuine.
  const isByUser = () => navigator.userActivation.isActive;
  addEventListener('submit', (event) => event.isTrusted && isByUser() && read(), true);
  addEventListener(
    'click',
    (event) => {
      const [target] = event.composedPath();
      const button = target instanceof Element ? target.closest(BUTTON) : null;
      if (!event.isTrusted || !button) return;
      const label = [button.textContent, button.getAttribute('aria-label'), button.id].join(' ');
      if (!NOT_SENDING.test(label)) read();
    },
    true,
  );
  addEventListener(
    'keydown',
    (event) => {
      const [target] = event.composedPath();
      if (event.isTrusted && event.key === 'Enter' && target instanceof HTMLInputElement) read();
    },
    true,
  );
}

if (!globalThis.vaultxStarted && isMainFrame) {
  globalThis.vaultxStarted = true;
  chrome.runtime.onMessage.addListener((message: FillMessage, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || sender.tab || message.type !== 'fill') return;
    sendResponse(fill(message));
  });
  if (!isVault()) watch();
}
