import { Prisma, type PrismaClient } from "../generated/prisma/client.ts";
import { getCounterTable } from "./counter-table.ts";
import { ifoodRequestId } from "./ifood-import.ts";
import { normalizeIfoodOfficialOrder } from "./ifood-official-order.ts";

type Actor = { establishmentId: string; organizationId: string; userId: string };
type OfficialOrder = ReturnType<typeof normalizeIfoodOfficialOrder>;

export async function importIfoodOfficialOrder(db: PrismaClient, actor: Actor, order: OfficialOrder) {
  const clientRequestId = ifoodRequestId(order.externalId, "IFOOD");
  const where = { establishmentId_clientRequestId: { establishmentId: actor.establishmentId, clientRequestId } };
  const existing = await db.deliveryOrder.findUnique({ where });
  if (existing) return { orderId: existing.id, kitchenOrderId: existing.kitchenOrderId, duplicate: true };
  const payment = order.pendingCents > 0 ? "COBRAR CONFORME O IFOOD" : "PAGO NO IFOOD — NÃO COBRAR";
  const notes = [
    `iFood #${order.displayId} · ${payment}`,
    `Total do pedido: R$ ${(order.orderAmountCents / 100).toFixed(2)}; benefícios: R$ ${(order.benefitsCents / 100).toFixed(2)}.`,
    order.pickupCode ? `Código de retirada: ${order.pickupCode}` : "",
    order.notes,
    "Pedido recebido pela API oficial; confira cobrança e entrega no iFood.",
  ].filter(Boolean).join("\n");
  try {
    return await db.$transaction(async tx => {
      const created = await tx.deliveryOrder.create({ data: {
        establishmentId: actor.establishmentId, createdById: actor.userId, clientRequestId,
        origin: "IFOOD", customerName: order.customerName, customerPhone: order.customerPhone, address: order.address,
        fulfillment: order.fulfillment, notes, deliveryFee: order.deliveryFeeCents / 100,
        ifoodImport: { version: 2, provider: "IFOOD", ...order } as Prisma.InputJsonValue,
        items: { create: order.items.map(item => ({ productName: item.name, quantity: item.quantity,
          unitPrice: Math.round(item.lineTotalCents / item.quantity) / 100,
          selectedOptionsSnapshot: item.details ? [{ optionName: item.details }] : Prisma.JsonNull,
        })) },
      } });
      const table = await getCounterTable(tx, actor.establishmentId);
      const tab = await tx.tab.create({ data: { establishmentId: actor.establishmentId, tableId: table.id, openedById: actor.userId, name: `iFood #${order.displayId}` } });
      const tabItems = await Promise.all(order.items.map(item => tx.tabItem.create({ data: {
        tabId: tab.id, addedById: actor.userId, productName: item.name, quantity: item.quantity,
        sentQuantity: item.quantity, unitPrice: Math.round(item.lineTotalCents / item.quantity) / 100,
        notes: item.observations || null,
        selectedOptionsSnapshot: item.details ? [{ optionName: item.details }] : Prisma.JsonNull,
      } })));
      const kitchen = await tx.order.create({ data: { tabId: tab.id, sentById: actor.userId,
        items: { create: tabItems.map(item => ({ tabItemId: item.id, productName: item.productName, quantity: item.quantity })) },
        statusHistory: { create: { status: "RECEIVED", actorId: actor.userId } },
      } });
      await tx.deliveryOrder.update({ where: { id: created.id }, data: { kitchenOrderId: kitchen.id } });
      await tx.auditEvent.create({ data: { organizationId: actor.organizationId, establishmentId: actor.establishmentId, actorId: actor.userId,
        action: "ORDER_SENT", entityType: "Order", entityId: kitchen.id, reason: `Pedido iFood #${order.displayId} recebido pela API oficial`,
        after: { deliveryOrderId: created.id, externalId: order.externalId, merchantId: order.merchantId, tabId: tab.id, orderAmountCents: order.orderAmountCents },
      } });
      return { orderId: created.id, kitchenOrderId: kitchen.id, duplicate: false };
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const duplicate = await db.deliveryOrder.findUnique({ where });
      if (duplicate) return { orderId: duplicate.id, kitchenOrderId: duplicate.kitchenOrderId, duplicate: true };
    }
    throw error;
  }
}
