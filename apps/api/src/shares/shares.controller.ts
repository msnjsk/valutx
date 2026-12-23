import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreateShare,
  createShareRequestSchema,
  lookAtShareRequestSchema,
  openShareRequestSchema,
  type OwnShare,
  type ShareState,
} from '@vaultx/validation';
import type { z } from 'zod';
import { Auth, type AuthContext, Client, type ClientInfo, Public } from '../auth/client.js';
import { ApiZodBody, ZodBody } from '../common/zod.js';
import { SharesService } from './shares.service.js';

/** The server stores what it cannot open: the key is only in the link, after the `#`. */
@ApiTags('Shares')
@Controller('shares')
export class SharesController {
  constructor(@Inject(SharesService) private readonly shares: SharesService) {}

  @Get()
  @ApiOperation({ summary: 'Own shares with their state and who opened them.' })
  async list(@Auth() auth: AuthContext): Promise<{ shares: OwnShare[] }> {
    return { shares: await this.shares.list(auth) };
  }

  @Post()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Store an encrypted copy of items for a link.' })
  @ApiZodBody(createShareRequestSchema)
  create(
    @Auth() auth: AuthContext,
    @ZodBody(createShareRequestSchema) body: CreateShare,
    @Client() client: ClientInfo,
  ): Promise<void> {
    return this.shares.create(auth, body, client);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Revoke a share and delete its content.' })
  revoke(
    @Auth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    return this.shares.revoke(auth, id, client);
  }

  @Public()
  @Post(':id/look')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'What the page must ask for. Does not count as opening.' })
  @ApiZodBody(lookAtShareRequestSchema)
  look(
    @Param('id', ParseUUIDPipe) id: string,
    @ZodBody(lookAtShareRequestSchema) body: z.infer<typeof lookAtShareRequestSchema>,
    @Client() client: ClientInfo,
  ): Promise<ShareState> {
    return this.shares.look(id, body.accessToken, client);
  }

  @Public()
  @Post(':id/open')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'The encrypted content. Uses up a one-time share.' })
  @ApiZodBody(openShareRequestSchema)
  open(
    @Param('id', ParseUUIDPipe) id: string,
    @ZodBody(openShareRequestSchema) body: z.infer<typeof openShareRequestSchema>,
    @Client() client: ClientInfo,
  ): Promise<{ payload: string }> {
    return this.shares.open(id, body, client);
  }
}
