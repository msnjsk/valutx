import type { ApiErrorBody, LivenessReport, ReadinessReport } from '@vaultx/shared-types';
import { z } from 'zod';

const dependencyStatus = z.enum(['up', 'down']);

export const livenessReportSchema = z.strictObject({
  status: z.literal('ok'),
}) satisfies z.ZodType<LivenessReport>;

export const readinessReportSchema = z.strictObject({
  status: z.enum(['ok', 'degraded']),
  version: z.string(),
  checks: z.strictObject({ database: dependencyStatus, redis: dependencyStatus }),
}) satisfies z.ZodType<ReadinessReport>;

export const apiErrorBodySchema = z.object({
  error: z.object({ code: z.string(), message: z.string(), requestId: z.string() }),
}) satisfies z.ZodType<ApiErrorBody>;

/** Account identifier. Normalised so that the unique index cannot be bypassed by case or padding. */
export const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));
