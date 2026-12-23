/** Contract of /breaches. Carries parts of fingerprints, never a password or a whole fingerprint. */
import { z } from 'zod';

/** The first five hexadecimal digits of a SHA-1. A longer value is refused, so none can slip in. */
const prefix = z.string().regex(/^[0-9A-F]{5}$/);
/** One answer is about 80 kB for each. */
export const MAX_BREACH_PREFIXES = 10;

export const breachRequestSchema = z.strictObject({
  prefixes: z.array(prefix).min(1).max(MAX_BREACH_PREFIXES),
});
/** The other 35 digits, and how often the password was found. Entries with 0 are padding. */
export const BREACH_ENTRY = /^[0-9A-F]{35}:\d{1,12}$/;
export const breachRangesSchema = z.strictObject({
  ranges: z
    .array(z.strictObject({ prefix, entries: z.array(z.string().regex(BREACH_ENTRY)).max(5000) }))
    .max(MAX_BREACH_PREFIXES),
});
export type BreachRange = z.infer<typeof breachRangesSchema>['ranges'][number];
