import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  createRecoveryCode,
  createTotpSecret,
  hashRandomSecret,
  sealTotpSecret,
  totpSecretText,
} from '@vaultx/crypto/server';
import type {
  Activity,
  changePasswordRequestSchema,
  Device,
  Notification,
  proofRequestSchema,
  recoveryKeyRequestSchema,
  Settings,
  TwoFactorSetup,
} from '@vaultx/validation';
import type { z } from 'zod';
import { audit } from '../auth/audit.js';
import type { AuthContext, ClientInfo } from '../auth/client.js';
import { credentialColumns, isUniqueViolation } from '../auth/credentials.js';
import { ProofService, TOTP_KEY_VERSION } from '../auth/proof.service.js';
import { SESSION_IDLE_MS, SessionService } from '../auth/session.service.js';
import { LIMITS } from '../auth/limits.js';
import { ApiException } from '../common/api.exception.js';
import { fromBase64Url } from '../common/zod.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../infrastructure/prisma.service.js';
import { RateLimiter } from '../infrastructure/rate-limiter.js';
import { Mailer } from '../mail/mailer.js';
import * as messages from '../mail/messages.js';
import { removeAccount } from './remove-account.js';
import { FileStore } from '../files/file-store.js';
import { trimHistory } from '../vault/vault.service.js';

type Proof = z.infer<typeof proofRequestSchema>;

const RECOVERY_CODE_COUNT = 10;
const ACTIVITY_LIMIT = 50;

