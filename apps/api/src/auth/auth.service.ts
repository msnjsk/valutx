import { setTimeout as delay } from 'node:timers/promises';
import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { KDF_PROFILES } from '@vaultx/crypto';
import {
  checkVerifier,
  createToken,
  decoyKdfSalt,
  hashRandomSecret,
  matchesRandomSecret,
} from '@vaultx/crypto/server';
import type {
  finishRecoveryRequestSchema,
  KdfParameters,
  loginRequestSchema,
  RecoveryTicket,
  registerRequestSchema,
  startRecoveryRequestSchema,
} from '@vaultx/validation';
import type { z } from 'zod';
import { ApiException } from '../common/api.exception.js';
import { fromBase64Url, toBase64Url } from '../common/zod.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../infrastructure/prisma.service.js';
import { networkOf, RateLimiter } from '../infrastructure/rate-limiter.js';
import { RedisService } from '../infrastructure/redis.service.js';
import { Mailer } from '../mail/mailer.js';
import * as messages from '../mail/messages.js';
import { audit } from './audit.js';
import { type ClientInfo, type ClientType, deviceName } from './client.js';
import { credentialColumns, isUniqueViolation } from './credentials.js';
import { LIMITS } from './limits.js';
import { ProofService } from './proof.service.js';
import { type OpenedSession, SessionService } from './session.service.js';

const LINK_LIFETIME_MS = 60 * 60 * 1000;
const TRUST_MS = 30 * 24 * 60 * 60 * 1000;
const RECOVERY_SECONDS = 15 * 60;

const recoveryKey = (ticket: string) =>
  `recovery:${Buffer.from(hashRandomSecret(ticket)).toString('hex')}`;

/**
 * A failed sign-in takes at least this long, whatever the reason: the work for an existing account is some
 * milliseconds more, which would tell strangers who has one.
 */
