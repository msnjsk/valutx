import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  addContactRequestSchema,
  answerRequestSchema,
  type Attachments,
  contactKeyRequestSchema,
  type Emergency,
  findContactRequestSchema,
  type FoundContact,
  proofRequestSchema,
  type ReleasedVault,
  type VaultPage,
} from '@vaultx/validation';
import type { z } from 'zod';
import { Auth, type AuthContext, Client, type ClientInfo } from '../auth/client.js';
import { ApiZodBody, ZodBody } from '../common/zod.js';
import { FilesService } from '../files/files.service.js';
import { VaultService } from '../vault/vault.service.js';
import { EmergencyService } from './emergency.service.js';

@ApiTags('Emergency access')
@Controller('emergency')
export class EmergencyController {
  constructor(
    @Inject(EmergencyService) private readonly emergency: EmergencyService,
    @Inject(VaultService) private readonly vault: VaultService,
    @Inject(FilesService) private readonly files: FilesService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Own contacts, and the people who named this user.' })
  overview(@Auth() auth: AuthContext): Promise<Emergency> {
    return this.emergency.overview(auth);
  }

  @Put('key')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Agree to be a contact: a public key, and the encrypted private key.' })
  @ApiZodBody(contactKeyRequestSchema)
  createKey(
    @Auth() auth: AuthContext,
    @ZodBody(contactKeyRequestSchema) body: z.infer<typeof contactKeyRequestSchema>,
    @Client() client: ClientInfo,
  ): Promise<void> {
    return this.emergency.createKey(auth, body, client);
  }

  @Post('key/remove')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Stop being a contact for everybody.' })
  @ApiZodBody(proofRequestSchema)
  removeKey(
    @Auth() auth: AuthContext,
    @ZodBody(proofRequestSchema) body: z.infer<typeof proofRequestSchema>,
    @Client() client: ClientInfo,
  ): Promise<void> {
    return this.emergency.removeKey(auth, body, client);
  }

  @Post('contacts/find')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Public key of somebody who agreed to be a contact.' })
  @ApiZodBody(findContactRequestSchema)
  find(
    @Auth() auth: AuthContext,
    @ZodBody(findContactRequestSchema) body: z.infer<typeof findContactRequestSchema>,
  ): Promise<FoundContact> {
    return this.emergency.find(auth, body.email);
  }

  @Post('contacts')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Name a contact, with the vault key encrypted for that person.' })
  @ApiZodBody(addContactRequestSchema)
  add(
    @Auth() auth: AuthContext,
    @ZodBody(addContactRequestSchema) body: z.infer<typeof addContactRequestSchema>,
    @Client() client: ClientInfo,
  ): Promise<void> {
    return this.emergency.add(auth, body, client);
  }

  @Post('contacts/:id/answer')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Allow a request now, refuse it, or end access that was given.' })
  @ApiZodBody(answerRequestSchema)
  answer(
    @Auth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @ZodBody(answerRequestSchema) body: z.infer<typeof answerRequestSchema>,
    @Client() client: ClientInfo,
  ): Promise<void> {
    return this.emergency.answer(auth, id, body, client);
  }

  @Delete('contacts/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'End the relation, from either side.' })
  remove(
    @Auth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    return this.emergency.remove(auth, id, client);
  }

  @Post('owners/:id/request')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Ask for access. The waiting time starts, and the owner is told.' })
  request(
    @Auth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    return this.emergency.request(auth, id, client);
  }

  @Post('owners/:id/cancel')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Take the own request back.' })
  cancel(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.emergency.cancel(auth, id);
  }

  @Post('owners/:id/open')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'The encrypted vault key, after it was released.' })
  open(
    @Auth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<ReleasedVault> {
    return this.emergency.released(auth, id, client);
  }

  @Get('owners/:id/changes')
  @ApiOperation({ summary: 'Encrypted records of the released vault. There is no way to write.' })
  async changes(
    @Auth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('since') since = '0',
  ): Promise<VaultPage> {
    if (!/^\d{1,15}$/.test(since)) throw new BadRequestException();
    const { page } = await this.vault.read(
      await this.emergency.readableOwner(auth, id),
      Number(since),
    );
    return page;
  }

  @Get('owners/:id/attachments')
  @ApiOperation({ summary: 'Files of the released vault.' })
  async attachments(
    @Auth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<Attachments> {
    return this.files.list(await this.emergency.readableOwner(auth, id));
  }

  @Get('owners/:id/attachments/:file/segments/:index')
  @Header('Content-Type', 'application/octet-stream')
  @ApiOperation({ summary: 'One encrypted segment of a file of the released vault.' })
  async segment(
    @Auth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('file', ParseUUIDPipe) file: string,
    @Param('index', ParseIntPipe) index: number,
  ): Promise<StreamableFile> {
    const owner = await this.emergency.readableOwner(auth, id);
    return new StreamableFile(await this.files.readSegment(owner, file, Math.max(0, index)));
  }
}
