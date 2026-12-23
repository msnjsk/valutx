import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  type addContactRequestSchema,
  type answerRequestSchema,
  type contactKeyRequestSchema,
  type Emergency,
  type EmergencyRequest,
  type FoundContact,
  MAX_EMERGENCY_CONTACTS,
  type proofRequestSchema,
  type ReleasedVault,
} from '@vaultx/validation';
import type { z } from 'zod';
import { audit } from '../auth/audit.js';
import type { AuthContext, ClientInfo } from '../auth/client.js';
import { isUniqueViolation } from '../auth/credentials.js';
import { LIMITS } from '../auth/limits.js';
import { ProofService } from '../auth/proof.service.js';
import { notify } from '../auth/notify.js';
import { ApiException } from '../common/api.exception.js';
import { fromBase64Url, toBase64Url } from '../common/zod.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import type { Prisma, RecoveryRequest } from '../generated/prisma/client.js';
import { PrismaService } from '../infrastructure/prisma.service.js';
import { RateLimiter } from '../infrastructure/rate-limiter.js';
import { Mailer } from '../mail/mailer.js';
import * as messages from '../mail/messages.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const METHOD = 'EMERGENCY_CONTACT' as const;
const newestRequest = { requests: { orderBy: { requestedAt: 'desc' }, take: 1 } } as const;

function describe(request: RecoveryRequest | undefined, now: number): EmergencyRequest {
  if (!request || request.status === 'CANCELLED') return null;
  const isDue = request.status === 'WAITING' && request.availableAt.getTime() <= now;
  return {
    status:
      request.status === 'APPROVED' || isDue
        ? 'released'
        : request.status === 'WAITING'
          ? 'waiting'
          : 'refused',
    requestedAt: request.requestedAt.toISOString(),
    availableAt: request.availableAt.toISOString(),
  };
}

/**
 * Emergency contacts. The server keeps the owner's vault key encrypted for the contact and hands it out
 * after the waiting time. It cannot open it. The waiting time is a rule of this file, not of the
 * encryption (T10).
 */
@Injectable()
export class EmergencyService {
  private readonly logger = new Logger(EmergencyService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ProofService) private readonly proof: ProofService,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(Mailer) private readonly mailer: Mailer,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async overview(auth: AuthContext): Promise<Emergency> {
    const now = Date.now();
    const { userId } = auth;
    const credential = await this.prisma.userCredential.findUniqueOrThrow({ where: { userId } });
    const contacts = await this.prisma.recoveryConfiguration.findMany({
      where: { userId, method: METHOD },
      include: newestRequest,
      orderBy: { createdAt: 'asc' },
    });
    const owners = await this.prisma.recoveryConfiguration.findMany({
      where: { contactUserId: userId, method: METHOD },
      include: { ...newestRequest, user: { select: { email: true } } },
      orderBy: { createdAt: 'asc' },
    });
    const { publicKey, wrappedPrivateKey } = credential;
    const common = (row: (typeof contacts)[number]) => ({
      id: row.id,
      waitingDays: row.waitingPeriodDays ?? 0,
      createdAt: row.createdAt.toISOString(),
      request: describe(row.requests[0], now),
    });
    return {
      ownKey:
        publicKey && wrappedPrivateKey
          ? {
              publicKey: toBase64Url(publicKey),
              sealedPrivateKey: toBase64Url(wrappedPrivateKey),
            }
          : null,
      contacts: contacts.map((row) => ({
        ...common(row),
        contact: toBase64Url(row.contactCiphertext ?? new Uint8Array(0)),
        keyVersion: row.keyVersion,
      })),
      owners: owners.map((row) => ({ ...common(row), email: row.user.email })),
    };
  }

  // ---------------------------------------------------------------- Being a contact

  /** Never replaces a key: owners have compared the old one. */
  async createKey(
    auth: AuthContext,
    input: z.infer<typeof contactKeyRequestSchema>,
    client: ClientInfo,
  ): Promise<void> {
    await this.proof.require(auth, input, client);
    const { userId, deviceId } = auth;
    await this.prisma.$transaction(async (db) => {
      const { count } = await db.userCredential.updateMany({
        where: { userId, publicKey: null, user: { vault: { keyVersion: input.keyVersion } } },
        data: {
          publicKey: fromBase64Url(input.publicKey),
          wrappedPrivateKey: fromBase64Url(input.sealedPrivateKey),
        },
      });
      if (count !== 1) throw new ApiException('outdated');
      await audit(db, 'emergency.key_created', { userId, deviceId, ip: client.ip });
    });
  }

