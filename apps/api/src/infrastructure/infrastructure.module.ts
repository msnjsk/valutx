import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service.js';
import { RateLimiter } from './rate-limiter.js';
import { RedisService } from './redis.service.js';

const services = [PrismaService, RedisService, RateLimiter];

@Global()
@Module({ providers: services, exports: services })
export class InfrastructureModule {}
