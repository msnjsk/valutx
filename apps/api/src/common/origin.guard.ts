import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { EXTENSION } from '../auth/client.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';

const SAFE_METHODS = ['GET', 'HEAD', 'OPTIONS'];

/**
 * CSRF protection beside `SameSite=Strict`: browsers always send Origin with unsafe requests, and a
 * page cannot change it. A missing header is refused as well. The browser extension has an origin of
 * its own and reaches only the routes that are marked for it.
 */
@Injectable()
export class OriginGuard implements CanActivate {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const { method, headers } = context.switchToHttp().getRequest<Request>();
    const mark = this.reflector.get<string | undefined>(EXTENSION, context.getHandler());
    if (headers.origin && this.env.EXTENSION_IDS.includes(headers.origin)) {
      if (mark) return true;
    } else if (mark !== 'only') {
      if (SAFE_METHODS.includes(method) || headers.origin === this.env.WEB_ORIGIN) return true;
    }
    throw new ForbiddenException();
  }
}
