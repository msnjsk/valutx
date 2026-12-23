import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiException } from '../common/api.exception.js';
import { type AuthenticatedRequest, type ClientType, EXTENSION, IS_PUBLIC } from './client.js';
import { Cookies } from './cookies.js';
import { SessionService } from './session.service.js';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(Cookies) private readonly cookies: Cookies,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC, targets)) return true;
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    // The two ways do not mix: the extension has no cookies, and a page cannot send this header.
    const { authorization, origin } = request.headers;
    const isExtension = authorization !== undefined || origin?.startsWith('chrome-extension:');
    if (isExtension && !this.reflector.get(EXTENSION, context.getHandler())) {
      throw new ForbiddenException();
    }
    const type: ClientType = isExtension ? 'BROWSER_EXTENSION' : 'WEB';
    const token = isExtension
      ? /^Bearer ([\w-]{43})$/.exec(authorization ?? '')?.[1]
      : this.cookies.session(request);
    const auth = token ? await this.sessions.authenticate(token, type) : null;
    if (!auth) throw new ApiException('not_signed_in');
    request.auth = auth;
    return true;
  }
}
