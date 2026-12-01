import { businessDate, businessDayStart } from "@/lib/business-time";
import { MembershipStatus } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { getCurrentSession, isSameOrigin } from "@/lib/auth";
import { getLocalSession, isLocalAuthEnabled } from "@/lib/local-auth";
import { listLocalAudit } from "@/lib/local-audit";
import { getLocalFloor } from "@/lib/local-floor";
import { listLocalDeliveryOrders } from "@/lib/local-delivery";
import { isMarketplaceOrder, marketplaceLabel } from "@/lib/ifood-import";

async function actor() {
  const session = await getCurrentSession();
  if (!session) return null;
  const membership = await db.organizationMembership.findFirst({ where: { userId: session.user.id, organizationId: session.organization.id, status: MembershipStatus.ACTIVE } });
  return membership ? session : null;
}

function startOfToday() {
  const now = new Date();
  return businessDayStart(businessDate(now));
}

function pendingFloorPayment(tableNumber: number, tab: { id: string; name?: string | null; openedAt: Date | string; items: { active: boolean; quantity: number; sentQuantity: number; unitPrice: number }[]; orders: { status: string }[] }) {
  const items = tab.items.filter(item => item.active && item.quantity > 0);
  if (!items.length) return null;
  const subtotalCents = items.reduce((sum, item) => sum + Math.round(item.quantity * item.unitPrice * 100), 0);
  const stage = items.some(item => item.quantity > item.sentQuantity) ? "Itens por enviar"
    : tab.orders.some(order => !["READY", "DELIVERED", "CANCELLED"].includes(order.status)) ? "Aguardando cozinha" : "Pronta para cobrar";
  return { id: tab.id, tableNumber, name: tab.name ?? "", openedAt: new Date(tab.openedAt).toISOString(), subtotal: subtotalCents / 100, stage };
}

