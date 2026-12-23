import type { CookieOptions, Request, Response } from 'express';
import { Inject, Injectable } from '@nestjs/common';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { SESSION_LIFETIME_MS } from './session.service.js';

const DEVICE_COOKIE_MS = 365 * 24 * 60 * 60 * 1000;

@Injectable()
export class Cookies {
  private readonly secure: boolean;
  private readonly prefix: string;

  constructor(@Inject(ENV) env: Env) {
    // Plain HTTP is possible on a loopback address only; config/env.ts refuses anything else.
    this.secure = env.WEB_ORIGIN.startsWith('https:');
    // With __Host- the browser refuses a cookie that another subdomain tries to plant.
    this.prefix = this.secure ? '__Host-' : '';
  }

  session = (request: Request) => this.read(request, 'vaultx_session');
  device = (request: Request) => this.read(request, 'vaultx_device');

  setSession(response: Response, token: string): void {
    this.write(response, 'vaultx_session', token, SESSION_LIFETIME_MS);
  }

  setDevice(response: Response, token: string): void {
    this.write(response, 'vaultx_device', token, DEVICE_COOKIE_MS);
  }

  clearSession(response: Response): void {
    response.clearCookie(`${this.prefix}vaultx_session`, this.options());
  }

  private read(request: Request, name: string): string | undefined {
    const value: unknown = (request.cookies as Record<string, unknown>)[`${this.prefix}${name}`];
    return typeof value === 'string' && /^[\w-]{43}$/.test(value) ? value : undefined;
  }

  private write(response: Response, name: string, token: string, maxAge: number): void {
    response.cookie(`${this.prefix}${name}`, token, { ...this.options(), maxAge });
  }

  private options(): CookieOptions {
    return { httpOnly: true, secure: this.secure, sameSite: 'strict', path: '/' };
  }
}
