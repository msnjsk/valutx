import type { LivenessReport, ReadinessReport } from '@vaultx/shared-types';
import {
  type Activity,
  activitySchema,
  apiErrorBodySchema,
  type BreachRange,
  breachRangesSchema,
  type Credentials,
  type Device,
  devicesSchema,
  type ExtensionLogin,
  extensionLoginSchema,
  type KdfParameters,
  type PasswordHistory,
  passwordHistorySchema,
  kdfParametersSchema,
  livenessReportSchema,
  readinessReportSchema,
  recoveryCodesSchema,
  type RecoveryTicket,
  recoveryTicketSchema,
  registrationEmailSchema,
  type Session,
  sessionSchema,
  type Settings,
  type TwoFactorSetup,
  twoFactorSetupSchema,
  type VaultChange,
  type VaultPage,
  vaultPageSchema,
  vaultRevisionSchema,
} from '@vaultx/validation';

/** Carries the server's error code. Never carries the request body, which may hold ciphertext. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly requestId?: string,
    readonly retryAfterSeconds?: number,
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
  /** The session has ended: expired, revoked, or signed out elsewhere. */
  onSignedOut?: () => void;
  /** For clients without cookies: the session token. Cookies are then never sent. */
  token?: () => string | undefined;
}

/** The password proven again, and a code if the account has a second factor. */
export interface Proof {
  authenticationKey: string;
  code?: string | undefined;
}

export type ApiClient = ReturnType<typeof createApiClient>;

