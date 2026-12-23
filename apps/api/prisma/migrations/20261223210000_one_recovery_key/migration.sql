-- The migration before removed "revokedAt", which was never used, and with it this index.
CREATE UNIQUE INDEX "RecoveryConfiguration_one_recovery_key"
  ON "RecoveryConfiguration" ("userId") WHERE "method" = 'RECOVERY_KEY';
