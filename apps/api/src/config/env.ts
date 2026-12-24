import { EXTENSION_ID } from '@vaultx/shared-types';
import { z } from 'zod';

const flag = z.enum(['true', 'false']).transform((value) => value === 'true');
const optional = z
  .string()
  .optional()
  .transform((value) => value || undefined);
const secretKey = z
  .string()
  .regex(/^[0-9a-f]{64}$/i)
  .transform((hex) => new Uint8Array(Buffer.from(hex, 'hex')));

const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];
/** Without HTTPS the session cookie is readable on the network and browsers have no Web Crypto. */
const webOrigin = z.string().refine((value) => {
  if (!URL.canParse(value)) return false;
  const { origin, protocol, hostname } = new URL(value);
  const secure = protocol === 'https:' || (protocol === 'http:' && LOOPBACK.includes(hostname));
  return origin === value && secure;
});

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('production'),
  API_HOST: z.string().min(1).default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'silent']).default('info'),
  /** Number of reverse proxies in front of the API. Zero means X-Forwarded-For is ignored. */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  API_DOCS_ENABLED: flag.default(false),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(120),
  /** The address in the browser: scheme, host and port, without a path. */
  WEB_ORIGIN: webOrigin,
  /** Extensions that may sign in, as their origins. Empty: the one from this repository. */
  EXTENSION_IDS: z
    .string()
    .regex(/^([a-p]{32}(,[a-p]{32})*)?$/)
    .default('')
    .transform((ids) => (ids || EXTENSION_ID).split(',').map((id) => `chrome-extension://${id}`)),
  REGISTRATION_ENABLED: flag.default(true),
  /** Lets users ask Pwned Passwords. Off: the API opens no connection to it. */
  BREACH_CHECK_ENABLED: flag.default(false),
  /** Where to connect, if a relay stands between. */
  BREACH_CHECK_CONNECT_HOST: optional,
  /** Folder for encrypted files. Must be outside of anything that a web server delivers. */
  ATTACHMENTS_DIR: z.string().min(1).default('./.dev-files'),
  /** All encrypted records of one vault together, with the old passwords. */
  VAULT_QUOTA_MB: z.coerce.number().int().min(1).max(10_000).default(100),
  /** Largest encrypted file, and all files of one account together. */
  ATTACHMENT_MAX_MB: z.coerce.number().int().min(1).max(1024).default(50),
  ATTACHMENT_QUOTA_MB: z.coerce.number().int().min(0).max(1_000_000).default(1024),
  /** Keys the decoy salts and the names of rate limit counters. */
  AUTH_SECRET: secretKey,
  TOTP_ENCRYPTION_KEY: secretKey,
  SMTP_HOST: optional,
  /** Where to connect, if a relay stands between. The certificate must still match SMTP_HOST. */
  SMTP_CONNECT_HOST: optional,
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_USER: optional,
  SMTP_PASSWORD: optional,
  MAIL_FROM: optional,
});

export type Env = z.infer<typeof envSchema>;

/** Throws an error naming the invalid variables but never their values, which may be secrets. */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (result.success) return result.data;
  const names = [...new Set(result.error.issues.map((issue) => issue.path.join('.')))];
  throw new Error(`Invalid or missing environment variables: ${names.join(', ')}`);
}
