import { Controller, Get, HttpCode, HttpStatus, Inject, Post, Req, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  emailRequestSchema,
  finishRecoveryRequestSchema,
  type KdfParameters,
  loginRequestSchema,
  type RecoveryTicket,
  registerRequestSchema,
  registrationTokenSchema,
  type Session,
  startRecoveryRequestSchema,
} from '@vaultx/validation';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import { ApiZodBody, ZodBody } from '../common/zod.js';
import { PrismaService } from '../infrastructure/prisma.service.js';
import { audit } from './audit.js';
import { AuthService } from './auth.service.js';
import { Auth, type AuthContext, Client, type ClientInfo, Public } from './client.js';
import { Cookies } from './cookies.js';
import { type OpenedSession, SessionService } from './session.service.js';

@ApiTags('Sign-in')
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(Cookies) private readonly cookies: Cookies,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  @Public()
  @Post('register/start')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Send a confirmation link. Never tells whether an account exists.' })
  @ApiZodBody(emailRequestSchema)
  async startRegistration(
    @ZodBody(emailRequestSchema) body: z.infer<typeof emailRequestSchema>,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.auth.startRegistration(body.email, client);
  }

  @Public()
  @Post('register/check')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'The address that a confirmation link belongs to.' })
  @ApiZodBody(registrationTokenSchema)
  async checkRegistration(
    @ZodBody(registrationTokenSchema) body: z.infer<typeof registrationTokenSchema>,
    @Client() client: ClientInfo,
  ): Promise<{ email: string }> {
    return { email: await this.auth.registrationEmail(body.token, client) };
  }

  @Public()
  @Post('register/finish')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create the account with keys made by the client, and sign in.' })
  @ApiZodBody(registerRequestSchema)
  async finishRegistration(
    @ZodBody(registerRequestSchema) body: z.infer<typeof registerRequestSchema>,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Session> {
    return this.signedIn(await this.auth.finishRegistration(body, client), response);
  }

  @Public()
  @Post('parameters')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Salt and key derivation profile. Answers for unknown addresses too.' })
  @ApiZodBody(emailRequestSchema)
  parameters(
    @ZodBody(emailRequestSchema) body: z.infer<typeof emailRequestSchema>,
    @Client() client: ClientInfo,
  ): Promise<KdfParameters> {
    return this.auth.parameters(body.email, client);
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Sign in with the authentication key and, if set up, a code.' })
  @ApiZodBody(loginRequestSchema)
  async login(
    @ZodBody(loginRequestSchema) body: z.infer<typeof loginRequestSchema>,
    @Client() client: ClientInfo,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Session> {
    const opened = await this.auth.login(body, this.cookies.device(request), client);
    return this.signedIn(opened, response);
  }

  @Get('session')
  @ApiOperation({ summary: 'The current session and what the client needs to unlock the vault.' })
  session(@Auth() auth: AuthContext): Promise<Session> {
    return this.sessions.describe(auth.sessionId);
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'End the current session.' })
  async logout(
    @Auth() auth: AuthContext,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.sessions.end(auth.userId, auth.sessionId);
    const { userId, deviceId } = auth;
    await audit(this.prisma, 'session.ended', { userId, deviceId, ip: client.ip });
    this.cookies.clearSession(response);
  }

  @Public()
  @Post('recovery/start')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get the vault key wrapped for the recovery key.' })
  @ApiZodBody(startRecoveryRequestSchema)
  startRecovery(
    @ZodBody(startRecoveryRequestSchema) body: z.infer<typeof startRecoveryRequestSchema>,
    @Client() client: ClientInfo,
  ): Promise<RecoveryTicket> {
    return this.auth.startRecovery(body, client);
  }

  @Public()
  @Post('recovery/finish')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Set a new master password. Ends all sessions.' })
  @ApiZodBody(finishRecoveryRequestSchema)
  async finishRecovery(
    @ZodBody(finishRecoveryRequestSchema) body: z.infer<typeof finishRecoveryRequestSchema>,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.auth.finishRecovery(body, client);
  }

  private signedIn(opened: OpenedSession, response: Response): Promise<Session> {
    this.cookies.setSession(response, opened.sessionToken);
    if (opened.deviceToken) this.cookies.setDevice(response, opened.deviceToken);
    return this.sessions.describe(opened.sessionId);
  }
}