  /** Everybody who named this user loses the contact, because the key can no longer open anything. */
  async removeKey(
    auth: AuthContext,
    proof: z.infer<typeof proofRequestSchema>,
    client: ClientInfo,
  ): Promise<void> {
    await this.proof.require(auth, proof, client);
    const { userId, deviceId } = auth;
    const emails = await this.prisma.$transaction(async (db) => {
      const where = { contactUserId: userId, method: METHOD };
      const rows = await db.recoveryConfiguration.findMany({
        where,
        select: { userId: true, user: { select: { email: true } } },
      });
      await db.recoveryConfiguration.deleteMany({ where });
      for (const row of rows) await notify(db, row.userId, 'emergency.unnamed');
      await db.userCredential.update({
        where: { userId },
        data: { publicKey: null, wrappedPrivateKey: null },
      });
      await audit(db, 'emergency.key_removed', { userId, deviceId, ip: client.ip });
      return rows.map(({ user }) => user.email);
    });
    for (const to of emails) this.mailer.send({ to, ...messages.contactLost() });
  }

  /** The same answer for an unknown address and for somebody who did not agree to be a contact. */
  async find(auth: AuthContext, email: string): Promise<FoundContact> {
    await this.limiter.hit(LIMITS.findContact, auth.userId);
    const user = await this.prisma.user.findFirst({
      where: { email, status: 'ACTIVE', id: { not: auth.userId } },
      include: { credential: { select: { publicKey: true } } },
    });
    const publicKey = user?.credential?.publicKey;
    if (!user || !publicKey) throw new ApiException('contact_unavailable');
    return { userId: user.id, publicKey: toBase64Url(publicKey) };
  }

  // ---------------------------------------------------------------- The owner

  async add(
    auth: AuthContext,
    input: z.infer<typeof addContactRequestSchema>,
    client: ClientInfo,
  ): Promise<void> {
    await this.proof.require(auth, input, client);
    const { userId, deviceId } = auth;
    const { contactUserId } = input;
    if (contactUserId === userId) throw new ApiException('contact_unavailable');
    const email = await this.prisma
      .$transaction(async (db) => {
        const vault = await db.vault.update({
          where: { ownerId: userId },
          data: { revision: { increment: 0 } },
        });
        if (vault.keyVersion !== input.keyVersion) throw new ApiException('outdated');
        const contact = await db.user.findFirst({
          where: {
            id: contactUserId,
            status: 'ACTIVE',
            credential: { publicKey: fromBase64Url(input.publicKey) },
          },
        });
        if (!contact) throw new ApiException('contact_unavailable');
        const count = await db.recoveryConfiguration.count({ where: { userId, method: METHOD } });
        if (count >= MAX_EMERGENCY_CONTACTS) throw new ApiException('vault_full');
        await db.recoveryConfiguration.create({
          data: {
            id: input.id,
            userId,
            method: METHOD,
            contactUserId,
            wrappedVaultKey: fromBase64Url(input.wrappedVaultKey),
            contactCiphertext: fromBase64Url(input.contact),
            keyVersion: input.keyVersion,
            waitingPeriodDays: input.waitingDays,
          },
        });
        await audit(db, 'emergency.contact_added', { userId, deviceId, ip: client.ip });
        await notify(db, contactUserId, 'emergency.named');
        return contact.email;
      })
      .catch((error: unknown) => {
        throw isUniqueViolation(error) ? new ApiException('outdated') : error;
      });
    this.mailer.send({ to: auth.email, ...messages.contactAdded(input.waitingDays) });
    this.mailer.send({ to: email, ...messages.namedAsContact(this.env.WEB_ORIGIN) });
  }

  /** By either side. The encrypted key is deleted. What the contact has already opened stays known. */
  async remove(auth: AuthContext, id: string, client: ClientInfo): Promise<void> {
    const { userId, deviceId } = auth;
    const isOwner = await this.prisma.$transaction(async (db) => {
      const row = await db.recoveryConfiguration.findFirst({
        where: { id, method: METHOD, OR: [{ userId }, { contactUserId: userId }] },
      });
      if (!row?.contactUserId) throw new NotFoundException();
      await db.recoveryConfiguration.deleteMany({ where: { id } });
      await audit(db, 'emergency.contact_removed', { userId, deviceId, ip: client.ip });
      const other = row.userId === userId ? row.contactUserId : row.userId;
      await notify(db, other, 'emergency.unnamed');
      return row.userId === userId ? null : row.userId;
    });
    if (isOwner) await this.mailTo(isOwner, messages.contactLost());
  }

  async answer(
    auth: AuthContext,
    id: string,
    input: z.infer<typeof answerRequestSchema>,
    client: ClientInfo,
  ): Promise<void> {
    if (input.allow) await this.proof.require(auth, input, client);
    const { userId, deviceId } = auth;
    const event = input.allow ? 'emergency.allowed' : 'emergency.refused';
    const contact = await this.prisma.$transaction(async (db) => {
      const row = await db.recoveryConfiguration.findFirst({
        where: { id, userId, method: METHOD },
      });
      if (!row?.contactUserId) throw new NotFoundException();
      const { count } = await db.recoveryRequest.updateMany({
        where: {
          configurationId: id,
          // Access that was given can be taken back as well.
          status: input.allow ? 'WAITING' : { in: ['WAITING', 'APPROVED'] },
        },
        data: { status: input.allow ? 'APPROVED' : 'REJECTED', resolvedAt: new Date() },
      });
      if (count !== 1) throw new ApiException('outdated');
      await audit(db, event, { userId, deviceId, ip: client.ip });
      await notify(db, row.contactUserId, event);
      return row.contactUserId;
    });
    if (input.allow) await this.mailTo(contact, messages.emergencyOpen(this.env.WEB_ORIGIN));
  }

