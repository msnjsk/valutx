import { expect, it } from 'vitest';
import { strengthOf } from './password-strength';

const email = 'ada.lovelace@test.invalid';
it.each([
  'short',
  'Password1234!',
  'qwertyuiop123',
  'aaaaaaaaaaaaaaaaaaaa',
  'ada.lovelace@test.invalid',
  'VaultX2026!!',
])('refuses %s', (password) => {
  expect(strengthOf(password, email).accepted).toBe(false);
});
it.each(['violet anchor teaspoon glacier', 'q7Vw!x2LpR9#sT'])('accepts %s', (password) => {
  expect(strengthOf(password, email).accepted).toBe(true);
});
