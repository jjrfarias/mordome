ALTER TABLE "KitchenPrintAgent" ADD COLUMN "printConfig" JSONB,
 ADD COLUMN "printers" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
 ADD COLUMN "problem" TEXT;
ALTER TABLE "KitchenPrintJob" ADD COLUMN "claimId" TEXT, ADD COLUMN "parts" JSONB, ADD COLUMN "purpose" TEXT;
CREATE TABLE "PrintPairing" (
 "establishmentId" TEXT PRIMARY KEY REFERENCES "Establishment"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "id" TEXT NOT NULL UNIQUE,
 "codeHash" TEXT UNIQUE,
 "expiresAt" TIMESTAMP(3) NOT NULL,
 "computer" TEXT,
 "printers" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
 "tokenHash" TEXT UNIQUE
);
CREATE INDEX "PrintPairing_expiresAt_idx" ON "PrintPairing"("expiresAt");
ALTER TABLE "KitchenPrintJob" DROP CONSTRAINT "KitchenPrintJob_one_source",
  ADD CONSTRAINT "KitchenPrintJob_one_source" CHECK (
    num_nonnulls("orderId", "saleId", "conferenceTabId", "conferenceDeliveryOrderId", "purpose") = 1
    AND ("purpose" IS NULL OR "purpose" = 'TEST')
  );
CREATE INDEX "KitchenPrintJob_agentId_updatedAt_idx" ON "KitchenPrintJob" ("agentId", "updatedAt");
