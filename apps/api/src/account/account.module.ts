import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { EmergencyModule } from '../emergency/emergency.module.js';
import { FilesModule } from '../files/files.module.js';
import { SharesModule } from '../shares/shares.module.js';
import { VaultModule } from '../vault/vault.module.js';
import { AccountController } from './account.controller.js';
import { AccountService } from './account.service.js';
import { CleanupService } from './cleanup.service.js';

@Module({
  imports: [AuthModule, VaultModule, FilesModule, SharesModule, EmergencyModule],
  controllers: [AccountController],
  providers: [AccountService, CleanupService],
})
export class AccountModule {}
