/** Finds login fields in a page. Only looks at the page; it knows nothing about the vault. */

export interface LoginFields {
  username: HTMLInputElement | undefined;
  password: HTMLInputElement | undefined;
}

const USER = /user|login|log-in|signin|sign-in|account|identifier|customer|member|e-?mail/i;
const NOT_USER = /search|query|coupon|captcha|otp|one-?time|newsletter|subscribe|code\b/i;

/** Also inside open shadow roots, which many login components use. */
function* inputsIn(root: Document | ShadowRoot | Element): Generator<HTMLInputElement> {
  for (const element of root.querySelectorAll('*')) {
    if (element instanceof HTMLInputElement) yield element;
    if (element.shadowRoot) yield* inputsIn(element.shadowRoot);
  }
}

/** Nothing is typed into a field that the user cannot see. */
export function isVisible(input: HTMLElement): boolean {
  if (!input.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
  const { width, height, right, bottom } = input.getBoundingClientRect();
  if (width < 8 || height < 8 || right + scrollX <= 0 || bottom + scrollY <= 0) return false;
  let opacity = 1;
  for (let at: Element | null = input; at; at = at.parentElement) {
    opacity *= Number(getComputedStyle(at).opacity || 1);
  }
  return opacity > 0.1;
}
const isUsable = (input: HTMLInputElement) =>
  !input.disabled && !input.readOnly && isVisible(input);

const hints = (input: HTMLInputElement) => input.autocomplete.toLowerCase().split(/\s+/);
const has = (input: HTMLInputElement, hint: string) => hints(input).includes(hint);
const words = (input: HTMLInputElement) =>
  [input.name, input.id, input.placeholder, input.getAttribute('aria-label')].join(' ');
const canBeName = (input: HTMLInputElement) =>
  ['text', 'email', 'tel'].includes(input.type) &&
  !has(input, 'one-time-code') &&
  (has(input, 'username') || !NOT_USER.test(words(input)));

function rate(input: HTMLInputElement): number {
  if (has(input, 'username')) return 3;
  if (has(input, 'email') || input.type === 'email') return 2;
  return USER.test(words(input)) ? 1 : 0;
}
/** The best field, and among equals the last one before the password. */
const best = (inputs: HTMLInputElement[]) =>
  inputs.reduce<HTMLInputElement | undefined>(
    (found, input) => (!found || rate(input) >= rate(found) ? input : found),
    undefined,
  );

function nameFor(password: HTMLInputElement, inputs: HTMLInputElement[]) {
  const before = inputs.slice(0, inputs.indexOf(password));
  return best(before.filter((input) => input.form === password.form && canBeName(input)));
}

/**
 * The fields to fill. A field for a new password is never one of them. `sure` leaves out fields that
 * could also belong to something else, like an email field alone. It is for guesses without the user.
 */
export function findLogin(root: Document, { sure = false } = {}): LoginFields | undefined {
  const inputs = [...inputsIn(root)].filter(isUsable);
  const passwords = inputs.filter(
    (input) =>
      input.type === 'password' && !has(input, 'new-password') && !has(input, 'one-time-code'),
  );
  const password =
    passwords.find((input) => has(input, 'current-password')) ??
    // Two in one form without a hint: a new password and its repetition.
    passwords.find((input) => passwords.filter(({ form }) => form === input.form).length === 1);
  if (password) return { password, username: nameFor(password, inputs) };
  if (inputs.some(({ type }) => type === 'password')) return undefined;
  const names = inputs.filter(canBeName).filter((input) => rate(input) >= (sure ? 3 : 1));
  const username = best(names);
  return username && { username, password: undefined };
}

/** What the user typed, at the moment of sending. */
export function readLogin(root: Document): { username: string; password: string } | undefined {
  const all = [...inputsIn(root)];
  const filled = all.filter(
    (input) => input.type === 'password' && input.value && isVisible(input),
  );
  const [first] = filled;
  if (first) {
    const group = filled.filter(({ form }) => form === first.form);
    const fresh = group.find((input) => has(input, 'new-password'));
    const repeated = group.find((input, at) =>
      group.slice(0, at).some(({ value }) => value === input.value),
    );
    const password = fresh ?? repeated ?? first;
    // A second step often repeats the name in a hidden or fixed field.
    const inForm = all.filter(({ form, value }) => form === first.form && value);
    const name =
      inForm.find((input) => has(input, 'username')) ??
      nameFor(
        first,
        all.filter((input) => input === first || isVisible(input)),
      );
    return { username: name?.value.trim() ?? '', password: password.value };
  }
  if (all.some((input) => input.type === 'password' && isVisible(input))) return undefined;
  const name = findLogin(root)?.username;
  return name?.value ? { username: name.value.trim(), password: '' } : undefined;
}

/** Like typing: pages with their own state listen to these events. */
export function type(input: HTMLInputElement, text: string): void {
  input.focus();
  const { set } = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value') ?? {};
  set?.call(input, text);
  for (const name of ['input', 'change']) {
    input.dispatchEvent(new Event(name, { bubbles: true, composed: true }));
  }
}

/** The form would send what is typed over an open connection. */
export function isOpenlySent(input: HTMLInputElement): boolean {
  // Not form.action: a field with the name "action" would stand in for it.
  const action = input.form && HTMLFormElement.prototype.getAttribute.call(input.form, 'action');
  if (!action || location.protocol !== 'https:') return false;
  return URL.canParse(action, location.href) && new URL(action, location.href).protocol === 'http:';
}