@Injectable()
export class AccountService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ProofService) private readonly proof: ProofService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(Mailer) private readonly mailer: Mailer,
    @Inject(ENV) private readonly env: Env,
    @Inject(FileStore) private readonly files: FileStore,
  ) {}

  /** Everything at once and for good. Only the log keeps its events, without the user. */
  async deleteAccount(auth: AuthContext, proof: Proof, client: ClientInfo): Promise<void> {
    await this.proof.require(auth, proof, client);
    const { userId, email } = auth;
    const owners = await removeAccount(this.prisma, this.files, userId, client.ip);
    this.mailer.send({ to: email, ...messages.accountDeleted() });
    for (const to of owners) this.mailer.send({ to, ...messages.contactLost() });
  }

  /** KEY_MANAGEMENT.md, section 5. Returns the new token of the current session. */
  async changePassword(
    auth: AuthContext,
    input: z.infer<typeof changePasswordRequestSchema>,
    client: ClientInfo,
  ): Promise<string> {
    await this.proof.require(auth, input, client);
    const columns = await credentialColumns(input.credentials);
    const { userId, deviceId, credentialVersion } = auth;
    const token = await this.prisma.$transaction(async (db) => {
      const { count } = await db.userCredential.updateMany({
        where: { userId, credentialVersion },
        data: { ...columns, credentialVersion: { increment: 1 } },
      });
      if (count !== 1) throw new ApiException('outdated');
      await db.vault.update({
        where: { ownerId: userId },
        data: { wrappedVaultKey: fromBase64Url(input.credentials.wrappedVaultKey) },
      });
      await this.sessions.endAll(db, userId, auth);
      await audit(db, 'password.changed', { userId, deviceId, ip: client.ip });
      return this.sessions.rotate(db, auth.sessionId, credentialVersion + 1);
    });
    this.mailer.send({ to: auth.email, ...messages.passwordChanged() });
    return token;
  }

  // ---------------------------------------------------------------- Second factor

  /** Not active until a code from the app proves that it was set up correctly. */
  async startTwoFactor(
    auth: AuthContext,
    proof: Proof,
    client: ClientInfo,
  ): Promise<TwoFactorSetup> {
    await this.proof.require(auth, proof, client);
    const { userId, email } = auth;
    const secret = createTotpSecret();
    const key = this.env.TOTP_ENCRYPTION_KEY;
    const data = {
      totpSecretCiphertext: await sealTotpSecret(key, userId, TOTP_KEY_VERSION, secret),
      serverKeyVersion: TOTP_KEY_VERSION,
      lastAcceptedStep: null,
    };
    const text = totpSecretText(secret);
    secret.fill(0);
    await this.prisma
      .$transaction(async (db) => {
        // Never touches an active configuration.
        await db.twoFactorConfiguration.deleteMany({ where: { userId, enabledAt: null } });
        await db.twoFactorConfiguration.create({ data: { userId, ...data } });
      })
      .catch((error: unknown) => {
        throw isUniqueViolation(error) ? new ApiException('outdated') : error;
      });
    const label = encodeURIComponent(`VaultX:${email}`);
    return { secret: text, uri: `otpauth://totp/${label}?secret=${text}&issuer=VaultX` };
  }

  async enableTwoFactor(
    auth: AuthContext,
    code: string,
    client: ClientInfo,
  ): Promise<{ codes: string[]; sessionToken: string }> {
    const { userId, deviceId } = auth;
    await this.limiter.hit(LIMITS.secondFactor, userId);
    if (!(await this.proof.useTotp(userId, code))) throw new ApiException('invalid_code');
    const result = await this.prisma.$transaction(async (db) => {
      const { count } = await db.twoFactorConfiguration.updateMany({
        where: { userId, enabledAt: null },
        data: { enabledAt: new Date() },
      });
      if (count !== 1) throw new ApiException('outdated');
      const codes = await this.replaceCodes(db, userId);
      // The other sessions were opened without a second factor.
      await this.sessions.endAll(db, userId, auth);
      await audit(db, 'two_factor.enabled', { userId, deviceId, ip: client.ip });
      const sessionToken = await this.sessions.rotate(db, auth.sessionId, auth.credentialVersion);
      return { codes, sessionToken };
    });
    await this.limiter.reset(LIMITS.secondFactor, userId);
    this.mailer.send({ to: auth.email, ...messages.twoFactorChanged(true) });
    return result;
  }

  async disableTwoFactor(auth: AuthContext, proof: Proof, client: ClientInfo): Promise<void> {
    await this.proof.require(auth, proof, client);
    const { userId, deviceId } = auth;
    await this.prisma.$transaction(async (db) => {
      await db.twoFactorConfiguration.deleteMany({ where: { userId } });
      await db.recoveryCode.deleteMany({ where: { userId } });
      await db.userDevice.updateMany({ where: { userId }, data: { trustedUntil: null } });
      await audit(db, 'two_factor.disabled', { userId, deviceId, ip: client.ip });
    });
    this.mailer.send({ to: auth.email, ...messages.twoFactorChanged(false) });
  }

  async newRecoveryCodes(auth: AuthContext, proof: Proof, client: ClientInfo): Promise<string[]> {
    await this.proof.require(auth, proof, client);
    const { userId, deviceId } = auth;
    return this.prisma.$transaction(async (db) => {
      const config = await db.twoFactorConfiguration.findUnique({ where: { userId } });
      if (!config?.enabledAt) throw new ApiException('outdated');
      await audit(db, 'two_factor.codes_replaced', { userId, deviceId, ip: client.ip });
      return this.replaceCodes(db, userId);
    });
  }

  private async replaceCodes(db: Prisma.TransactionClient, userId: string): Promise<string[]> {
    const codes = Array.from({ length: RECOVERY_CODE_COUNT }, createRecoveryCode);
    await db.recoveryCode.deleteMany({ where: { userId } });
    await db.recoveryCode.createMany({
      data: codes.map(({ hash }) => ({ userId, codeHash: hash })),
    });
    return codes.map(({ text }) => text);
  }

  // ---------------------------------------------------------------- Vault recovery key

  /** Replaces an existing key. The old wrapped key is deleted, not only marked. */
  async setRecoveryKey(
    auth: AuthContext,
    input: z.infer<typeof recoveryKeyRequestSchema>,
    client: ClientInfo,
  ): Promise<void> {
    await this.proof.require(auth, input, client);
    const { userId, deviceId } = auth;
    await this.prisma
      .$transaction(async (db) => {
        const { keyVersion } = await db.vault.findUniqueOrThrow({ where: { ownerId: userId } });
        await db.recoveryConfiguration.deleteMany({ where: { userId, method: 'RECOVERY_KEY' } });
        await db.recoveryConfiguration.create({
          data: {
            userId,
            method: 'RECOVERY_KEY',
            verifier: hashRandomSecret(fromBase64Url(input.recoveryAuthenticationKey)),
            wrappedVaultKey: fromBase64Url(input.wrappedVaultKey),
            keyVersion,
          },
        });
        await audit(db, 'recovery_key.created', { userId, deviceId, ip: client.ip });
      })
      .catch((error: unknown) => {
        throw isUniqueViolation(error) ? new ApiException('outdated') : error;
      });
    this.mailer.send({ to: auth.email, ...messages.recoveryKeyChanged(true) });
  }

  async removeRecoveryKey(auth: AuthContext, proof: Proof, client: ClientInfo): Promise<void> {
    await this.proof.require(auth, proof, client);
    const { userId, deviceId } = auth;
    await this.prisma.$transaction(async (db) => {
      await db.recoveryConfiguration.deleteMany({ where: { userId, method: 'RECOVERY_KEY' } });
      await audit(db, 'recovery_key.removed', { userId, deviceId, ip: client.ip });
    });
    this.mailer.send({ to: auth.email, ...messages.recoveryKeyChanged(false) });
  }

  // ---------------------------------------------------------------- Devices and sessions

  async devices(auth: AuthContext): Promise<Device[]> {
    const now = Date.now();
    const devices = await this.prisma.userDevice.findMany({
      where: { userId: auth.userId, revokedAt: null },
      orderBy: { lastActiveAt: 'desc' },
      include: {
        syncStates: { select: { lastSyncedAt: true } },
        sessions: {
          where: {
            revokedAt: null,
            credentialVersion: auth.credentialVersion,
            expiresAt: { gt: new Date(now) },
            lastUsedAt: { gt: new Date(now - SESSION_IDLE_MS) },
          },
          orderBy: { lastUsedAt: 'desc' },
        },
      },
    });
    return devices.map((device) => ({
      id: device.id,
      name: device.name,
      type: device.type,
      browser: device.browser,
      os: device.os,
      trustedUntil:
        device.trustedUntil && device.trustedUntil.getTime() > now
          ? device.trustedUntil.toISOString()
          : null,
      lastActiveAt: device.lastActiveAt.toISOString(),
      // An account has one vault.
      lastSyncedAt: device.syncStates[0]?.lastSyncedAt.toISOString() ?? null,
      createdAt: device.createdAt.toISOString(),
      sessions: device.sessions.map(({ id, createdAt, lastUsedAt }) => ({
        id,
        createdAt: createdAt.toISOString(),
        lastUsedAt: lastUsedAt.toISOString(),
      })),
    }));
  }

  // Each `where` names the user, so an id of somebody else behaves like one that does not exist.

  async renameDevice(auth: AuthContext, id: string, name: string, client: ClientInfo) {
    const { userId } = auth;
    const { count } = await this.prisma.userDevice.updateMany({
      where: { id, userId, revokedAt: null },
      data: { name },
    });
    if (count !== 1) throw new NotFoundException();
    await audit(this.prisma, 'device.renamed', { userId, deviceId: id, ip: client.ip });
  }

  async revokeDevice(auth: AuthContext, id: string, client: ClientInfo): Promise<void> {
    const { userId } = auth;
    const now = new Date();
    await this.prisma.$transaction(async (db) => {
      const { count } = await db.userDevice.updateMany({
        where: { id, userId, revokedAt: null },
        data: { revokedAt: now, trustedUntil: null },
      });
      if (count !== 1) throw new NotFoundException();
      await db.userSession.updateMany({
        where: { deviceId: id, userId, revokedAt: null },
        data: { revokedAt: now },
      });
      await audit(db, 'device.revoked', { userId, deviceId: id, ip: client.ip });
    });
  }

  async endSession(auth: AuthContext, id: string, client: ClientInfo): Promise<void> {
    if (!(await this.sessions.end(auth.userId, id))) throw new NotFoundException();
    const { userId, deviceId } = auth;
    await audit(this.prisma, 'session.ended', { userId, deviceId, ip: client.ip });
  }

  async endOtherSessions(auth: AuthContext, client: ClientInfo): Promise<void> {
    const { userId, deviceId } = auth;
    await this.prisma.$transaction(async (db) => {
      await this.sessions.endAll(db, userId, auth);
      await audit(db, 'session.others_ended', { userId, deviceId, ip: client.ip });
    });
  }

  async activity(auth: AuthContext): Promise<Activity> {
    const rows = await this.prisma.auditLog.findMany({
      where: { userId: auth.userId },
      orderBy: { createdAt: 'desc' },
      take: ACTIVITY_LIMIT,
    });
    const events = rows.map(({ id, event, createdAt, ipAddress }) => ({
      id,
      event,
      createdAt: createdAt.toISOString(),
      ipAddress,
    }));
    return { events };
  }

  async notifications(auth: AuthContext): Promise<{ notifications: Notification[] }> {
    const rows = await this.prisma.notification.findMany({
      where: { userId: auth.userId },
      orderBy: { createdAt: 'desc' },
      take: ACTIVITY_LIMIT,
    });
    return {
      notifications: rows.map(({ id, type, createdAt, readAt }) => ({
        id,
        type,
        createdAt: createdAt.toISOString(),
        read: readAt !== null,
      })),
    };
  }

  async readNotifications(auth: AuthContext): Promise<void> {
    await this.prisma.notification.updateMany({
      where: { userId: auth.userId, readAt: null },
      data: { readAt: new Date() },
    });
  }

  async updateSettings(auth: AuthContext, settings: Settings): Promise<void> {
    const { userId } = auth;
    await this.prisma.userSecuritySettings.upsert({
      where: { userId },
      create: { userId, ...settings },
      update: settings,
    });
    if (settings.passwordHistoryLimit !== undefined) {
      await trimHistory(this.prisma, userId, settings.passwordHistoryLimit);
    }
  }
}
