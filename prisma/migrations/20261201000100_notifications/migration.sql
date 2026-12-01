ALTER TABLE "Token" ADD COLUMN "citizenEmail" TEXT, ADD COLUMN "citizenPhone" TEXT, ADD COLUMN "notificationConsentAt" TIMESTAMP(3);
ALTER TABLE "NotificationJob" ADD COLUMN "dedupeKey" TEXT, ADD COLUMN "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, ADD COLUMN "leaseUntil" TIMESTAMP(3), ADD COLUMN "leaseId" TEXT;
CREATE UNIQUE INDEX "NotificationJob_dedupeKey_key" ON "NotificationJob"("dedupeKey");
CREATE INDEX "NotificationJob_status_channel_nextAttemptAt_idx" ON "NotificationJob"("status", "channel", "nextAttemptAt");
-- Legacy jobs had no recipient or consent; do not send them.
UPDATE "NotificationJob" SET "status" = 'FAILED', "lastError" = 'Legacy job without consent' WHERE "status" = 'PENDING';
