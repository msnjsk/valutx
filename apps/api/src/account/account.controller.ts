import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type Activity,
  changePasswordRequestSchema,
  type Device,
  type Notification,
  enableTwoFactorRequestSchema,
  proofRequestSchema,
  recoveryKeyRequestSchema,
  renameDeviceRequestSchema,
  type Session,
  settingsRequestSchema,
  type TwoFactorSetup,
} from '@vaultx/validation';
import type { Response } from 'express';
import type { z } from 'zod';
import { Auth, type AuthContext, Client, type ClientInfo } from '../auth/client.js';
import { Cookies } from '../auth/cookies.js';
import { SessionService } from '../auth/session.service.js';
import { ApiZodBody, ZodBody } from '../common/zod.js';
import { AccountService } from './account.service.js';

type Proof = z.infer<typeof proofRequestSchema>;

/** Every route needs a session (AuthGuard) and acts on the user of that session only. */
@ApiTags('Account')
@Controller('account')
export class AccountController {
  constructor(
    @Inject(AccountService) private readonly account: AccountService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(Cookies) private readonly cookies: Cookies,
  ) {}

  @Post('password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Change the master password. Ends all other sessions.' })
  @ApiZodBody(changePasswordRequestSchema)
  async changePassword(
    @Auth() auth: AuthContext,
    @ZodBody(changePasswordRequestSchema) body: z.infer<typeof changePasswordRequestSchema>,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Session> {
    this.cookies.setSession(response, await this.account.changePassword(auth, body, client));
    return this.sessions.describe(auth.sessionId);
  }

  @Post('delete')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete the account with its vault. Needs the password and a code.' })
  @ApiZodBody(proofRequestSchema)
  async deleteAccount(
    @Auth() auth: AuthContext,
    @ZodBody(proofRequestSchema) body: Proof,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.account.deleteAccount(auth, body, client);
    this.cookies.clearSession(response);
  }

  @Patch('settings')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Change when the vault locks.' })
  @ApiZodBody(settingsRequestSchema)
  updateSettings(
    @Auth() auth: AuthContext,
    @ZodBody(settingsRequestSchema) body: z.infer<typeof settingsRequestSchema>,
  ): Promise<void> {
    return this.account.updateSettings(auth, body);
  }

  @Post('two-factor/setup')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Create a secret for an authenticator app. Not active yet.' })
  @ApiZodBody(proofRequestSchema)
  startTwoFactor(
    @Auth() auth: AuthContext,
    @ZodBody(proofRequestSchema) body: Proof,
    @Client() client: ClientInfo,
  ): Promise<TwoFactorSetup> {
    return this.account.startTwoFactor(auth, body, client);
  }

  @Post('two-factor/enable')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Confirm the setup with a code. Returns the recovery codes once.' })
  @ApiZodBody(enableTwoFactorRequestSchema)
  async enableTwoFactor(
    @Auth() auth: AuthContext,
    @ZodBody(enableTwoFactorRequestSchema) body: z.infer<typeof enableTwoFactorRequestSchema>,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ codes: string[] }> {
    const { codes, sessionToken } = await this.account.enableTwoFactor(auth, body.code, client);
    this.cookies.setSession(response, sessionToken);
    return { codes };
  }

  @Post('two-factor/disable')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Turn the second factor off. Needs the password and a code.' })
  @ApiZodBody(proofRequestSchema)
  disableTwoFactor(
    @Auth() auth: AuthContext,
    @ZodBody(proofRequestSchema) body: Proof,
    @Client() client: ClientInfo,
  ): Promise<void> {
    return this.account.disableTwoFactor(auth, body, client);
  }

  @Post('two-factor/recovery-codes')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Replace all recovery codes. Returns the new ones once.' })
  @ApiZodBody(proofRequestSchema)
  async newRecoveryCodes(
    @Auth() auth: AuthContext,
    @ZodBody(proofRequestSchema) body: Proof,
    @Client() client: ClientInfo,
  ): Promise<{ codes: string[] }> {
    return { codes: await this.account.newRecoveryCodes(auth, body, client) };
  }

  @Put('recovery-key')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Store the vault key wrapped with a recovery key made by the client.' })
  @ApiZodBody(recoveryKeyRequestSchema)
  setRecoveryKey(
    @Auth() auth: AuthContext,
    @ZodBody(recoveryKeyRequestSchema) body: z.infer<typeof recoveryKeyRequestSchema>,
    @Client() client: ClientInfo,
  ): Promise<void> {
    return this.account.setRecoveryKey(auth, body, client);
  }

  @Post('recovery-key/remove')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove the recovery key.' })
  @ApiZodBody(proofRequestSchema)
  removeRecoveryKey(
    @Auth() auth: AuthContext,
    @ZodBody(proofRequestSchema) body: Proof,
    @Client() client: ClientInfo,
  ): Promise<void> {
    return this.account.removeRecoveryKey(auth, body, client);
  }

  @Get('devices')
  @ApiOperation({ summary: 'Devices that are not revoked, with their open sessions.' })
  async devices(@Auth() auth: AuthContext): Promise<{ devices: Device[] }> {
    return { devices: await this.account.devices(auth) };
  }

  @Patch('devices/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Rename a device.' })
  @ApiZodBody(renameDeviceRequestSchema)
  renameDevice(
    @Auth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @ZodBody(renameDeviceRequestSchema) body: z.infer<typeof renameDeviceRequestSchema>,
    @Client() client: ClientInfo,
  ): Promise<void> {
    return this.account.renameDevice(auth, id, body.name, client);
  }

  @Delete('devices/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Revoke a device and end its sessions.' })
  revokeDevice(
    @Auth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    return this.account.revokeDevice(auth, id, client);
  }

  @Delete('sessions/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'End one session.' })
  endSession(
    @Auth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    return this.account.endSession(auth, id, client);
  }

  @Post('sessions/end-others')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'End all sessions except the current one.' })
  endOtherSessions(@Auth() auth: AuthContext, @Client() client: ClientInfo): Promise<void> {
    return this.account.endOtherSessions(auth, client);
  }

  @Get('activity')
  @ApiOperation({ summary: 'The last 50 security events of the account.' })
  activity(@Auth() auth: AuthContext): Promise<Activity> {
    return this.account.activity(auth);
  }

  @Get('notifications')
  @ApiOperation({ summary: 'The last 50 notifications. Types only, without names.' })
  notifications(@Auth() auth: AuthContext): Promise<{ notifications: Notification[] }> {
    return this.account.notifications(auth);
  }

  @Post('notifications/read')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Mark all notifications as read.' })
  readNotifications(@Auth() auth: AuthContext): Promise<void> {
    return this.account.readNotifications(auth);
  }
}
