ALTER TABLE "WhatsAppConnection" ADD COLUMN "serviceOpen" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "WhatsAppConnection" ADD COLUMN "serviceClosedAt" TIMESTAMP(3);
