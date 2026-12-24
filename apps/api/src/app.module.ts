import { type DynamicModule, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import type { DestinationStream } from 'pino';
import { AccountModule } from './account/account.module.js';
import { AdminModule } from './admin/admin.module.js';
import { AuthGuard } from './auth/auth.guard.js';
import { AuthModule } from './auth/auth.module.js';
import { BreachesModule } from './breaches/breaches.module.js';
import { ErrorFilter } from './common/error.filter.js';
import { loggerParams } from './common/logger.js';
import { OriginGuard } from './common/origin.guard.js';
import { ConfigModule } from './config/config.module.js';
import type { Env } from './config/env.js';
import { EmergencyModule } from './emergency/emergency.module.js';
import { FilesModule } from './files/files.module.js';
import { HealthModule } from './health/health.module.js';
import { InfrastructureModule } from './infrastructure/infrastructure.module.js';
import { RateLimitGuard } from './infrastructure/rate-limiter.js';
import { SharesModule } from './shares/shares.module.js';
import { VaultModule } from './vault/vault.module.js';

@Module({})
export class AppModule {
  static forRoot(env: Env, logStream?: DestinationStream): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ConfigModule.forRoot(env),
        LoggerModule.forRoot(loggerParams(env, logStream)),
        InfrastructureModule,
        HealthModule,
        AuthModule,
        AccountModule,
        VaultModule,
        BreachesModule,
        FilesModule,
        SharesModule,
        EmergencyModule,
        AdminModule,
      ],
      providers: [
        { provide: APP_FILTER, useClass: ErrorFilter },
        // In this order, for every route.
        { provide: APP_GUARD, useClass: RateLimitGuard },
        { provide: APP_GUARD, useClass: OriginGuard },
        { provide: APP_GUARD, useClass: AuthGuard },
      ],
    };
  }
}
