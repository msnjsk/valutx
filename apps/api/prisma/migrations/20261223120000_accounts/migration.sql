-- DropIndex
DROP INDEX "RecoveryCode_userId_idx";

-- DropIndex
DROP INDEX "Vault_ownerId_idx";

-- AlterTable
ALTER TABLE "RecoveryCode" ALTER COLUMN "codeHash" SET DATA TYPE VARCHAR(64);

-- AlterTable
ALTER TABLE "RecoveryConfiguration" ADD COLUMN     "verifier" BYTEA;

-- AlterTable
ALTER TABLE "UserDevice" ADD COLUMN     "tokenHash" BYTEA NOT NULL;

-- CreateTable
CREATE TABLE "EmailVerification" (
    "id" UUID NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "tokenHash" BYTEA NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "EmailVerification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EmailVerification_email_key" ON "EmailVerification"("email");

-- CreateIndex
CREATE UNIQUE INDEX "EmailVerification_tokenHash_key" ON "EmailVerification"("tokenHash");

-- CreateIndex
CREATE INDEX "EmailVerification_expiresAt_idx" ON "EmailVerification"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "RecoveryCode_userId_codeHash_key" ON "RecoveryCode"("userId", "codeHash");

-- CreateIndex
CREATE UNIQUE INDEX "UserDevice_tokenHash_key" ON "UserDevice"("tokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "Vault_ownerId_key" ON "Vault"("ownerId");


-- Constraints that the Prisma schema language cannot express -----------------------------------

ALTER TABLE "EmailVerification" ADD CONSTRAINT "EmailVerification_email_normalised"
  CHECK ("email" = lower(btrim("email")));

-- Exactly the profiles of packages/crypto/src/kdf-profiles.ts.
ALTER TABLE "UserCredential" DROP CONSTRAINT "UserCredential_kdf_minimum";
ALTER TABLE "UserCredential" ADD CONSTRAINT "UserCredential_kdf_profile" CHECK (
  "kdfAlgorithm" = 'argon2id' AND "kdfMemoryKiB" IN (65536, 131072) AND "kdfIterations" = 3
  AND "kdfParallelism" = 1 AND octet_length("kdfSalt") = 16
);

-- A recovery key can be checked by the server; an emergency contact has no such key.
ALTER TABLE "RecoveryConfiguration" ADD CONSTRAINT "RecoveryConfiguration_verifier" CHECK (
  ("method" = 'RECOVERY_KEY') = ("verifier" IS NOT NULL)
  AND ("verifier" IS NULL OR octet_length("verifier") = 32)
);
-- At most one active recovery key for each account.
CREATE UNIQUE INDEX "RecoveryConfiguration_one_key" ON "RecoveryConfiguration" ("userId")
  WHERE "method" = 'RECOVERY_KEY' AND "revokedAt" IS NULL;
