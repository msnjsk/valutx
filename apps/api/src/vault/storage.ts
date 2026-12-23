import { CRYPTO_PROTOCOL_STATUS } from '@vaultx/crypto';
import type { Session } from '@vaultx/validation';
import type { Env } from '../config/env.js';

/**
 * Gate C in docs/security/SECURITY_CHECKLIST.md: no real data before the independent review of the
 * encryption. Not a setting, so that no server can be switched over by accident.
 */
export function vaultStorage(
  env: Pick<Env, 'NODE_ENV'>,
  status: typeof CRYPTO_PROTOCOL_STATUS = CRYPTO_PROTOCOL_STATUS,
): Session['vaultStorage'] {
  if (status === 'v1-reviewed') return 'open';
  return env.NODE_ENV === 'production' ? 'closed' : 'test';
}
