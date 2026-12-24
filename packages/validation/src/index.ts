import type { ApiErrorBody, LivenessReport, ReadinessReport } from '@vaultx/shared-types';
import { z } from 'zod';

const dependencyStatus = z.enum(['up', 'down']);

export const livenessReportSchema = z.strictObject({
  status: z.literal('ok'),
}) satisfies z.ZodType<LivenessReport>;

export const readinessReportSchema = z.strictObject({
  status: z.enum(['ok', 'degraded']),
  checks: z.strictObject({ database: dependencyStatus, redis: dependencyStatus }),
}) satisfies z.ZodType<ReadinessReport>;

export const apiErrorBodySchema = z.object({
  error: z.object({ code: z.string(), message: z.string(), requestId: z.string() }),
}) satisfies z.ZodType<ApiErrorBody>;

export * from './account.js';
export * from './admin.js';
export * from './advanced-content.js';
export * from './attachment.js';
export * from './breach.js';
export { emailSchema } from './email.js';
export * from './emergency.js';
export * from './item-content.js';
export * from './notification.js';
export * from './share.js';
export * from './vault.js';
