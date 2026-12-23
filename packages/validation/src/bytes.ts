/** Helpers for the contract. Byte strings are base64url without padding. */
import { z } from 'zod';

export const bytes = (length: number) =>
  z
    .string()
    .length(Math.ceil((length * 4) / 3))
    .regex(/^[\w-]+$/);
export const token = bytes(32);
export const uuid = z.uuid().toLowerCase();
/** 32-byte key in an envelope of format version 1. */
export const wrappedKey = bytes(126);
export const timestamp = z.iso.datetime();
/** An envelope of format version 1, suite 1: its first two bytes are 01 01. */
export const envelopeOf = (maxContentBytes: number) =>
  z
    .string()
    .min(100)
    // Padding adds up to 4 KiB, the envelope 94 bytes, base64url a third.
    .max(Math.ceil(((maxContentBytes + 4096 + 94) * 4) / 3))
    .regex(/^AQ[E-H][\w-]+$/);
/** Six digits from an authenticator app, or a second-factor recovery code. */
export const secondFactorCode = z.string().trim().min(6).max(30);
/** Entered again before a sensitive change, even when signed in. */
export const proof = { authenticationKey: bytes(32), code: secondFactorCode.optional() };
