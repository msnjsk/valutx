import { expect, it } from 'vitest';
import { contentSecurityPolicy, serviceWorkerPolicy, workerSecurityPolicy } from './csp';

it('allows scripts only by nonce in production', () => {
  const policy = contentSecurityPolicy('abc', false);
  const scripts = policy.split('; ').find((directive) => directive.startsWith('script-src'));
  expect(scripts).toBe("script-src 'self' 'nonce-abc' 'strict-dynamic'");
  expect(policy).toContain("default-src 'none'");
  expect(policy).toContain("frame-ancestors 'none'");
});

it('allows WebAssembly in the worker only', () => {
  expect(contentSecurityPolicy('abc', false)).not.toContain('wasm');
  expect(contentSecurityPolicy('abc', false)).toContain("worker-src 'self'");
  expect(workerSecurityPolicy).toBe("default-src 'none'; script-src 'wasm-unsafe-eval'");
});

it('lets the service worker reach this server only', () => {
  expect(serviceWorkerPolicy).toBe("default-src 'none'; connect-src 'self'");
});
