CREATE TABLE "WhatsAppKnowledge" (
  "id" TEXT NOT NULL,
  "establishmentId" TEXT NOT NULL,
  "question" VARCHAR(500) NOT NULL,
  "answer" VARCHAR(1500) NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WhatsAppKnowledge_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "WhatsAppKnowledge_establishmentId_active_idx" ON "WhatsAppKnowledge"("establishmentId", "active");
ALTER TABLE "WhatsAppKnowledge" ADD CONSTRAINT "WhatsAppKnowledge_establishmentId_fkey" FOREIGN KEY ("establishmentId") REFERENCES "Establishment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "WhatsAppQuestion" (
  "id" TEXT NOT NULL,
  "establishmentId" TEXT NOT NULL,
  "phone" VARCHAR(20) NOT NULL,
  "question" VARCHAR(500) NOT NULL,
  "status" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  "answer" VARCHAR(1500),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolvedAt" TIMESTAMP(3),
  CONSTRAINT "WhatsAppQuestion_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "WhatsAppQuestion_establishmentId_status_createdAt_idx" ON "WhatsAppQuestion"("establishmentId", "status", "createdAt");
ALTER TABLE "WhatsAppQuestion" ADD CONSTRAINT "WhatsAppQuestion_establishmentId_fkey" FOREIGN KEY ("establishmentId") REFERENCES "Establishment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
