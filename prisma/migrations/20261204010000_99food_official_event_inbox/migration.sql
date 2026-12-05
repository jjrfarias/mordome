CREATE TABLE "NinetyNineOfficialEvent" (
    "id" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "appShopId" TEXT NOT NULL,
    "orderId" TEXT,
    "type" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),
    "payload" JSONB NOT NULL,
    CONSTRAINT "NinetyNineOfficialEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "NinetyNineOfficialEvent_appShopId_processedAt_receivedAt_idx" ON "NinetyNineOfficialEvent"("appShopId", "processedAt", "receivedAt");
CREATE INDEX "NinetyNineOfficialEvent_orderId_occurredAt_idx" ON "NinetyNineOfficialEvent"("orderId", "occurredAt");
