import { Controller, Get, Inject, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AdminAccounts, AdminEvents, AdminOverview } from '@vaultx/validation';
import { Auth, type AuthContext, Client, type ClientInfo } from '../auth/client.js';
import { AdminGuard } from './admin.guard.js';
import { AdminService } from './admin.service.js';

/** Reads only. There is no route that opens, changes or hands out a vault, not even encrypted. */
@ApiTags('Administration')
@Controller('admin')
@UseGuards(AdminGuard)
export class AdminController {
  constructor(@Inject(AdminService) private readonly admin: AdminService) {}

  @Get('overview')
  @ApiOperation({ summary: 'Health, space, settings and numbers of the last 24 hours.' })
  overview(): Promise<AdminOverview> {
    return this.admin.overview();
  }

  @Get('accounts')
  @ApiOperation({ summary: 'Metadata of the accounts, newest first. Is written to the log.' })
  accounts(
    @Auth() auth: AuthContext,
    @Client() client: ClientInfo,
    @Query('after', new ParseUUIDPipe({ optional: true })) after?: string,
  ): Promise<AdminAccounts> {
    return this.admin.accounts(auth, client, after);
  }

  @Get('events')
  @ApiOperation({ summary: 'The last 100 security events of all accounts. Is written to the log.' })
  events(@Auth() auth: AuthContext, @Client() client: ClientInfo): Promise<AdminEvents> {
    return this.admin.events(auth, client);
  }
}
