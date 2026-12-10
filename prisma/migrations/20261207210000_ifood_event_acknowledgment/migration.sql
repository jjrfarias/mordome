ALTER TABLE "IfoodOfficialEvent" ADD COLUMN "acknowledgedAt" TIMESTAMP(3);
CREATE INDEX "IfoodOfficialEvent_acknowledgedAt_receivedAt_idx" ON "IfoodOfficialEvent"("acknowledgedAt", "receivedAt");
