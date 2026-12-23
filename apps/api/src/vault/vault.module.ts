import { Module } from '@nestjs/common';
import { FilesModule } from '../files/files.module.js';
import { VaultController } from './vault.controller.js';
import { VaultService } from './vault.service.js';

@Module({
  imports: [FilesModule],
  controllers: [VaultController],
  providers: [VaultService],
  exports: [VaultService],
})
export class VaultModule {}
