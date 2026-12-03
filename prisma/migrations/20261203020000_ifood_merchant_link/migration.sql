CREATE TABLE "IfoodMerchantLink" (
    "merchantId" TEXT NOT NULL,
    "establishmentId" TEXT NOT NULL,
    "operatorId" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "IfoodMerchantLink_pkey" PRIMARY KEY ("merchantId")
);

CREATE UNIQUE INDEX "IfoodMerchantLink_establishmentId_key" ON "IfoodMerchantLink"("establishmentId");
ALTER TABLE "IfoodMerchantLink" ADD CONSTRAINT "IfoodMerchantLink_establishmentId_fkey" FOREIGN KEY ("establishmentId") REFERENCES "Establishment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "IfoodMerchantLink" ADD CONSTRAINT "IfoodMerchantLink_operatorId_fkey" FOREIGN KEY ("operatorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
