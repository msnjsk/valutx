import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findLogin, isOpenlySent, readLogin, type } from './login-form';

/** jsdom has no layout: everything is visible unless it says otherwise. */
beforeEach(() => {
  Element.prototype.checkVisibility = function () {
    return !this.closest('[hidden], .hidden');
  };
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const { x = '10', w = '200' } = (this as HTMLElement).dataset;
    return new DOMRect(Number(x), 10, Number(w), 30);
  });
});
afterEach(() => vi.restoreAllMocks());

const page = (html: string) => (document.body.innerHTML = html);
const found = (options?: { sure: boolean }) => {
  const fields = findLogin(document, options);
  return fields && [fields.username?.id, fields.password?.id];
};

describe('finding the fields', () => {
  it.each([
    [
      'marked fields',
      '<form><input id="u" autocomplete="username"><input id="p" type="password" autocomplete="current-password"></form>',
      ['u', 'p'],
    ],
    [
      'an email field',
      '<form><input id="x" name="search"><input id="u" type="email"><input id="p" type="password"></form>',
      ['u', 'p'],
    ],
    [
      'fields without a form',
      '<div><input id="u" name="login"><input id="p" type="password"></div>',
      ['u', 'p'],
    ],
    [
      'fields without any hint',
      '<form><input id="u"><input id="p" type="password"></form>',
      ['u', 'p'],
    ],
    [
      'the login beside a sign-up form',
      '<form><input id="n" type="email"><input id="q" type="password" autocomplete="new-password"></form><form><input id="u" type="email"><input id="p" type="password"></form>',
      ['u', 'p'],
    ],
    [
      'a first step with the name only',
      '<form><input id="u" autocomplete="username webauthn"></form>',
      ['u', undefined],
    ],
    [
      'a second step with the password only',
      '<form><input id="u" autocomplete="username" value="ada" readonly><input id="p" type="password"></form>',
      [undefined, 'p'],
    ],
  ])('%s', (_name, html, ids) => {
    page(html);
    expect(found()).toEqual(ids);
  });

  it.each([
    [
      'a sign-up form',
      '<form><input type="email"><input type="password"><input type="password"></form>',
    ],
    [
      'a field for a new password',
      '<form><input type="email"><input type="password" autocomplete="new-password"></form>',
    ],
    ['a search', '<form><input type="text" name="search"></form>'],
    ['a one-time code', '<form><input type="text" autocomplete="one-time-code"></form>'],
    ['a hidden form', '<form class="hidden"><input type="email"><input type="password"></form>'],
    [
      'a transparent form',
      '<form style="opacity:0.01"><input type="email"><input type="password"></form>',
    ],
    [
      'a tiny field',
      '<form><input type="email" data-w="1"><input type="password" data-w="1"></form>',
    ],
    [
      'a field outside the page',
      '<form><input type="email" data-x="-900"><input type="password" data-x="-900"></form>',
    ],
    [
      'a disabled form',
      '<form><input type="email" disabled><input type="password" disabled></form>',
    ],
  ])('leaves out %s', (_name, html) => {
    page(html);
    expect(found()).toBeUndefined();
  });

  it('a hidden password field is not filled along with a visible name', () => {
    page('<form><input id="u" type="email"><input id="p" type="password" class="hidden"></form>');
    expect(found()).toEqual(['u', undefined]);
  });
  it('does not take a newsletter for a login without the user', () => {
    page('<form><input id="u" type="email"></form>');
    expect(found({ sure: true })).toBeUndefined();
  });
  it('looks into open components', () => {
    page('<div id="host"></div>');
    const root = document.getElementById('host')?.attachShadow({ mode: 'open' });
    if (root) root.innerHTML = '<input id="u" type="email"><input id="p" type="password">';
    expect(found()).toEqual(['u', 'p']);
  });
});

describe('reading what was typed', () => {
  it.each([
    [
      'a login',
      '<form><input type="email" value=" ada "><input type="password" value="one"></form>',
      { username: 'ada', password: 'one' },
    ],
    [
      'a first step',
      '<form><input autocomplete="username" value="ada"></form>',
      { username: 'ada', password: '' },
    ],
    [
      'a second step',
      '<form><input type="hidden" autocomplete="username" value="ada"><input type="password" value="one"></form>',
      { username: 'ada', password: 'one' },
    ],
    [
      'a sign-up',
      '<form><input type="email" value="ada"><input type="password" value="one"><input type="password" value="one"></form>',
      { username: 'ada', password: 'one' },
    ],
    [
      'a change, marked',
      '<form><input type="password" value="old" autocomplete="current-password"><input type="password" value="new" autocomplete="new-password"></form>',
      { username: '', password: 'new' },
    ],
    [
      'a change, not marked',
      '<form><input type="password" value="old"><input type="password" value="new"><input type="password" value="new"></form>',
      { username: '', password: 'new' },
    ],
  ])('%s', (_name, html, login) => {
    page(html);
    expect(readLogin(document)).toEqual(login);
  });
  it('nothing without input', () => {
    page('<form><input type="email" value="ada"><input type="password"></form>');
    expect(readLogin(document)).toBeUndefined();
  });
});

describe('typing', () => {
  it('tells the page, also when it guards the value', () => {
    page('<input id="u">');
    const input = document.querySelector('input') as HTMLInputElement;
    const events: string[] = [];
    for (const name of ['input', 'change'])
      document.addEventListener(name, () => events.push(name));
    Object.defineProperty(input, 'value', {
      set: () => undefined,
      get: () => 'guarded',
      configurable: true,
    });
    type(input, 'ada');
    Reflect.deleteProperty(input, 'value');
    expect(input.value).toBe('ada');
    expect(events).toEqual(['input', 'change']);
  });
  it('notices a form that sends without encryption, whatever its fields are called', () => {
    vi.stubGlobal('location', new URL('https://a.test/login'));
    page(
      '<form action="http://a.test/in"><input name="action" value="/"><input id="p" type="password"></form><form action="/in"><input id="q" type="password"></form>',
    );
    const input = (id: string) => document.getElementById(id) as HTMLInputElement;
    expect(isOpenlySent(input('p'))).toBe(true);
    expect(isOpenlySent(input('q'))).toBe(false);
    vi.unstubAllGlobals();
  });
});
