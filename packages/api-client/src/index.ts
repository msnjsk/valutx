import type { LivenessReport, ReadinessReport } from '@vaultx/shared-types';
import {
  type AdminAccounts,
  adminAccountsSchema,
  type AdminEvents,
  adminEventsSchema,
  type AdminOverview,
  adminOverviewSchema,
  type Activity,
  activitySchema,
  type addContactRequestSchema,
  type AllPasswordHistory,
  allPasswordHistorySchema,
  type answerRequestSchema,
  type Attachments,
  attachmentsSchema,
  type contactKeyRequestSchema,
  type CreateAttachment,
  type CreateShare,
  type Emergency,
  emergencySchema,
  type FoundContact,
  foundContactSchema,
  type Notification,
  notificationsSchema,
  type openShareRequestSchema,
  type OwnShare,
  type ReleasedVault,
  releasedVaultSchema,
  sharePayloadSchema,
  sharesSchema,
  type ShareState,
  shareStateSchema,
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

type Input<S extends { _zod: { input: unknown } }> = S['_zod']['input'];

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

/** One segment of a file. It may take longer than other requests, and the user can stop it. */
interface Transfer {
  signal: AbortSignal;
  /** Of the bytes that are expected as the answer. */
  length?: number;
}
const TRANSFER_TIMEOUT_MS = 120_000;

export type ApiClient = ReturnType<typeof createApiClient>;

export function createApiClient(options: ApiClientOptions) {
  const { baseUrl, timeoutMs = 10_000, onSignedOut, token } = options;
  const doFetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));

  async function request(method: string, path: string, body?: unknown, transfer?: Transfer) {
    const bearer = token?.();
    const isBinary = body instanceof Uint8Array;
    const response = await doFetch(`${baseUrl}${path}`, {
      method,
      credentials: token ? 'omit' : 'same-origin',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      headers: {
        accept: 'application/json',
        ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
        ...(body === undefined
          ? {}
          : { 'content-type': isBinary ? 'application/octet-stream' : 'application/json' }),
      },
      body:
        body === undefined
          ? null
          : isBinary
            ? (body as Uint8Array<ArrayBuffer>)
            : JSON.stringify(body),
      signal: transfer
        ? AbortSignal.any([transfer.signal, AbortSignal.timeout(TRANSFER_TIMEOUT_MS)])
        : AbortSignal.timeout(timeoutMs),
    });
    if (transfer?.length !== undefined && response.ok) {
      const bytes = new Uint8Array(await response.arrayBuffer());
      return { response, answer: undefined, bytes };
    }
    const answer: unknown =
      response.status === 204 ? undefined : await response.json().catch(() => undefined);
    return { response, answer };
  }

  function failure({
    response,
    answer,
  }: Pick<Awaited<ReturnType<typeof request>>, 'response' | 'answer'>): ApiError {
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

  async function send(
    method: string,
    path: string,
    body?: unknown,
    transfer?: Transfer,
  ): Promise<void> {
    const result = await request(method, path, body, transfer);
    if (!result.response.ok) throw failure(result);
  }

  async function read(path: string, length: number, signal: AbortSignal) {
    const result = await request('GET', path, undefined, { length, signal });
    if (result.bytes?.length === length) return result.bytes;
    throw failure(result);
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
    deleteAccount: (proof: Proof) => send('POST', '/account/delete', proof),
    adminOverview: (): Promise<AdminOverview> =>
      call('GET', '/admin/overview', adminOverviewSchema),
    adminAccounts: (after?: string): Promise<AdminAccounts> =>
      call('GET', `/admin/accounts${after ? `?after=${after}` : ''}`, adminAccountsSchema),
    adminEvents: async (): Promise<AdminEvents['events']> =>
      (await call('GET', '/admin/events', adminEventsSchema)).events,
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
    /** Of all items, after this entry. */
    allPasswordHistory: (after?: string): Promise<AllPasswordHistory> =>
      call('GET', `/vault/history${after ? `?after=${after}` : ''}`, allPasswordHistorySchema),
    /** One entry, or all of them. */
    forgetPasswords: (itemId: string, entry?: string) =>
      send('DELETE', `/vault/items/${itemId}/history${entry ? `/${entry}` : ''}`),

    attachments: (): Promise<Attachments> => call('GET', '/vault/attachments', attachmentsSchema),
    createAttachment: (input: CreateAttachment) => send('POST', '/vault/attachments', input),
    writeSegment: (
      id: string,
      index: number,
      bytes: Uint8Array<ArrayBuffer>,
      signal: AbortSignal,
    ) => send('PUT', `/vault/attachments/${id}/segments/${index}`, bytes, { signal }),
    completeAttachment: (id: string) => send('POST', `/vault/attachments/${id}/complete`),
    readSegment: (id: string, index: number, length: number, signal: AbortSignal) =>
      read(`/vault/attachments/${id}/segments/${index}`, length, signal),
    deleteAttachment: (id: string) => send('DELETE', `/vault/attachments/${id}`),

    shares: async (): Promise<OwnShare[]> => (await call('GET', '/shares', sharesSchema)).shares,
    createShare: (input: CreateShare) => send('POST', '/shares', input),
    revokeShare: (id: string) => send('DELETE', `/shares/${id}`),
    lookAtShare: (id: string, accessToken: string): Promise<ShareState> =>
      call('POST', `/shares/${id}/look`, shareStateSchema, { accessToken }),
    openShare: async (id: string, input: Input<typeof openShareRequestSchema>): Promise<string> =>
      (await call('POST', `/shares/${id}/open`, sharePayloadSchema, input)).payload,

    emergency: (): Promise<Emergency> => call('GET', '/emergency', emergencySchema),
    createContactKey: (input: Input<typeof contactKeyRequestSchema>) =>
      send('PUT', '/emergency/key', input),
    removeContactKey: (proof: Proof) => send('POST', '/emergency/key/remove', proof),
    findContact: (email: string): Promise<FoundContact> =>
      call('POST', '/emergency/contacts/find', foundContactSchema, { email }),
    addContact: (input: Input<typeof addContactRequestSchema>) =>
      send('POST', '/emergency/contacts', input),
    answerContact: (id: string, input: Input<typeof answerRequestSchema>) =>
      send('POST', `/emergency/contacts/${id}/answer`, input),
    removeContact: (id: string) => send('DELETE', `/emergency/contacts/${id}`),
    requestAccess: (id: string) => send('POST', `/emergency/owners/${id}/request`),
    cancelAccess: (id: string) => send('POST', `/emergency/owners/${id}/cancel`),
    openReleased: (id: string): Promise<ReleasedVault> =>
      call('POST', `/emergency/owners/${id}/open`, releasedVaultSchema),
    releasedChanges: (id: string, since: number): Promise<VaultPage> =>
      call('GET', `/emergency/owners/${id}/changes?since=${since}`, vaultPageSchema),
    releasedAttachments: (id: string): Promise<Attachments> =>
      call('GET', `/emergency/owners/${id}/attachments`, attachmentsSchema),
    readReleasedSegment: (
      id: string,
      file: string,
      index: number,
      length: number,
      signal: AbortSignal,
    ) => read(`/emergency/owners/${id}/attachments/${file}/segments/${index}`, length, signal),

    notifications: async (): Promise<Notification[]> =>
      (await call('GET', '/account/notifications', notificationsSchema)).notifications,
    readNotifications: () => send('POST', '/account/notifications/read'),

    /** Takes the first five digits of fingerprints. */
    breachRanges: async (prefixes: string[]): Promise<BreachRange[]> =>
      (await call('POST', '/breaches/ranges', breachRangesSchema, { prefixes })).ranges,
  };
}