export function createApiClient(options: ApiClientOptions) {
  const { baseUrl, timeoutMs = 10_000, onSignedOut, token } = options;
  const doFetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));

  async function request(method: string, path: string, body?: unknown) {
    const bearer = token?.();
    const response = await doFetch(`${baseUrl}${path}`, {
      method,
      credentials: token ? 'omit' : 'same-origin',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      headers: {
        accept: 'application/json',
        ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? null : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const answer: unknown =
      response.status === 204 ? undefined : await response.json().catch(() => undefined);
    return { response, answer };
  }

  function failure({ response, answer }: Awaited<ReturnType<typeof request>>): ApiError {
    const parsed = apiErrorBodySchema.safeParse(answer);
    if (response.ok || !parsed.success) {
      const text = 'The server sent an unexpected response.';
      return new ApiError(response.status, 'invalid_response', text);
    }
    const { code, message, requestId } = parsed.data.error;
    if (code === 'not_signed_in') onSignedOut?.();
    const wait = Number(response.headers.get('retry-after')) || undefined;
    return new ApiError(response.status, code, message, requestId, wait);
  }

  /** For answers with content. Everything is checked against the contract. */
  async function call<T>(
    method: string,
    path: string,
    schema: ResponseSchema<T>,
    body?: unknown,
    accept: (status: number) => boolean = (status) => status >= 200 && status < 300,
  ): Promise<T> {
    const result = await request(method, path, body);
    if (accept(result.response.status)) {
      const parsed = schema.safeParse(result.answer);
      if (parsed.success) return parsed.data;
    }
    throw failure(result);
  }

  async function send(method: string, path: string, body?: unknown): Promise<void> {
    const result = await request(method, path, body);
    if (!result.response.ok) throw failure(result);
  }

  return {
    liveness: (): Promise<LivenessReport> => call('GET', '/health/live', livenessReportSchema),
    /** Resolves for "degraded" too, which the server sends with status 503. */
    readiness: (): Promise<ReadinessReport> =>
      call('GET', '/health/ready', readinessReportSchema, undefined, (status) =>
        [200, 503].includes(status),
      ),

    startRegistration: (email: string) => send('POST', '/auth/register/start', { email }),
    checkRegistration: async (token: string): Promise<string> =>
      (await call('POST', '/auth/register/check', registrationEmailSchema, { token })).email,
    finishRegistration: (input: {
      token: string;
      userId: string;
      vaultId: string;
      credentials: Credentials;
    }): Promise<Session> => call('POST', '/auth/register/finish', sessionSchema, input),
    parameters: (email: string): Promise<KdfParameters> =>
      call('POST', '/auth/parameters', kdfParametersSchema, { email }),
    login: (input: Proof & { email: string; trustDevice?: boolean }): Promise<Session> =>
      call('POST', '/auth/login', sessionSchema, input),
    loginExtension: (
      input: Proof & { email: string; trustDevice?: boolean; deviceToken?: string },
    ): Promise<ExtensionLogin> =>
      call('POST', '/auth/extension/login', extensionLoginSchema, input),
    session: (): Promise<Session> => call('GET', '/auth/session', sessionSchema),
    logout: () => send('POST', '/auth/logout'),
    startRecovery: (input: {
      email: string;
      recoveryAuthenticationKey: string;
      code?: string | undefined;
    }): Promise<RecoveryTicket> =>
      call('POST', '/auth/recovery/start', recoveryTicketSchema, input),
    finishRecovery: (input: { ticket: string; credentials: Credentials }) =>
      send('POST', '/auth/recovery/finish', input),

    changePassword: (input: Proof & { credentials: Credentials }): Promise<Session> =>
      call('POST', '/account/password', sessionSchema, input),
    updateSettings: (input: Settings) => send('PATCH', '/account/settings', input),
    startTwoFactor: (proof: Proof): Promise<TwoFactorSetup> =>
      call('POST', '/account/two-factor/setup', twoFactorSetupSchema, proof),
    enableTwoFactor: async (code: string): Promise<string[]> =>
      (await call('POST', '/account/two-factor/enable', recoveryCodesSchema, { code })).codes,
    disableTwoFactor: (proof: Proof) => send('POST', '/account/two-factor/disable', proof),
    newRecoveryCodes: async (proof: Proof): Promise<string[]> =>
      (await call('POST', '/account/two-factor/recovery-codes', recoveryCodesSchema, proof)).codes,
    setRecoveryKey: (
      input: Proof & { recoveryAuthenticationKey: string; wrappedVaultKey: string },
    ) => send('PUT', '/account/recovery-key', input),
    removeRecoveryKey: (proof: Proof) => send('POST', '/account/recovery-key/remove', proof),
    devices: async (): Promise<Device[]> =>
      (await call('GET', '/account/devices', devicesSchema)).devices,
    renameDevice: (id: string, name: string) => send('PATCH', `/account/devices/${id}`, { name }),
    revokeDevice: (id: string) => send('DELETE', `/account/devices/${id}`),
    endSession: (id: string) => send('DELETE', `/account/sessions/${id}`),
    endOtherSessions: () => send('POST', '/account/sessions/end-others'),
    activity: async (): Promise<Activity['events']> =>
      (await call('GET', '/account/activity', activitySchema)).events,

    /** Encrypted records that changed after this revision. */
    vaultChanges: (since: number): Promise<VaultPage> =>
      call('GET', `/vault/changes?since=${since}`, vaultPageSchema),
    changeVault: (input: {
      keyVersion: number;
      changes: VaultChange[];
    }): Promise<{ revision: number }> => call('POST', '/vault/changes', vaultRevisionSchema, input),
    passwordHistory: async (itemId: string): Promise<PasswordHistory['entries']> =>
      (await call('GET', `/vault/items/${itemId}/history`, passwordHistorySchema)).entries,
    /** One entry, or all of them. */
    forgetPasswords: (itemId: string, entry?: string) =>
      send('DELETE', `/vault/items/${itemId}/history${entry ? `/${entry}` : ''}`),

    /** Takes the first five digits of fingerprints. */
    breachRanges: async (prefixes: string[]): Promise<BreachRange[]> =>
      (await call('POST', '/breaches/ranges', breachRangesSchema, { prefixes })).ranges,
  };
}
