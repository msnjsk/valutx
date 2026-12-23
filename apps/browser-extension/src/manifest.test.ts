import { createHash } from 'node:crypto';
import { EXTENSION_ID } from '@vaultx/shared-types';
import { expect, it } from 'vitest';
import manifest from '../public/manifest.json';

/** Every further permission has to be a decision. docs/security/AUTOFILL.md names the reasons. */
it('asks for no more than it needs', () => {
  expect(manifest.permissions).toEqual([
    'activeTab',
    'clipboardWrite',
    'offscreen',
    'scripting',
    'storage',
  ]);
  for (const key of [
    'host_permissions',
    'content_scripts',
    'web_accessible_resources',
    'externally_connectable',
  ]) {
    expect(manifest).not.toHaveProperty(key);
  }
  expect(manifest.content_security_policy.extension_pages).not.toMatch(
    /unsafe-(inline|eval')(?<!wasm-unsafe-eval')/,
  );
});
it('has the id that the server expects', () => {
  const hash = createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest('hex');
  const id = [...hash.slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
  expect(id).toBe(EXTENSION_ID);
});
