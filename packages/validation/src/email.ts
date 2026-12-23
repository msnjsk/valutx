import { z } from 'zod';

/** Account identifier. Normalised so that the unique index cannot be bypassed by case or padding. */
export const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));
