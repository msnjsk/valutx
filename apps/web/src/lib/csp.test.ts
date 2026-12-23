import { expect, it } from 'vitest';
import { contentSecurityPolicy } from './csp';

it('allows scripts only by nonce in production', () => {
  const policy = contentSecurityPolicy('abc', false);
  const scripts = policy.split('; ').find((directive) => directive.startsWith('script-src'));
  expect(scripts).toBe("script-src 'self' 'nonce-abc' 'strict-dynamic'");
  expect(policy).toContain("default-src 'none'");
  expect(policy).toContain("frame-ancestors 'none'");
});
