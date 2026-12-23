import type { Limit } from '../infrastructure/rate-limiter.js';

const MINUTE = 60;
const HOUR = 60 * MINUTE;

/** docs/security/AUTHENTICATION.md, section 6, explains each number. */
export const LIMITS = {
  parametersByAddress: { name: 'parameters', max: 60, windowSeconds: 15 * MINUTE },
  loginByAddress: { name: 'login-address', max: 30, windowSeconds: 15 * MINUTE },
  /** Known devices count apart, so a stranger cannot lock the owner out. */
  loginByAccount: { name: 'login-account', max: 10, windowSeconds: 15 * MINUTE },
  secondFactor: { name: 'second-factor', max: 5, windowSeconds: 15 * MINUTE },
  proof: { name: 'proof', max: 10, windowSeconds: 15 * MINUTE },
  registerByAddress: { name: 'register-address', max: 10, windowSeconds: HOUR },
  registerByEmail: { name: 'register-email', max: 3, windowSeconds: HOUR },
  linkByAddress: { name: 'link', max: 30, windowSeconds: 15 * MINUTE },
  /** Enough for a vault with 10,000 passwords. */
  breachCheck: { name: 'breach-check', max: 1000, windowSeconds: HOUR },
  shareByAddress: { name: 'share-address', max: 60, windowSeconds: 15 * MINUTE },
  sharePassword: { name: 'share-password', max: 10, windowSeconds: HOUR },
  findContact: { name: 'find-contact', max: 20, windowSeconds: HOUR },
  emergencyRequest: { name: 'emergency-request', max: 3, windowSeconds: 24 * HOUR },
  recoveryByAddress: { name: 'recovery', max: 10, windowSeconds: HOUR },
} as const satisfies Record<string, Limit>;
