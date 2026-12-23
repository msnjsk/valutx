import {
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
  Req,
  StreamableFile,
} from '@nestjs/common';
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type Attachments,
  createAttachmentRequestSchema,
  type CreateAttachment,
} from '@vaultx/validation';
import type { Request } from 'express';
import { Auth, type AuthContext } from '../auth/client.js';
import { ApiZodBody, ZodBody } from '../common/zod.js';
import { FilesService } from './files.service.js';

/** Encrypted files. The server knows their size and the item they belong to, not name or type. */
@ApiTags('Attachments')
@Controller('vault/attachments')
export class FilesController {
  constructor(@Inject(FilesService) private readonly files: FilesService) {}

  @Get()
  @ApiOperation({ summary: 'All complete attachments with encrypted names, and the used space.' })
  list(@Auth() auth: AuthContext): Promise<Attachments> {
    return this.files.list(auth.userId);
  }

  @Post()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Announce a file. Its segments follow.' })
  @ApiZodBody(createAttachmentRequestSchema)
  create(
    @Auth() auth: AuthContext,
    @ZodBody(createAttachmentRequestSchema) body: CreateAttachment,
  ): Promise<void> {
    return this.files.create(auth.userId, body);
  }

  @Put(':id/segments/:index')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiConsumes('application/octet-stream')
  @ApiOperation({ summary: 'Send one encrypted segment of 1 MiB, in order.' })
  write(
    @Auth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('index', ParseIntPipe) index: number,
    @Req() request: Request,
  ): Promise<void> {
    return this.files.writeSegment(auth.userId, id, Math.max(0, index), request.body);
  }

  @Post(':id/complete')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'All segments were sent. The file cannot change afterwards.' })
  complete(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.files.complete(auth.userId, id);
  }

  @Get(':id/segments/:index')
  @Header('Content-Type', 'application/octet-stream')
  @ApiOperation({ summary: 'Read one encrypted segment.' })
  async read(
    @Auth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('index', ParseIntPipe) index: number,
  ): Promise<StreamableFile> {
    const data = await this.files.readSegment(auth.userId, id, Math.max(0, index));
    return new StreamableFile(data);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a file. Cannot be undone.' })
  remove(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.files.remove(auth.userId, id);
  }
}
