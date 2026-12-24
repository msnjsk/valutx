import { Inject, Injectable } from '@nestjs/common';
import { createToken, hashRandomSecret } from '@vaultx/crypto/server';
import type { Session } from '@vaultx/validation';
import { ApiException } from '../common/api.exception.js';
import { toBase64Url } from '../common/zod.js';
import type { Prisma } from '../generated/prisma/client.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../infrastructure/prisma.service.js';
import { vaultStorage } from '../vault/storage.js';
import { audit } from './audit.js';
import type { AuthContext, ClientInfo, ClientType } from './client.js';
import { deviceName } from './client.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Then the user signs in again, however active the session was. */
export const SESSION_LIFETIME_MS = 30 * DAY_MS;
export const SESSION_IDLE_MS = 7 * DAY_MS;
const TOUCH_AFTER_MS = 5 * 60 * 1000;

export interface OpenedSession {
  sessionId: string;
  sessionToken: string;
  /** Only for a new device. */
  deviceToken?: string;
}

@Injectable()
export class SessionService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Every condition is checked on every request, so a revocation works at once. */
  async authenticate(token: string, type: ClientType): Promise<AuthContext | null> {
    const session = await this.prisma.userSession.findUnique({
      where: { tokenHash: hashRandomSecret(token) },
      include: {
        device: { select: { revokedAt: true, type: true } },
        user: {
          select: {
            email: true,
            status: true,
            credential: { select: { credentialVersion: true } },
          },
        },
      },
    });
    const now = Date.now();
    if (
      !session ||
      session.revokedAt ||
      session.expiresAt.getTime() <= now ||
      session.lastUsedAt.getTime() + SESSION_IDLE_MS <= now ||
      session.device.revokedAt ||
      session.device.type !== type ||
      session.user.status !== 'ACTIVE' ||
      session.user.credential?.credentialVersion !== session.credentialVersion
    ) {
      return null;
    }
    if (session.lastUsedAt.getTime() + TOUCH_AFTER_MS <= now) {
      const time = new Date(now);
      await this.prisma.$transaction([
        this.prisma.userSession.updateMany({
          where: { id: session.id },
          data: { lastUsedAt: time },
        }),
        this.prisma.userDevice.updateMany({
          where: { id: session.deviceId },
          data: { lastActiveAt: time },
        }),
      ]);
    }
    const { id: sessionId, deviceId, userId, credentialVersion } = session;
    return { sessionId, deviceId, userId, email: session.user.email, credentialVersion };
  }

  /** Always a new token: one that existed before the sign-in is never upgraded. */
  async open(
    db: Prisma.TransactionClient,
    input: {
      userId: string;
      credentialVersion: number;
      /** Known device, or undefined to register this one. */
      deviceId?: string | undefined;
      trustedUntil?: Date | undefined;
      client: ClientInfo;
      type?: ClientType;
    },
  ): Promise<OpenedSession> {
    const { userId, credentialVersion, client, trustedUntil, type = 'WEB' } = input;
    const now = new Date();
    const known = { browser: client.browser, os: client.os, lastActiveAt: now };
    const trust = trustedUntil ? { trustedUntil } : {};
    let deviceId = input.deviceId;
    let deviceToken: string | undefined;
    if (deviceId) {
      await db.userDevice.update({ where: { id: deviceId }, data: { ...known, ...trust } });
      await db.userSession.updateMany({
        where: { deviceId, revokedAt: null },
        data: { revokedAt: now },
      });
    } else {
      const { token, hash } = createToken();
      deviceToken = token;
      const device = await db.userDevice.create({
        data: {
          userId,
          name: deviceName(client, type),
          type,
          tokenHash: hash,
          ...known,
          ...trust,
        },
      });
      deviceId = device.id;
      await audit(db, 'device.added', { userId, ip: client.ip, deviceId });
    }
    const { token, hash } = createToken();
    const session = await db.userSession.create({
      data: {
        userId,
        deviceId,
        tokenHash: hash,
        credentialVersion,
        expiresAt: new Date(now.getTime() + SESSION_LIFETIME_MS),
      },
    });
    const opened = { sessionId: session.id, sessionToken: token };
    return deviceToken ? { ...opened, deviceToken } : opened;
  }

  /** New token for the current session, after a change of what protects the account. */
  async rotate(
    db: Prisma.TransactionClient,
    sessionId: string,
    credentialVersion: number,
  ): Promise<string> {
    const { token, hash } = createToken();
    const { count } = await db.userSession.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { tokenHash: hash, credentialVersion },
    });
    if (count !== 1) throw new ApiException('not_signed_in');
    return token;
  }

  /** Ends sessions and withdraws "trusted" from the devices. `except` keeps one session. */
  async endAll(db: Prisma.TransactionClient, userId: string, except?: AuthContext): Promise<void> {
    await db.userSession.updateMany({
      where: { userId, revokedAt: null, ...(except ? { id: { not: except.sessionId } } : {}) },
      data: { revokedAt: new Date() },
    });
    await db.userDevice.updateMany({
      where: { userId, ...(except ? { id: { not: except.deviceId } } : {}) },
      data: { trustedUntil: null },
    });
  }

  async end(userId: string, sessionId: string): Promise<boolean> {
    const { count } = await this.prisma.userSession.updateMany({
      where: { id: sessionId, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return count === 1;
  }

  async describe(sessionId: string): Promise<Session> {
    const session = await this.prisma.userSession.findUniqueOrThrow({
      where: { id: sessionId },
      include: {
        user: {
          include: {
            credential: true,
            vault: true,
            securitySettings: true,
            twoFactor: { select: { enabledAt: true } },
            recoveryConfigs: {
              where: { method: 'RECOVERY_KEY' },
              select: { createdAt: true },
            },
          },
        },
      },
    });
    const { user } = session;
    const { credential, vault } = user;
    if (!credential || !vault) throw new Error('Account is incomplete');
    return {
      sessionId: session.id,
      deviceId: session.deviceId,
      user: { id: user.id, email: user.email },
      kdf: {
        algorithm: 'argon2id',
        memoryKiB: credential.kdfMemoryKiB,
        iterations: credential.kdfIterations,
        parallelism: credential.kdfParallelism,
      },
      kdfSalt: toBase64Url(credential.kdfSalt),
      vault: {
        id: vault.id,
        keyVersion: vault.keyVersion,
        wrappedVaultKey: toBase64Url(vault.wrappedVaultKey),
      },
      isAdmin: user.role === 'ADMIN',
      twoFactorEnabled: Boolean(user.twoFactor?.enabledAt),
      recoveryKeyCreatedAt: user.recoveryConfigs[0]?.createdAt.toISOString() ?? null,
      autoLockSeconds: user.securitySettings?.autoLockSeconds ?? 300,
      trashRetentionDays: user.securitySettings?.trashRetentionDays ?? 30,
      passwordHistoryLimit: user.securitySettings?.passwordHistoryLimit ?? 20,
      clipboardClearSeconds: user.securitySettings?.clipboardClearSeconds ?? 30,
      breachCheckEnabled: user.securitySettings?.breachCheckEnabled ?? false,
      shareMailEnabled: user.securitySettings?.shareMailEnabled ?? true,
      breachCheckAvailable: this.env.BREACH_CHECK_ENABLED,
      vaultStorage: vaultStorage(this.env),
    };
  }
}
