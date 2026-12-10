CREATE TABLE "IfoodOfficialEvent" (
    "id" TEXT NOT NULL,
    "merchantId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "fullCode" TEXT,
    "category" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),
    "payload" JSONB NOT NULL,
    CONSTRAINT "IfoodOfficialEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "IfoodOfficialEvent_merchantId_processedAt_receivedAt_idx" ON "IfoodOfficialEvent"("merchantId", "processedAt", "receivedAt");
CREATE INDEX "IfoodOfficialEvent_orderId_occurredAt_idx" ON "IfoodOfficialEvent"("orderId", "occurredAt");
