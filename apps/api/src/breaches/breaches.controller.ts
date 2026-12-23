import { Controller, HttpCode, HttpStatus, Inject, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { breachRequestSchema, type BreachRange } from '@vaultx/validation';
import type { z } from 'zod';
import { Auth, type AuthContext } from '../auth/client.js';
import { ApiZodBody, ZodBody } from '../common/zod.js';
import { BreachesService } from './breaches.service.js';

@ApiTags('Breaches')
@Controller('breaches')
export class BreachesController {
  constructor(@Inject(BreachesService) private readonly breaches: BreachesService) {}

  /** POST, so that the prefixes stay out of addresses and logs. */
  @Post('ranges')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Known leaked fingerprints that start with these five digits.' })
  @ApiZodBody(breachRequestSchema)
  ranges(
    @Auth() auth: AuthContext,
    @ZodBody(breachRequestSchema) { prefixes }: z.infer<typeof breachRequestSchema>,
  ): Promise<{ ranges: BreachRange[] }> {
    return this.breaches.ranges(auth, prefixes);
  }
}