export async function GET(request: Request) {
  if (!isSameOrigin(request)) return Response.json({ error: "Origem inválida." }, { status: 403 });

  if (isLocalAuthEnabled()) {
    const session = await getLocalSession();
    if (!session) return Response.json({ error: "Não autenticado." }, { status: 401 });
    const since = startOfToday();
    const events = listLocalAudit({ organizationId: session.organization.id, establishmentId: session.establishment.id, action: "SALE_COMPLETE", limit: 500 })
      .filter(event => new Date(event.createdAt) >= since);
    const cancelled = new Set(
      listLocalAudit({ organizationId: session.organization.id, establishmentId: session.establishment.id, action: "SALE_CANCEL", limit: 500 })
        .map(event => event.entityId),
    );
    const completed = events.filter(event => !cancelled.has(event.entityId));
    const refundedBySale = new Map<string, number>();
    for (const event of listLocalAudit({ organizationId: session.organization.id, establishmentId: session.establishment.id, action: "SALE_REFUND", limit: 500 })) { const after = event.after as { amount?: number } | undefined; refundedBySale.set(event.entityId, (refundedBySale.get(event.entityId) ?? 0) + (after?.amount ?? 0)); }
    const sales = completed.map(event => {
      const after = event.after as { channel?: string; table?: number; tabName?: string; payment?: string; payments?: { method: string }[]; total?: number; items?: { productName: string; quantity: number; unitPrice?: number }[] } | undefined;
      const total = after?.total ?? 0; const refunded = refundedBySale.get(event.entityId) ?? 0;
      return { id: event.entityId, channel: after?.channel ?? "POS", table: after?.table ?? null, tabName: after?.tabName ?? "", payment: after?.payments?.map(item => item.method).join(" + ") ?? after?.payment ?? "", total, refunded, status: refunded >= total && total > 0 ? "REFUNDED" : refunded > 0 ? "PARTIALLY_REFUNDED" : "COMPLETED", completedAt: event.createdAt, items: after?.items ?? [] };
    });
    const revenueToday = sales.reduce((sum, sale) => sum + sale.total - sale.refunded, 0);
    const ranking = new Map<string, number>();
    for (const sale of sales) for (const item of sale.items) ranking.set(item.productName, (ranking.get(item.productName) ?? 0) + item.quantity);
    const floor = getLocalFloor(session.establishment.id);
    const deliveries = listLocalDeliveryOrders(session.establishment.id);
    const deliveryKitchenIds = new Set(deliveries.flatMap(delivery => delivery.kitchenOrderId ? [delivery.kitchenOrderId] : []));
    const ongoingOrders = floor.orders.filter(order => !deliveryKitchenIds.has(order.id)).length
      + deliveries.filter(delivery => delivery.status !== "DELIVERED" && delivery.status !== "CANCELLED").length;
    const pendingFloorPayments = floor.tables.flatMap(table => table.tabs.flatMap(tab => {
      const entry = pendingFloorPayment(table.number, tab);
      return entry ? [entry] : [];
    })).sort((a, b) => a.openedAt.localeCompare(b.openedAt));
    return Response.json({
      revenueToday,
      salesCountToday: sales.length,
      averageTicket: sales.length ? revenueToday / sales.length : 0,
      ongoingOrders,
      pendingFloorPayments,
      recentSales: sales.slice(-10).reverse().map(sale => ({ id: sale.id, channel: sale.channel, table: sale.table, tabName: sale.tabName, payment: sale.payment, marketplace: false, total: sale.total, refunded: sale.refunded, status: sale.status, completedAt: sale.completedAt, items: sale.items.map(item => ({ productName: item.productName, quantity: item.quantity, unitPrice: item.unitPrice ?? 0 })) })),
      ranking: [...ranking.entries()].map(([productName, quantity]) => ({ productName, quantity })).sort((a, b) => b.quantity - a.quantity).slice(0, 3),
    });
  }

  const session = await actor();
  if (!session) return Response.json({ error: "Não autenticado." }, { status: 401 });
  const since = startOfToday();

  const [sales, deliveries, openFloorTabs] = await Promise.all([
    db.sale.findMany({
      where: { organizationId: session.organization.id, establishmentId: session.establishment.id, status: { in: ["COMPLETED", "PARTIALLY_REFUNDED", "REFUNDED"] }, completedAt: { gte: since } },
      include: { items: true, payments: true, refunds: true, tab: { include: { table: true } }, deliveryOrder: { select: { origin: true } } },
      orderBy: { completedAt: "desc" },
    }),
    db.deliveryOrder.findMany({ where: { establishmentId: session.establishment.id }, select: { status: true, kitchenOrderId: true } }),
    db.tab.findMany({ where: { establishmentId: session.establishment.id, status: "OPEN", table: { isCounter: false }, items: { some: { active: true, quantity: { gt: 0 } } } }, select: { id: true, name: true, openedAt: true, table: { select: { number: true } }, items: { where: { active: true, quantity: { gt: 0 } }, select: { active: true, quantity: true, sentQuantity: true, unitPrice: true } }, orders: { select: { status: true } } } }),
  ]);
  const pendingFloorPayments = openFloorTabs.flatMap(tab => {
    const entry = pendingFloorPayment(tab.table.number, { ...tab, items: tab.items.map(item => ({ active: item.active, quantity: Number(item.quantity), sentQuantity: Number(item.sentQuantity), unitPrice: Number(item.unitPrice) })) });
    return entry ? [entry] : [];
  }).sort((a, b) => a.openedAt.localeCompare(b.openedAt));
  const deliveryKitchenIds = deliveries.flatMap(delivery => delivery.kitchenOrderId ? [delivery.kitchenOrderId] : []);
  const kitchenOrders = await db.order.count({ where: { tab: { establishmentId: session.establishment.id, status: "OPEN" }, status: { notIn: ["DELIVERED", "CANCELLED"] }, deliveryParentId: null, ...(deliveryKitchenIds.length ? { id: { notIn: deliveryKitchenIds } } : {}) } });
  const ongoingOrders = kitchenOrders + deliveries.filter(delivery => delivery.status !== "DELIVERED" && delivery.status !== "CANCELLED").length;

  const revenueToday = sales.reduce((sum, sale) => sum + Number(sale.total) - sale.refunds.reduce((refundSum, refund) => refundSum + Number(refund.amount), 0), 0);
  const ranking = new Map<string, number>();
  for (const sale of sales) for (const item of sale.items) ranking.set(item.productName, (ranking.get(item.productName) ?? 0) + Number(item.quantity));

  return Response.json({
    revenueToday,
    salesCountToday: sales.length,
    averageTicket: sales.length ? revenueToday / sales.length : 0,
    ongoingOrders,
    pendingFloorPayments,
    recentSales: sales.slice(0, 10).map(sale => ({ id: sale.id, channel: sale.channel, table: sale.tab?.table.number ?? null, tabName: sale.tab?.name ?? "", payment: sale.deliveryOrder && isMarketplaceOrder(sale.deliveryOrder.origin) ? `${marketplaceLabel(sale.deliveryOrder.origin)} (online)` : sale.payments.map(payment => payment.method).join(" + "), marketplace: Boolean(sale.deliveryOrder && isMarketplaceOrder(sale.deliveryOrder.origin)), total: Number(sale.total), refunded: sale.refunds.reduce((sum, refund) => sum + Number(refund.amount), 0), status: sale.status, completedAt: sale.completedAt, items: sale.items.map(item => ({ productName: item.productName, quantity: Number(item.quantity), unitPrice: Number(item.unitPrice) })) })),
    ranking: [...ranking.entries()].map(([productName, quantity]) => ({ productName, quantity })).sort((a, b) => b.quantity - a.quantity).slice(0, 3),
  });
}
