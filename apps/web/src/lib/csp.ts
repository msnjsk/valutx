/**
 * Content Security Policy for every page. Scripts run only with the per-request nonce.
 * Styles allow inline because the positioning library behind menus and tooltips writes style
 * attributes; the images and connections an injected style could abuse are limited to this origin.
 */
export function contentSecurityPolicy(nonce: string, isDevelopment: boolean): string {
  // React's development build uses eval for stack traces.
  const devEval = isDevelopment ? " 'unsafe-eval'" : '';
  return [
    "default-src 'none'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${devEval}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    // Only /kdf-worker.js and /sw.js exist. Their responses carry their own policies.
    "worker-src 'self'",
    "connect-src 'self'",
    "manifest-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/**
 * Only for the key derivation worker, which needs WebAssembly for Argon2id. It cannot connect to
 * anything, so the password cannot leave it except as a message to the page.
 */
export const workerSecurityPolicy = "default-src 'none'; script-src 'wasm-unsafe-eval'";

/** Only for the service worker, which fetches the program from this server. */
export const serviceWorkerPolicy = "default-src 'none'; connect-src 'self'";
