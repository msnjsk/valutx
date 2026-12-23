-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('USER', 'ADMIN');

-- CreateEnum
CREATE TYPE "DeviceType" AS ENUM ('WEB', 'BROWSER_EXTENSION', 'MOBILE');

-- CreateEnum
CREATE TYPE "RecoveryMethod" AS ENUM ('RECOVERY_KEY', 'EMERGENCY_CONTACT');

-- CreateEnum
CREATE TYPE "RecoveryRequestStatus" AS ENUM ('WAITING', 'APPROVED', 'REJECTED', 'CANCELLED', 'COMPLETED');

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "emailVerifiedAt" TIMESTAMPTZ(3),
    "status" "UserStatus" NOT NULL DEFAULT 'PENDING_VERIFICATION',
    "role" "UserRole" NOT NULL DEFAULT 'USER',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserCredential" (
    "userId" UUID NOT NULL,
    "authVerifier" TEXT NOT NULL,
    "kdfAlgorithm" VARCHAR(32) NOT NULL DEFAULT 'argon2id',
    "kdfSalt" BYTEA NOT NULL,
    "kdfMemoryKiB" INTEGER NOT NULL,
    "kdfIterations" INTEGER NOT NULL,
    "kdfParallelism" INTEGER NOT NULL,
    "credentialVersion" INTEGER NOT NULL DEFAULT 1,
    "publicKey" BYTEA,
    "wrappedPrivateKey" BYTEA,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "UserCredential_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "UserSecuritySettings" (
    "userId" UUID NOT NULL,
    "autoLockSeconds" INTEGER NOT NULL DEFAULT 300,
    "clipboardClearSeconds" INTEGER NOT NULL DEFAULT 30,
    "trashRetentionDays" INTEGER NOT NULL DEFAULT 30,
    "passwordHistoryLimit" INTEGER NOT NULL DEFAULT 20,
    "breachCheckEnabled" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "UserSecuritySettings_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "TwoFactorConfiguration" (
    "userId" UUID NOT NULL,
    "totpSecretCiphertext" BYTEA NOT NULL,
    "serverKeyVersion" INTEGER NOT NULL,
    "enabledAt" TIMESTAMPTZ(3),
    "lastAcceptedStep" BIGINT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "TwoFactorConfiguration_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "RecoveryCode" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "codeHash" TEXT NOT NULL,
    "usedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecoveryCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserDevice" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "type" "DeviceType" NOT NULL,
    "browser" VARCHAR(60),
    "os" VARCHAR(60),
    "trustedUntil" TIMESTAMPTZ(3),
    "lastActiveAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMPTZ(3),

    CONSTRAINT "UserDevice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserSession" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "deviceId" UUID NOT NULL,
    "tokenHash" BYTEA NOT NULL,
    "credentialVersion" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),

    CONSTRAINT "UserSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Vault" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "wrappedVaultKey" BYTEA NOT NULL,
    "keyVersion" INTEGER NOT NULL DEFAULT 1,
    "revision" BIGINT NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Vault_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VaultItem" (
    "id" UUID NOT NULL,
    "vaultId" UUID NOT NULL,
    "folderId" UUID,
    "ciphertext" BYTEA,
    "keyVersion" INTEGER NOT NULL,
    "revision" BIGINT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "deletedAt" TIMESTAMPTZ(3),
    "purgedAt" TIMESTAMPTZ(3),

    CONSTRAINT "VaultItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Folder" (
    "id" UUID NOT NULL,
    "vaultId" UUID NOT NULL,
    "parentId" UUID,
    "nameCiphertext" BYTEA,
    "keyVersion" INTEGER NOT NULL,
    "revision" BIGINT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "purgedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Folder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Tag" (
    "id" UUID NOT NULL,
    "vaultId" UUID NOT NULL,
    "nameCiphertext" BYTEA,
    "keyVersion" INTEGER NOT NULL,
    "revision" BIGINT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "purgedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Tag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VaultItemTag" (
    "itemId" UUID NOT NULL,
    "tagId" UUID NOT NULL,
    "vaultId" UUID NOT NULL,

    CONSTRAINT "VaultItemTag_pkey" PRIMARY KEY ("itemId","tagId")
);

-- CreateTable
CREATE TABLE "PasswordHistory" (
    "id" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "ciphertext" BYTEA NOT NULL,
    "keyVersion" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PasswordHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Attachment" (
    "id" UUID NOT NULL,
    "vaultId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "metadataCiphertext" BYTEA NOT NULL,
    "wrappedFileKey" BYTEA NOT NULL,
    "keyVersion" INTEGER NOT NULL,
    "storageKey" VARCHAR(100) NOT NULL,
    "ciphertextSize" BIGINT NOT NULL,
    "uploadedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Attachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncState" (
    "deviceId" UUID NOT NULL,
    "vaultId" UUID NOT NULL,
    "lastPulledRevision" BIGINT NOT NULL DEFAULT 0,
    "lastSyncedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SyncState_pkey" PRIMARY KEY ("deviceId","vaultId")
);

-- CreateTable
CREATE TABLE "Share" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "payloadCiphertext" BYTEA NOT NULL,
    "accessTokenHash" BYTEA NOT NULL,
    "passwordSalt" BYTEA,
    "passwordVerifier" TEXT,
    "maxAccesses" INTEGER,
    "accessCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3),
    "revokedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Share_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShareAccess" (
    "id" UUID NOT NULL,
    "shareId" UUID NOT NULL,
    "granted" BOOLEAN NOT NULL,
    "ipPrefix" VARCHAR(50),
    "accessedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShareAccess_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecoveryConfiguration" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "method" "RecoveryMethod" NOT NULL,
    "contactUserId" UUID,
    "wrappedVaultKey" BYTEA NOT NULL,
    "keyVersion" INTEGER NOT NULL,
    "waitingPeriodDays" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMPTZ(3),

    CONSTRAINT "RecoveryConfiguration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecoveryRequest" (
    "id" UUID NOT NULL,
    "configurationId" UUID NOT NULL,
    "status" "RecoveryRequestStatus" NOT NULL DEFAULT 'WAITING',
    "requestedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "availableAt" TIMESTAMPTZ(3) NOT NULL,
    "resolvedAt" TIMESTAMPTZ(3),

    CONSTRAINT "RecoveryRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" UUID NOT NULL,
    "userId" UUID,
    "event" VARCHAR(80) NOT NULL,
    "deviceId" UUID,
    "ipAddress" INET,
    "details" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "type" VARCHAR(80) NOT NULL,
    "details" JSONB,
    "readAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServerConfiguration" (
    "key" VARCHAR(100) NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ServerConfiguration_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "RecoveryCode_userId_idx" ON "RecoveryCode"("userId");

-- CreateIndex
CREATE INDEX "UserDevice_userId_idx" ON "UserDevice"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "UserDevice_id_userId_key" ON "UserDevice"("id", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "UserSession_tokenHash_key" ON "UserSession"("tokenHash");

-- CreateIndex
CREATE INDEX "UserSession_userId_idx" ON "UserSession"("userId");

-- CreateIndex
CREATE INDEX "UserSession_deviceId_idx" ON "UserSession"("deviceId");

-- CreateIndex
CREATE INDEX "UserSession_expiresAt_idx" ON "UserSession"("expiresAt");

-- CreateIndex
CREATE INDEX "Vault_ownerId_idx" ON "Vault"("ownerId");

-- CreateIndex
CREATE INDEX "VaultItem_vaultId_revision_idx" ON "VaultItem"("vaultId", "revision");

-- CreateIndex
CREATE INDEX "VaultItem_folderId_idx" ON "VaultItem"("folderId");

-- CreateIndex
CREATE INDEX "VaultItem_deletedAt_idx" ON "VaultItem"("deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "VaultItem_id_vaultId_key" ON "VaultItem"("id", "vaultId");

-- CreateIndex
CREATE INDEX "Folder_vaultId_revision_idx" ON "Folder"("vaultId", "revision");

-- CreateIndex
CREATE INDEX "Folder_parentId_idx" ON "Folder"("parentId");

-- CreateIndex
CREATE UNIQUE INDEX "Folder_id_vaultId_key" ON "Folder"("id", "vaultId");

-- CreateIndex
CREATE INDEX "Tag_vaultId_revision_idx" ON "Tag"("vaultId", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "Tag_id_vaultId_key" ON "Tag"("id", "vaultId");

-- CreateIndex
CREATE INDEX "VaultItemTag_tagId_idx" ON "VaultItemTag"("tagId");

-- CreateIndex
CREATE INDEX "PasswordHistory_itemId_createdAt_idx" ON "PasswordHistory"("itemId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Attachment_storageKey_key" ON "Attachment"("storageKey");

-- CreateIndex
CREATE INDEX "Attachment_vaultId_idx" ON "Attachment"("vaultId");

-- CreateIndex
CREATE INDEX "Attachment_itemId_idx" ON "Attachment"("itemId");

-- CreateIndex
CREATE INDEX "SyncState_vaultId_idx" ON "SyncState"("vaultId");

-- CreateIndex
CREATE UNIQUE INDEX "Share_accessTokenHash_key" ON "Share"("accessTokenHash");

-- CreateIndex
CREATE INDEX "Share_ownerId_idx" ON "Share"("ownerId");

-- CreateIndex
CREATE INDEX "Share_expiresAt_idx" ON "Share"("expiresAt");

-- CreateIndex
CREATE INDEX "ShareAccess_shareId_accessedAt_idx" ON "ShareAccess"("shareId", "accessedAt");

-- CreateIndex
CREATE INDEX "RecoveryConfiguration_userId_idx" ON "RecoveryConfiguration"("userId");

-- CreateIndex
CREATE INDEX "RecoveryConfiguration_contactUserId_idx" ON "RecoveryConfiguration"("contactUserId");

-- CreateIndex
CREATE INDEX "RecoveryRequest_configurationId_idx" ON "RecoveryRequest"("configurationId");

-- CreateIndex
CREATE INDEX "RecoveryRequest_status_availableAt_idx" ON "RecoveryRequest"("status", "availableAt");

-- CreateIndex
CREATE INDEX "AuditLog_userId_createdAt_idx" ON "AuditLog"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_event_createdAt_idx" ON "AuditLog"("event", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

-- CreateIndex
CREATE INDEX "Notification_userId_createdAt_idx" ON "Notification"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "UserCredential" ADD CONSTRAINT "UserCredential_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserSecuritySettings" ADD CONSTRAINT "UserSecuritySettings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TwoFactorConfiguration" ADD CONSTRAINT "TwoFactorConfiguration_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecoveryCode" ADD CONSTRAINT "RecoveryCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserDevice" ADD CONSTRAINT "UserDevice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserSession" ADD CONSTRAINT "UserSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserSession" ADD CONSTRAINT "UserSession_deviceId_userId_fkey" FOREIGN KEY ("deviceId", "userId") REFERENCES "UserDevice"("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Vault" ADD CONSTRAINT "Vault_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaultItem" ADD CONSTRAINT "VaultItem_vaultId_fkey" FOREIGN KEY ("vaultId") REFERENCES "Vault"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaultItem" ADD CONSTRAINT "VaultItem_folderId_vaultId_fkey" FOREIGN KEY ("folderId", "vaultId") REFERENCES "Folder"("id", "vaultId") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Folder" ADD CONSTRAINT "Folder_vaultId_fkey" FOREIGN KEY ("vaultId") REFERENCES "Vault"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Folder" ADD CONSTRAINT "Folder_parentId_vaultId_fkey" FOREIGN KEY ("parentId", "vaultId") REFERENCES "Folder"("id", "vaultId") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Tag" ADD CONSTRAINT "Tag_vaultId_fkey" FOREIGN KEY ("vaultId") REFERENCES "Vault"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaultItemTag" ADD CONSTRAINT "VaultItemTag_itemId_vaultId_fkey" FOREIGN KEY ("itemId", "vaultId") REFERENCES "VaultItem"("id", "vaultId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaultItemTag" ADD CONSTRAINT "VaultItemTag_tagId_vaultId_fkey" FOREIGN KEY ("tagId", "vaultId") REFERENCES "Tag"("id", "vaultId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PasswordHistory" ADD CONSTRAINT "PasswordHistory_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "VaultItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attachment" ADD CONSTRAINT "Attachment_vaultId_fkey" FOREIGN KEY ("vaultId") REFERENCES "Vault"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attachment" ADD CONSTRAINT "Attachment_itemId_vaultId_fkey" FOREIGN KEY ("itemId", "vaultId") REFERENCES "VaultItem"("id", "vaultId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SyncState" ADD CONSTRAINT "SyncState_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "UserDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SyncState" ADD CONSTRAINT "SyncState_vaultId_fkey" FOREIGN KEY ("vaultId") REFERENCES "Vault"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Share" ADD CONSTRAINT "Share_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShareAccess" ADD CONSTRAINT "ShareAccess_shareId_fkey" FOREIGN KEY ("shareId") REFERENCES "Share"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecoveryConfiguration" ADD CONSTRAINT "RecoveryConfiguration_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecoveryConfiguration" ADD CONSTRAINT "RecoveryConfiguration_contactUserId_fkey" FOREIGN KEY ("contactUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecoveryRequest" ADD CONSTRAINT "RecoveryRequest_configurationId_fkey" FOREIGN KEY ("configurationId") REFERENCES "RecoveryConfiguration"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Constraints that the Prisma schema language cannot express -----------------------------------

ALTER TABLE "User" ADD CONSTRAINT "User_email_normalised" CHECK ("email" = lower(btrim("email")));

-- OWASP baseline for Argon2id: 19 MiB, 2 iterations, 1 lane.
ALTER TABLE "UserCredential" ADD CONSTRAINT "UserCredential_kdf_minimum" CHECK (
  "kdfAlgorithm" = 'argon2id' AND "kdfMemoryKiB" >= 19456 AND "kdfIterations" >= 2
  AND "kdfParallelism" >= 1 AND octet_length("kdfSalt") >= 16
);

-- Purging a record destroys its ciphertext, and a live record always has one.
ALTER TABLE "VaultItem" ADD CONSTRAINT "VaultItem_tombstone"
  CHECK (("purgedAt" IS NULL) = ("ciphertext" IS NOT NULL));
ALTER TABLE "Folder" ADD CONSTRAINT "Folder_tombstone"
  CHECK (("purgedAt" IS NULL) = ("nameCiphertext" IS NOT NULL));
ALTER TABLE "Tag" ADD CONSTRAINT "Tag_tombstone"
  CHECK (("purgedAt" IS NULL) = ("nameCiphertext" IS NOT NULL));
ALTER TABLE "Folder" ADD CONSTRAINT "Folder_not_own_parent" CHECK ("parentId" <> "id");

ALTER TABLE "Share" ADD CONSTRAINT "Share_access_limit"
  CHECK ("accessCount" >= 0 AND ("maxAccesses" IS NULL OR "accessCount" <= "maxAccesses"));
ALTER TABLE "Share" ADD CONSTRAINT "Share_password_complete"
  CHECK (("passwordSalt" IS NULL) = ("passwordVerifier" IS NULL));

ALTER TABLE "RecoveryConfiguration" ADD CONSTRAINT "RecoveryConfiguration_contact" CHECK (
  ("method" = 'EMERGENCY_CONTACT') = ("contactUserId" IS NOT NULL AND "waitingPeriodDays" IS NOT NULL)
  AND "contactUserId" IS DISTINCT FROM "userId"
);
