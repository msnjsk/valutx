import type { LivenessReport, ReadinessReport } from '@vaultx/shared-types';
import {
  apiErrorBodySchema,
  livenessReportSchema,
  readinessReportSchema,
} from '@vaultx/validation';

/** Carries the server's error code. Never carries the request body, which may hold ciphertext. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface ResponseSchema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}

export interface ApiClientOptions {
  /** For example "/api/v1". Same-origin is expected so that cookies stay SameSite=Strict. */
  baseUrl: string;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
}

export interface ApiClient {
  liveness(): Promise<LivenessReport>;
  /** Resolves for "degraded" too, which the server sends with status 503. */
  readiness(): Promise<ReadinessReport>;
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  const { baseUrl, timeoutMs = 10_000 } = options;
  const doFetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));

  async function get<T>(path: string, schema: ResponseSchema<T>, accept: number[]): Promise<T> {
    const response = await doFetch(`${baseUrl}${path}`, {
      credentials: 'same-origin',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body: unknown = await response.json().catch(() => undefined);

    if (accept.includes(response.status)) {
      const parsed = schema.safeParse(body);
      if (parsed.success) return parsed.data;
    }
    const failure = apiErrorBodySchema.safeParse(body);
    if (!response.ok && failure.success) {
      const { code, message, requestId } = failure.data.error;
      throw new ApiError(response.status, code, message, requestId);
    }
    throw new ApiError(
      response.status,
      'invalid_response',
      'The server sent an unexpected response.',
    );
  }

  return {
    liveness: () => get('/health/live', livenessReportSchema, [200]),
    readiness: () => get('/health/ready', readinessReportSchema, [200, 503]),
  };
}
