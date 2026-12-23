import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import {
  type AllPasswordHistory,
  type PasswordHistory,
  vaultChangesRequestSchema,
  type VaultPage,
} from '@vaultx/validation';
import type { z } from 'zod';
import { Auth, type AuthContext, ExtensionAllowed } from '../auth/client.js';
import { ApiZodBody, ZodBody } from '../common/zod.js';
import { VaultService } from './vault.service.js';

/** Accepts and returns envelopes only. Acts on the vault of the session's user, never on another. */
@ApiTags('Vault')
@Controller('vault')
export class VaultController {
  constructor(@Inject(VaultService) private readonly vault: VaultService) {}

  @ExtensionAllowed()
  @Get('changes')
  @ApiOperation({ summary: 'Encrypted records that changed after a revision, in pages.' })
  @ApiQuery({ name: 'since', required: false, schema: { type: 'integer', minimum: 0 } })
  changes(@Auth() auth: AuthContext, @Query('since') since = '0'): Promise<VaultPage> {
    if (!/^\d{1,15}$/.test(since)) throw new BadRequestException();
    return this.vault.changesSince(auth, Number(since));
  }

  @ExtensionAllowed()
  @Post('changes')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Apply up to 100 changes together, or none of them.' })
  @ApiZodBody(vaultChangesRequestSchema)
  change(
    @Auth() auth: AuthContext,
    @ZodBody(vaultChangesRequestSchema) body: z.infer<typeof vaultChangesRequestSchema>,
  ): Promise<{ revision: number }> {
    return this.vault.change(auth, body);
  }

  @Get('history')
  @ApiOperation({ summary: 'Encrypted earlier passwords of all items, in pages. For a backup.' })
  @ApiQuery({ name: 'after', required: false, schema: { type: 'string', format: 'uuid' } })
  allHistory(
    @Auth() auth: AuthContext,
    @Query('after', new ParseUUIDPipe({ optional: true })) after?: string,
  ): Promise<AllPasswordHistory> {
    return this.vault.allHistory(auth, after);
  }

  @Get('items/:id/history')
  @ApiOperation({ summary: 'Encrypted earlier passwords of an item, newest first.' })
  history(
    @Auth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PasswordHistory> {
    return this.vault.history(auth, id);
  }

  @Delete('items/:id/history')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete all earlier passwords of an item. Cannot be undone.' })
  forgetHistory(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.vault.forgetHistory(auth, id);
  }

  @Delete('items/:id/history/:entry')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete one earlier password. Cannot be undone.' })
  forgetEntry(
    @Auth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('entry', ParseUUIDPipe) entry: string,
  ): Promise<void> {
    return this.vault.forgetHistory(auth, id, entry);
  }
}
