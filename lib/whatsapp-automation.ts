import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { sendWhatsAppMessageWhenReady } from "@/lib/whatsapp-gateway";
import { formatWhatsAppOrderItems, parseWhatsAppAutomation, renderWhatsAppAutomation, type WhatsAppAutomation, type WhatsAppAutomationEventName } from "@/lib/whatsapp-automation-settings";

export { automationEvents, automationSchema, defaultWhatsAppAutomation, parseWhatsAppAutomation, type WhatsAppAutomation, type WhatsAppAutomationEventName } from "@/lib/whatsapp-automation-settings";

export async function readWhatsAppAutomation(establishmentId: string) {
  const connection = await db.whatsAppConnection.findUnique({ where: { establishmentId }, select: { automation: true } });
  return parseWhatsAppAutomation(connection?.automation);
}

export async function writeWhatsAppAutomation(establishmentId: string, automation: WhatsAppAutomation) {
  await db.whatsAppConnection.upsert({ where: { establishmentId }, create: { establishmentId, automation }, update: { automation } });
}

export async function dispatchDeliveryWhatsAppAutomation(orderId: string, event: WhatsAppAutomationEventName) {
  const order = await db.deliveryOrder.findUnique({ where: { id: orderId }, include: { establishment: { select: { name: true } }, items: { select: { quantity: true, productName: true, selectedOptionsSnapshot: true } } } });
  if (!order || order.origin !== "ONLINE") return;
  // Mensagens de rota/entrega não se aplicam a retirada nem consumo na loja.
  if (order.fulfillment !== "DELIVERY" && (event === "OUT_FOR_DELIVERY" || event === "DELIVERED")) return;
  if (order.fulfillment !== "PICKUP" && (event === "READY_FOR_PICKUP" || event === "PICKUP_COMPLETED")) return;
  if (event === "PICKUP_COMPLETED" && (order.status !== "DELIVERED" || !order.saleId)) return;
  if (event === "INVITE_ACCOUNT" && (order.customerAccountId || !order.accountInviteOptIn)) return;
  const automation = await readWhatsAppAutomation(order.establishmentId);
  const rule = automation[event];
  if (!rule.enabled) return;
  try {
    await db.whatsAppAutomationEvent.create({ data: { establishmentId: order.establishmentId, deliveryOrderId: order.id, event } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return;
    throw error;
  }
  try {
    await sendWhatsAppMessageWhenReady(order.establishmentId, order.customerPhone, renderWhatsAppAutomation(rule.text, {
      nome: order.customerName,
      pedido: `#${order.id.slice(-6).toUpperCase()}`,
      estabelecimento: order.establishment.name,
      itens: formatWhatsAppOrderItems(order.items),
    }));
    await db.whatsAppAutomationEvent.update({ where: { deliveryOrderId_event: { deliveryOrderId: order.id, event } }, data: { sentAt: new Date() } });
  } catch (error) {
    console.warn("WHATSAPP_AUTOMATION_FAILED", event, error instanceof Error && (error.message === "WHATSAPP_UNAVAILABLE" || error.message === "WHATSAPP_RECIPIENT_UNAVAILABLE") ? error.message : error instanceof Error ? error.name : "unknown");
    await db.whatsAppAutomationEvent.update({ where: { deliveryOrderId_event: { deliveryOrderId: order.id, event } }, data: { failedAt: new Date() } }).catch(() => {});
  }
}
