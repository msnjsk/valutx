import { Inject, Injectable } from '@nestjs/common';
import { checkTotp, checkVerifier, hashRecoveryCode, openTotpSecret } from '@vaultx/crypto/server';
import { ApiException } from '../common/api.exception.js';
import { fromBase64Url } from '../common/zod.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../infrastructure/prisma.service.js';
import { RateLimiter } from '../infrastructure/rate-limiter.js';
import { audit } from './audit.js';
import type { AuthContext, ClientInfo } from './client.js';
import { LIMITS } from './limits.js';

/** Raised when an operator replaces TOTP_ENCRYPTION_KEY; there is only one key so far. */
export const TOTP_KEY_VERSION = 1;

/** Checks who is asking: the password by its authentication key, and the second factor. */
@Injectable()
export class ProofService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Before a sensitive change. A stolen session or an unattended computer is not enough. */
  async require(
    auth: AuthContext,
    proof: { authenticationKey: string; code?: string | undefined },
    client: ClientInfo,
  ): Promise<void> {
    await this.limiter.hit(LIMITS.proof, auth.userId);
    const credential = await this.prisma.userCredential.findUniqueOrThrow({
      where: { userId: auth.userId },
    });
    if (!(await checkVerifier(credential.authVerifier, fromBase64Url(proof.authenticationKey)))) {
      const { userId, deviceId } = auth;
      await audit(this.prisma, 'login.failed', { userId, deviceId, ip: client.ip });
      throw new ApiException('invalid_credentials');
    }
    await this.requireSecondFactor(auth.userId, proof.code, client);
    await this.limiter.reset(LIMITS.proof, auth.userId);
  }

  /** Does nothing if the account has no second factor. A code is used up by a success. */
  async requireSecondFactor(
    userId: string,
    code: string | undefined,
    client: ClientInfo,
  ): Promise<void> {
    const config = await this.prisma.twoFactorConfiguration.findUnique({ where: { userId } });
    if (!config?.enabledAt) return;
    if (!code) throw new ApiException('second_factor_required');
    await this.limiter.hit(LIMITS.secondFactor, userId);
    const accepted = /^\d{6}$/.test(code)
      ? await this.useTotp(userId, code)
      : await this.useRecoveryCode(userId, code, client);
    if (!accepted) {
      await audit(this.prisma, 'login.code_failed', { userId, ip: client.ip });
      throw new ApiException('invalid_code');
    }
    await this.limiter.reset(LIMITS.secondFactor, userId);
  }

  /** The update is conditional, so two requests with the same code cannot both succeed. */
  async useTotp(userId: string, code: string): Promise<boolean> {
    const config = await this.prisma.twoFactorConfiguration.findUnique({ where: { userId } });
    if (!config) return false;
    const key = this.env.TOTP_ENCRYPTION_KEY;
    const { serverKeyVersion, totpSecretCiphertext, lastAcceptedStep } = config;
    const secret = await openTotpSecret(key, userId, serverKeyVersion, totpSecretCiphertext);
    const last = lastAcceptedStep === null ? null : Number(lastAcceptedStep);
    const step = checkTotp(secret, code, last);
    secret.fill(0);
    if (step === null) return false;
    const { count } = await this.prisma.twoFactorConfiguration.updateMany({
      where: {
        userId,
        totpSecretCiphertext,
        OR: [{ lastAcceptedStep: null }, { lastAcceptedStep: { lt: step } }],
      },
      data: { lastAcceptedStep: step },
    });
    return count === 1;
  }

  private async useRecoveryCode(userId: string, code: string, client: ClientInfo) {
    const { count } = await this.prisma.recoveryCode.updateMany({
      where: { userId, codeHash: hashRecoveryCode(code), usedAt: null },
      data: { usedAt: new Date() },
    });
    if (count === 1) await audit(this.prisma, 'two_factor.code_used', { userId, ip: client.ip });
    return count === 1;
  }
}
