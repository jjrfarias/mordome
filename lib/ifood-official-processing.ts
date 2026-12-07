import type { PrismaClient } from "@/generated/prisma/client";
import { IfoodOfficialApi } from "./ifood-official-api.ts";
import { importIfoodOfficialOrder } from "./ifood-official-import-service.ts";
import { normalizeIfoodOfficialOrder } from "./ifood-official-order.ts";

function api() {
  const clientId = process.env.IFOOD_CLIENT_ID;
  const clientSecret = process.env.IFOOD_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error("Credenciais do iFood ausentes.");
  return new IfoodOfficialApi({ clientId, clientSecret });
}

export async function processIfoodOfficialEvent(db: PrismaClient, eventId: string) {
  const event = await db.ifoodOfficialEvent.findUnique({ where: { id: eventId } });
  if (!event || event.processedAt) return { processed: false };
  const link = await db.ifoodMerchantLink.findUnique({ where: { merchantId: event.merchantId } });
  if (!link?.active) return { processed: false };
  const code = event.fullCode || event.code;
  if (code === "PLC" || code === "PLACED") {
    if (link.confirmationMode !== "AUTOMATIC") return { processed: false };
    if (Date.now() - event.occurredAt.getTime() >= 8 * 60_000) throw new Error("Prazo de confirmação do iFood expirou.");
    const client = api();
    const order = normalizeIfoodOfficialOrder(await client.getOrder(event.orderId));
    if (order.merchantId.toLowerCase() !== link.merchantId.toLowerCase() || order.externalId.toLowerCase() !== event.orderId.toLowerCase()) throw new Error("Pedido não pertence à loja vinculada.");
    await client.confirmOrder(event.orderId);
    // The 202 response only queues confirmation. Import after the CFM event.
    await db.ifoodOfficialEvent.update({ where: { id: event.id }, data: { processedAt: new Date() } });
    return { processed: true, confirmed: true };
  }
  if (code === "CFM" || code === "CONFIRMED") {
    const order = normalizeIfoodOfficialOrder(await api().getOrder(event.orderId));
    if (order.merchantId.toLowerCase() !== link.merchantId.toLowerCase() || order.externalId.toLowerCase() !== event.orderId.toLowerCase()) throw new Error("Pedido não pertence à loja vinculada.");
    const establishment = await db.establishment.findUnique({ where: { id: link.establishmentId }, select: { organizationId: true } });
    if (!establishment) throw new Error("Unidade vinculada ao iFood não existe.");
    const imported = await importIfoodOfficialOrder(db, { establishmentId: link.establishmentId, organizationId: establishment.organizationId, userId: link.operatorId }, order);
    await db.ifoodOfficialEvent.update({ where: { id: event.id }, data: { processedAt: new Date() } });
    await db.ifoodOfficialEvent.updateMany({ where: { merchantId: event.merchantId, orderId: event.orderId, processedAt: null, OR: [{ code: "PLC" }, { fullCode: "PLACED" }] }, data: { processedAt: new Date() } });
    return { processed: true, imported };
  }
  return { processed: false };
}