export const FAILED_LOGIN_MS = 500;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RedisService) private readonly redis: RedisService,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(ProofService) private readonly proof: ProofService,
    @Inject(Mailer) private readonly mailer: Mailer,
    @Inject(ENV) private readonly env: Env,
  ) {}

  // ---------------------------------------------------------------- Registration

  /** Same answer and same time whether or not the address has an account. */
  async startRegistration(email: string, client: ClientInfo): Promise<void> {
    if (!this.env.REGISTRATION_ENABLED || !this.mailer.available) {
      throw new ApiException('registration_unavailable');
    }
    await this.limiter.hit(LIMITS.registerByAddress, networkOf(client.ip));
    await this.limiter.hit(LIMITS.registerByEmail, email);
    // Not awaited: the work differs between the two cases.
    this.sendRegistrationMail(email).catch(() => {
      this.logger.error('Registration mail could not be prepared');
    });
  }

  private async sendRegistrationMail(email: string): Promise<void> {
    const origin = this.env.WEB_ORIGIN;
    if (await this.prisma.user.findUnique({ where: { email }, select: { id: true } })) {
      this.mailer.send({ to: email, ...messages.accountExists(origin) });
      return;
    }
    const { token, hash: tokenHash } = createToken();
    const expiresAt = new Date(Date.now() + LINK_LIFETIME_MS);
    // One row for each address: a new link replaces the old one.
    await this.prisma.emailVerification.upsert({
      where: { email },
      create: { email, tokenHash, expiresAt },
      update: { tokenHash, expiresAt, createdAt: new Date() },
    });
    this.mailer.send({ to: email, ...messages.confirmAddress(origin, token) });
  }

  async registrationEmail(token: string, client: ClientInfo): Promise<string> {
    await this.limiter.hit(LIMITS.linkByAddress, networkOf(client.ip));
    const row = await this.prisma.emailVerification.findUnique({
      where: { tokenHash: hashRandomSecret(token) },
    });
    if (!row || row.expiresAt.getTime() <= Date.now()) throw new ApiException('link_invalid');
    return row.email;
  }

  async finishRegistration(
    input: z.infer<typeof registerRequestSchema>,
    client: ClientInfo,
  ): Promise<OpenedSession> {
    if (!this.env.REGISTRATION_ENABLED) throw new ApiException('registration_unavailable');
    const email = await this.registrationEmail(input.token, client);
    const { userId, vaultId, credentials } = input;
    const columns = await credentialColumns(credentials);
    try {
      return await this.prisma.$transaction(async (db) => {
        const { count } = await db.emailVerification.deleteMany({
          where: { tokenHash: hashRandomSecret(input.token), expiresAt: { gt: new Date() } },
        });
        if (count !== 1) throw new ApiException('link_invalid');
        await db.user.create({
          data: {
            id: userId,
            email,
            emailVerifiedAt: new Date(),
            status: 'ACTIVE',
            credential: { create: columns },
            securitySettings: { create: {} },
            vault: {
              create: { id: vaultId, wrappedVaultKey: fromBase64Url(credentials.wrappedVaultKey) },
            },
          },
        });
        await audit(db, 'account.created', { userId, ip: client.ip });
        return this.sessions.open(db, { userId, credentialVersion: 1, client });
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // The holder of the link owns the address, so this tells nobody else anything.
      const exists = await this.prisma.user.findUnique({ where: { email }, select: { id: true } });
      if (exists) throw new ApiException('account_exists');
      throw new BadRequestException();
    }
  }

  // ---------------------------------------------------------------- Sign-in

  async parameters(email: string, client: ClientInfo): Promise<KdfParameters> {
    await this.limiter.hit(LIMITS.parametersByAddress, networkOf(client.ip));
    const credential = await this.prisma.userCredential.findFirst({ where: { user: { email } } });
    const decoy = decoyKdfSalt(this.env.AUTH_SECRET, email);
    if (!credential) return { kdf: { ...KDF_PROFILES.standard }, kdfSalt: toBase64Url(decoy) };
    return {
      kdf: {
        algorithm: 'argon2id',
        memoryKiB: credential.kdfMemoryKiB,
        iterations: credential.kdfIterations,
        parallelism: credential.kdfParallelism,
      },
      kdfSalt: toBase64Url(credential.kdfSalt),
    };
  }

  async login(
    input: z.infer<typeof loginRequestSchema>,
    deviceToken: string | undefined,
    client: ClientInfo,
    type: ClientType = 'WEB',
  ): Promise<OpenedSession> {
    const earliest = delay(FAILED_LOGIN_MS);
    await this.limiter.hit(LIMITS.loginByAddress, networkOf(client.ip));
    const user = await this.prisma.user.findUnique({
      where: { email: input.email },
      include: { credential: true, twoFactor: { select: { enabledAt: true } } },
    });
    const device =
      user && deviceToken
        ? await this.prisma.userDevice.findFirst({
            where: {
              tokenHash: hashRandomSecret(deviceToken),
              userId: user.id,
              revokedAt: null,
              type,
            },
          })
        : null;
    const subject = device ? `device:${device.id}` : `email:${input.email}`;
    await this.limiter.hit(LIMITS.loginByAccount, subject);

    const verifier = user?.credential?.authVerifier ?? null;
    const matches = await checkVerifier(verifier, fromBase64Url(input.authenticationKey));
    if (!matches || user?.status !== 'ACTIVE' || !user.credential) {
      if (user) {
        const entry = { userId: user.id, ip: client.ip, deviceId: device?.id };
        await audit(this.prisma, 'login.failed', entry);
      }
      await earliest;
      throw new ApiException('invalid_credentials');
    }

    const userId = user.id;
    const trusted = (device?.trustedUntil?.getTime() ?? 0) > Date.now();
    if (!trusted) await this.proof.requireSecondFactor(userId, input.code, client);
    const mayTrust = input.trustDevice && !trusted && Boolean(user.twoFactor?.enabledAt);
    const { credentialVersion } = user.credential;
    const opened = await this.prisma.$transaction(async (db) => {
      const session = await this.sessions.open(db, {
        userId,
        // If the password changes at this moment, the version differs and the session is invalid.
        credentialVersion,
        deviceId: device?.id,
        trustedUntil: mayTrust ? new Date(Date.now() + TRUST_MS) : undefined,
        client,
        type,
      });
      await audit(db, 'login.succeeded', { userId, ip: client.ip, deviceId: device?.id });
      return session;
    });
    await this.limiter.reset(LIMITS.loginByAccount, subject);
    if (opened.deviceToken) {
      this.mailer.send({ to: user.email, ...messages.newDevice(deviceName(client, type)) });
    }
    return opened;
  }

  // ---------------------------------------------------------------- Vault recovery key

  /** RECOVERY_MODEL.md, section 2. The key itself never arrives here, so nothing is reset. */
  async startRecovery(
    input: z.infer<typeof startRecoveryRequestSchema>,
    client: ClientInfo,
  ): Promise<RecoveryTicket> {
    await this.limiter.hit(LIMITS.recoveryByAddress, networkOf(client.ip));
    const config = await this.prisma.recoveryConfiguration.findFirst({
      where: {
        method: 'RECOVERY_KEY',
        user: { email: input.email, status: 'ACTIVE' },
      },
      include: { user: { include: { vault: true, credential: true } } },
    });
    const expected = config?.verifier ?? new Uint8Array(32);
    const matches = matchesRandomSecret(fromBase64Url(input.recoveryAuthenticationKey), expected);
    const vault = config?.user.vault;
    const credential = config?.user.credential;
    if (!matches || !config || !vault || !credential) throw new ApiException('invalid_credentials');
    await this.proof.requireSecondFactor(config.userId, input.code, client);

    const { token: ticket } = createToken();
    const { userId } = config;
    const value = JSON.stringify({ userId, credentialVersion: credential.credentialVersion });
    await this.redis.store(recoveryKey(ticket), value, RECOVERY_SECONDS);
    return {
      ticket,
      userId,
      vault: {
        id: vault.id,
        keyVersion: config.keyVersion,
        wrappedVaultKey: toBase64Url(config.wrappedVaultKey),
      },
    };
  }

  async finishRecovery(
    { ticket, credentials }: z.infer<typeof finishRecoveryRequestSchema>,
    client: ClientInfo,
  ): Promise<void> {
    await this.limiter.hit(LIMITS.linkByAddress, networkOf(client.ip));
    const columns = await credentialColumns(credentials);
    const stored = await this.redis.take(recoveryKey(ticket));
    if (!stored) throw new ApiException('recovery_expired');
    const { userId, credentialVersion } = JSON.parse(stored) as {
      userId: string;
      credentialVersion: number;
    };
    const email = await this.prisma.$transaction(async (db) => {
      const { count } = await db.userCredential.updateMany({
        where: { userId, credentialVersion },
        data: { ...columns, credentialVersion: { increment: 1 } },
      });
      // Zero if the key was already used, removed or replaced, or the password changed meanwhile.
      const used = await db.recoveryConfiguration.deleteMany({
        where: { userId, method: 'RECOVERY_KEY' },
      });
      if (count !== 1 || used.count !== 1) throw new ApiException('recovery_expired');
      await db.vault.update({
        where: { ownerId: userId },
        data: { wrappedVaultKey: fromBase64Url(credentials.wrappedVaultKey) },
      });
      await this.sessions.endAll(db, userId);
      await audit(db, 'recovery_key.used', { userId, ip: client.ip });
      return (await db.user.findUniqueOrThrow({ where: { id: userId } })).email;
    });
    this.mailer.send({ to: email, ...messages.recoveryUsed() });
  }
}
