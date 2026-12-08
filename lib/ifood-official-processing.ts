import type { PrismaClient } from "@/generated/prisma/client";
import { IfoodOfficialApi } from "./ifood-official-api.ts";
import { importIfoodOfficialOrder } from "./ifood-official-import-service.ts";
import { normalizeIfoodOfficialOrder } from "./ifood-official-order.ts";
import { ifoodRequestId } from "./ifood-import.ts";
import { linkedKitchen, setKitchenStage } from "./delivery-kitchen.ts";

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
  if (code === "CAN" || code === "CANCELLED") {
    const result = await db.$transaction(async tx => {
      const order = await tx.deliveryOrder.findUnique({ where: {
        establishmentId_clientRequestId: {
          establishmentId: link.establishmentId, clientRequestId: ifoodRequestId(event.orderId, "IFOOD"),
        },
      } });
      if (order?.origin === "IFOOD" && order.status !== "CANCELLED" && order.status !== "DELIVERED") {
        await tx.deliveryOrder.update({ where: { id: order.id }, data: { status: "CANCELLED" } });
        const establishment = await tx.establishment.findUnique({ where: { id: link.establishmentId }, select: { organizationId: true } });
        if (!establishment) throw new Error("Unidade vinculada ao iFood não existe.");
        if (order.kitchenOrderId) {
          const kitchen = await setKitchenStage(tx, {
            establishmentId: link.establishmentId, organizationId: establishment.organizationId, actorId: link.operatorId,
          }, order.kitchenOrderId, "CANCELLED", "Cancelado no iFood");
          if (kitchen) await tx.tab.updateMany({ where: { id: kitchen.tabId, status: "OPEN" }, data: { status: "CANCELLED", closedAt: new Date() } });
        }
        await tx.auditEvent.create({ data: {
          organizationId: establishment.organizationId, establishmentId: link.establishmentId, actorId: link.operatorId,
          action: "UPDATE", entityType: "DeliveryOrder", entityId: order.id,
          reason: "Pedido cancelado no iFood", before: { status: order.status }, after: { status: "CANCELLED", eventId: event.id },
        } });
      }
      await tx.ifoodOfficialEvent.update({ where: { id: event.id }, data: { processedAt: new Date() } });
      return Boolean(order && order.origin === "IFOOD");
    });
    return { processed: true, cancelled: result };
  }
  const providerStages: Record<string, { delivery?: "PREPARING" | "OUT_FOR_DELIVERY" | "DELIVERED"; kitchen: "PREPARING" | "READY" | "DELIVERED" }> = {
    SPS: { delivery: "PREPARING", kitchen: "PREPARING" }, SEPARATION_STARTED: { delivery: "PREPARING", kitchen: "PREPARING" },
    SPE: { kitchen: "READY" }, SEPARATION_ENDED: { kitchen: "READY" },
    RTP: { kitchen: "READY" }, READY_TO_PICKUP: { kitchen: "READY" },
    DSP: { delivery: "OUT_FOR_DELIVERY", kitchen: "DELIVERED" }, DISPATCHED: { delivery: "OUT_FOR_DELIVERY", kitchen: "DELIVERED" },
    CON: { delivery: "DELIVERED", kitchen: "DELIVERED" }, CONCLUDED: { delivery: "DELIVERED", kitchen: "DELIVERED" },
  };
  const stage = providerStages[code];
  if (stage) {
    const synchronized = await db.$transaction(async tx => {
      const order = await tx.deliveryOrder.findUnique({ where: {
        establishmentId_clientRequestId: {
          establishmentId: link.establishmentId, clientRequestId: ifoodRequestId(event.orderId, "IFOOD"),
        },
      } });
      if (!order || order.origin !== "IFOOD") return false;
      if (order.status !== "CANCELLED" && order.status !== "DELIVERED") {
        const establishment = await tx.establishment.findUnique({ where: { id: link.establishmentId }, select: { organizationId: true } });
        if (!establishment) throw new Error("Unidade vinculada ao iFood não existe.");
        const nextDelivery = stage.delivery === "PREPARING" && order.status !== "RECEIVED" ? null : stage.delivery;
        if (nextDelivery && order.status !== nextDelivery) {
          await tx.deliveryOrder.update({ where: { id: order.id }, data: { status: nextDelivery } });
          await tx.auditEvent.create({ data: {
            organizationId: establishment.organizationId, establishmentId: link.establishmentId, actorId: link.operatorId,
            action: "UPDATE", entityType: "DeliveryOrder", entityId: order.id,
            reason: `Estado atualizado pelo iFood (${code})`, before: { status: order.status }, after: { status: nextDelivery, eventId: event.id },
          } });
        }
        if (order.kitchenOrderId) {
          const kitchen = await linkedKitchen(tx, link.establishmentId, order.kitchenOrderId);
          const rank = { RECEIVED: 0, PREPARING: 1, READY: 2, DELIVERED: 3, CANCELLED: 4 };
          if (kitchen && kitchen.status !== "CANCELLED" && rank[stage.kitchen] > rank[kitchen.status]) {
            await setKitchenStage(tx, {
              establishmentId: link.establishmentId, organizationId: establishment.organizationId, actorId: link.operatorId,
            }, order.kitchenOrderId, stage.kitchen, `Estado recebido do iFood (${code})`);
          }
        }
      }
      await tx.ifoodOfficialEvent.update({ where: { id: event.id }, data: { processedAt: new Date() } });
      return true;
    });
    return { processed: synchronized, synchronized };
  }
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
    const cancelled = await db.ifoodOfficialEvent.findFirst({ where: {
      merchantId: event.merchantId, orderId: event.orderId,
      OR: [{ code: "CAN" }, { fullCode: "CANCELLED" }],
    }, select: { id: true } });
    if (cancelled) {
      await db.ifoodOfficialEvent.update({ where: { id: event.id }, data: { processedAt: new Date() } });
      return { processed: true, skippedCancelled: true };
    }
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
