/** Contract of /account/notifications. Types only: the client has the texts. No names, no content. */
import { z } from 'zod';
import { timestamp } from './bytes.js';

export const NOTIFICATION_TYPES = [
  'device.added',
  'password.changed',
  'two_factor.enabled',
  'two_factor.disabled',
  'recovery_key.created',
  'recovery_key.removed',
  'recovery_key.used',
  'share.opened',
  'emergency.named',
  'emergency.unnamed',
  'emergency.requested',
  'emergency.allowed',
  'emergency.refused',
  'emergency.released',
  'emergency.opened',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const notificationsSchema = z.strictObject({
  notifications: z.array(
    z.strictObject({
      id: z.uuid(),
      type: z.string(),
      createdAt: timestamp,
      read: z.boolean(),
    }),
  ),
});
export type Notification = z.infer<typeof notificationsSchema>['notifications'][number];
