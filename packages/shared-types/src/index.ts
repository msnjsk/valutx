/**
 * Vault item categories. The category lives inside the encrypted payload; the server never
 * learns it, so this must not appear in any API request or response type.
 */
export const VAULT_ITEM_TYPES = [
  'login',
  'secure-note',
  'card',
  'identity',
  'wifi',
  'api-credential',
  'software-license',
] as const;
export type VaultItemType = (typeof VAULT_ITEM_TYPES)[number];

export type DependencyStatus = 'up' | 'down';

export interface LivenessReport {
  status: 'ok';
}

export interface ReadinessReport {
  status: 'ok' | 'degraded';
  version: string;
  checks: { database: DependencyStatus; redis: DependencyStatus };
}

/** Every non-2xx API response has this shape, except readiness, which returns its own report. */
export interface ApiErrorBody {
  error: { code: string; message: string; requestId: string };
}

/** Follows from the public `key` in the manifest, so it is the same on every computer. */
export const EXTENSION_ID = 'mlkgmepfnopgkbgclpihnhkidbkfpmbl';
