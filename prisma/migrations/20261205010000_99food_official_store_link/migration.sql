CREATE TABLE "NinetyNineOfficialStoreLink" (
    "id" TEXT NOT NULL,
    "establishmentId" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "appShopId" TEXT NOT NULL,
    "providerStoreId" TEXT,
    "confirmationMode" TEXT NOT NULL DEFAULT 'MANUAL',
    "active" BOOLEAN NOT NULL DEFAULT false,
    "operatorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "NinetyNineOfficialStoreLink_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "NinetyNineOfficialStoreLink_establishmentId_fkey" FOREIGN KEY ("establishmentId") REFERENCES "Establishment"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "NinetyNineOfficialStoreLink_operatorId_fkey" FOREIGN KEY ("operatorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "NinetyNineOfficialStoreLink_establishmentId_key" ON "NinetyNineOfficialStoreLink"("establishmentId");
CREATE UNIQUE INDEX "NinetyNineOfficialStoreLink_appId_appShopId_key" ON "NinetyNineOfficialStoreLink"("appId", "appShopId");
ALTER TABLE "NinetyNineOfficialStoreLink" ADD CONSTRAINT "NinetyNineOfficialStoreLink_confirmationMode_check" CHECK ("confirmationMode" IN ('MANUAL', 'AUTOMATIC'));
