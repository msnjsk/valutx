import { Module } from '@nestjs/common';
import { Mailer } from '../mail/mailer.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { Cookies } from './cookies.js';
import { ProofService } from './proof.service.js';
import { SessionService } from './session.service.js';

@Module({
  controllers: [AuthController],
  providers: [AuthService, SessionService, ProofService, Cookies, Mailer],
  exports: [SessionService, ProofService, Cookies, Mailer],
})
export class AuthModule {}
