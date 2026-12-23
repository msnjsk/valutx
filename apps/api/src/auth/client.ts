import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';

/** The session that AuthGuard accepted for this request. */
export interface AuthContext {
  sessionId: string;
  deviceId: string;
  userId: string;
  email: string;
  credentialVersion: number;
}
export type AuthenticatedRequest = Request & { auth?: AuthContext };

export const IS_PUBLIC = 'vaultx:public';
/** Every route needs a session unless it says otherwise. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const EXTENSION = 'vaultx:extension';
/** The extension may use this route. Without this mark it is refused, so it cannot change the account. */
export const ExtensionAllowed = () => SetMetadata(EXTENSION, 'allowed');
export const ExtensionOnly = () => SetMetadata(EXTENSION, 'only');

export const Auth = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const { auth } = context.switchToHttp().getRequest<AuthenticatedRequest>();
  if (!auth) throw new Error('Auth used on a public route');
  return auth;
});

export interface ClientInfo {
  ip: string;
  browser: string | null;
  os: string | null;
}
export type ClientType = 'WEB' | 'BROWSER_EXTENSION';
export const deviceName = (
  { browser, os }: Pick<ClientInfo, 'browser' | 'os'>,
  type: ClientType = 'WEB',
) => `${browser ?? 'Browser'}${type === 'WEB' ? '' : ' extension'}${os ? ` on ${os}` : ''}`;

// Order matters: Edge and Opera also call themselves Chrome, and Chrome calls itself Safari.
const BROWSERS: [RegExp, string][] = [
  [/\bEdg(e|A|iOS)?\//, 'Edge'],
  [/\bOPR\//, 'Opera'],
  [/\bSamsungBrowser\//, 'Samsung Internet'],
  [/\b(Firefox|FxiOS)\//, 'Firefox'],
  [/\b(Chrome|CriOS)\//, 'Chrome'],
  [/\bSafari\//, 'Safari'],
];
const SYSTEMS: [RegExp, string][] = [
  [/\bAndroid\b/, 'Android'],
  [/\b(iPhone|iPad)\b/, 'iOS'],
  [/\bWindows\b/, 'Windows'],
  [/\bMac OS X\b/, 'macOS'],
  [/\bCrOS\b/, 'ChromeOS'],
  [/\bLinux\b/, 'Linux'],
];

/** Fixed names only. The raw header is not stored, logged or put into mails. */
export function describeClient(ip: string | undefined, userAgent = ''): ClientInfo {
  const find = (list: [RegExp, string][]) => list.find(([test]) => test.test(userAgent))?.[1];
  return {
    ip: (ip ?? '').replace(/^::ffff:(?=\d+\.)/i, ''),
    browser: find(BROWSERS) ?? null,
    os: find(SYSTEMS) ?? null,
  };
}

export const Client = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const request = context.switchToHttp().getRequest<Request>();
  return describeClient(request.ip, request.headers['user-agent']);
});
