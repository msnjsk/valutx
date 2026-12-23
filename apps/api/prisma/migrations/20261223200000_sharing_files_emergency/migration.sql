-- Phase 8. No row of these tables exists before: the features were not built.

ALTER TABLE "UserSecuritySettings" ADD COLUMN "shareMailEnabled" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "Share"
  ADD COLUMN "infoCiphertext" BYTEA NOT NULL,
  ADD COLUMN "keyVersion" INTEGER NOT NULL;
ALTER TABLE "Share" ADD CONSTRAINT "Share_token_hash" CHECK (octet_length("accessTokenHash") = 32);

ALTER TABLE "Attachment" ADD CONSTRAINT "Attachment_size" CHECK ("ciphertextSize" >= 56);

ALTER TABLE "RecoveryConfiguration"
  DROP COLUMN "revokedAt",
  ADD COLUMN "contactCiphertext" BYTEA;
ALTER TABLE "RecoveryConfiguration" ADD CONSTRAINT "RecoveryConfiguration_contact_content"
  CHECK (("method" = 'EMERGENCY_CONTACT') = ("contactCiphertext" IS NOT NULL));
ALTER TABLE "RecoveryConfiguration" ADD CONSTRAINT "RecoveryConfiguration_waiting"
  CHECK ("waitingPeriodDays" IS NULL OR "waitingPeriodDays" BETWEEN 1 AND 30);
-- A person is named once by the same owner.
CREATE UNIQUE INDEX "RecoveryConfiguration_one_per_contact"
  ON "RecoveryConfiguration" ("userId", "contactUserId") WHERE "method" = 'EMERGENCY_CONTACT';
-- One open request at a time, also when two arrive together.
CREATE UNIQUE INDEX "RecoveryRequest_one_open"
  ON "RecoveryRequest" ("configurationId") WHERE "status" IN ('WAITING', 'APPROVED');

ALTER TABLE "UserCredential" ADD CONSTRAINT "UserCredential_contact_key" CHECK (
  ("publicKey" IS NULL) = ("wrappedPrivateKey" IS NULL)
  AND ("publicKey" IS NULL OR octet_length("publicKey") = 32)
);