  // ---------------------------------------------------------------- The contact

  private async named(auth: AuthContext, id: string) {
    const row = await this.prisma.recoveryConfiguration.findFirst({
      where: { id, contactUserId: auth.userId, method: METHOD, user: { status: 'ACTIVE' } },
      include: { user: { include: { vault: true } } },
    });
    if (!row?.user.vault || !row.waitingPeriodDays) throw new NotFoundException();
    return { row, owner: row.user, vault: row.user.vault, days: row.waitingPeriodDays };
  }

  async request(auth: AuthContext, id: string, client: ClientInfo): Promise<void> {
    const { owner, days } = await this.named(auth, id);
    await this.limiter.hit(LIMITS.emergencyRequest, `${auth.userId}:${id}`);
    const availableAt = new Date(Date.now() + days * DAY_MS);
    await this.prisma
      .$transaction(async (db) => {
        await db.recoveryRequest.create({ data: { configurationId: id, availableAt } });
        // In the owner's list, where a stranger's request must be seen. Without the contact's address.
        await audit(db, 'emergency.requested', { userId: owner.id, ip: client.ip });
        await notify(db, owner.id, 'emergency.requested');
      })
      .catch((error: unknown) => {
        throw isUniqueViolation(error) ? new ApiException('outdated') : error;
      });
    const text = messages.emergencyRequested(this.env.WEB_ORIGIN, auth.email, availableAt);
    this.mailer.send({ to: owner.email, ...text });
  }

  async cancel(auth: AuthContext, id: string): Promise<void> {
    await this.named(auth, id);
    const { count } = await this.prisma.recoveryRequest.updateMany({
      where: { configurationId: id, status: 'WAITING' },
      data: { status: 'CANCELLED', resolvedAt: new Date() },
    });
    if (count !== 1) throw new ApiException('outdated');
  }

  /** The owner's id, if this contact may read the vault at this moment. Checked for every request. */
  async readableOwner(auth: AuthContext, id: string): Promise<string> {
    const { owner } = await this.named(auth, id);
    await this.releaseDue({ configurationId: id });
    const open = await this.prisma.recoveryRequest.count({
      where: { configurationId: id, status: 'APPROVED' },
    });
    if (open === 0) throw new NotFoundException();
    return owner.id;
  }

  async released(auth: AuthContext, id: string, client: ClientInfo): Promise<ReleasedVault> {
    const ownerId = await this.readableOwner(auth, id);
    const { row, vault } = await this.named(auth, id);
    if (row.keyVersion !== vault.keyVersion) throw new ApiException('outdated');
    await this.prisma.$transaction(async (db) => {
      await audit(db, 'emergency.opened', { userId: ownerId, ip: client.ip });
      const recent = await db.notification.count({
        where: {
          userId: ownerId,
          type: 'emergency.opened',
          createdAt: { gt: new Date(Date.now() - DAY_MS) },
        },
      });
      if (recent === 0) await notify(db, ownerId, 'emergency.opened');
    });
    return {
      ownerId,
      vaultId: vault.id,
      keyVersion: row.keyVersion,
      wrappedVaultKey: toBase64Url(row.wrappedVaultKey),
    };
  }

  /** Also run by the cleanup, so that the owner gets the mail even if the contact never comes back. */
  async releaseDue(where: Prisma.RecoveryRequestWhereInput = {}, now = Date.now()): Promise<void> {
    const due = { status: 'WAITING', availableAt: { lte: new Date(now) } } as const;
    const rows = await this.prisma.recoveryRequest.findMany({
      where: { ...where, ...due },
      include: { configuration: true },
    });
    for (const { id, configuration } of rows) {
      const { userId, contactUserId } = configuration;
      const isMine = await this.prisma.$transaction(async (db) => {
        // A refusal at the same moment wins or loses completely.
        const { count } = await db.recoveryRequest.updateMany({
          where: { id, ...due },
          data: { status: 'APPROVED', resolvedAt: new Date(now) },
        });
        if (count !== 1) return false;
        await audit(db, 'emergency.released', { userId, ip: '' });
        await notify(db, userId, 'emergency.released');
        if (contactUserId) await notify(db, contactUserId, 'emergency.allowed');
        return true;
      });
      if (!isMine) continue;
      await this.mailTo(userId, messages.emergencyReleased(this.env.WEB_ORIGIN));
      if (contactUserId)
        await this.mailTo(contactUserId, messages.emergencyOpen(this.env.WEB_ORIGIN));
    }
    if (rows.length > 0) this.logger.log({ count: rows.length }, 'Waiting times have ended');
  }

  private async mailTo(userId: string, message: { subject: string; text: string }) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (user) this.mailer.send({ to: user.email, ...message });
  }
}
