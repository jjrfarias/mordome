import { MembershipStatus, Prisma } from "@/generated/prisma/client";
import { requestAuditMetadata } from "@/lib/audit";
import { getCurrentSession, isSameOrigin } from "@/lib/auth";
import { db } from "@/lib/db";
import { ifoodCaptureSchema, isMarketplaceOrder, marketplaceLabel } from "@/lib/ifood-import";
import { ifoodOfficialStoredSchema } from "@/lib/ifood-official-order";
import { isLocalAuthEnabled } from "@/lib/local-auth";
import { z } from "zod";

const schema = z.object({ orderId: z.string().min(1), confirmedTotalCents: z.number().int().positive(), paymentConfirmed: z.literal(true) });

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return Response.json({ error: "Origem inválida." }, { status: 403 });
  if (isLocalAuthEnabled()) return Response.json({ error: "Registro disponível apenas no servidor." }, { status: 409 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Confirme o valor pago no Gestor." }, { status: 400 });
  const session = await getCurrentSession();
  if (!session) return Response.json({ error: "Não autenticado." }, { status: 401 });
  if (!session.canOperateDelivery) return Response.json({ error: "Acesso negado ao delivery." }, { status: 403 });
  const membership = await db.organizationMembership.findFirst({ where: { userId: session.user.id, organizationId: session.organization.id, status: MembershipStatus.ACTIVE } });
  if (!membership) return Response.json({ error: "Acesso negado." }, { status: 403 });

  try {
    const result = await db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`delivery:${parsed.data.orderId}`}))`;
      const order = await tx.deliveryOrder.findFirst({ where: { id: parsed.data.orderId, establishmentId: session.establishment.id }, include: { items: true } });
      if (!order || !isMarketplaceOrder(order.origin) || order.status !== "DELIVERED" || order.saleId) throw new Error("ORDER_NOT_ELIGIBLE");
      if (ifoodOfficialStoredSchema.safeParse(order.ifoodImport).success) throw new Error("OFFICIAL_FINANCE_PENDING");
      const capture = ifoodCaptureSchema.safeParse(order.ifoodImport);
      if (!capture.success || capture.data.subtotalCents !== parsed.data.confirmedTotalCents || capture.data.items.reduce((sum, item) => sum + item.lineTotalCents, 0) !== parsed.data.confirmedTotalCents) throw new Error("TOTAL_MISMATCH");
      if (order.items.length !== capture.data.items.length) throw new Error("TOTAL_MISMATCH");
      const kitchen = order.kitchenOrderId ? await tx.order.findUnique({ where: { id: order.kitchenOrderId }, include: { tab: true } }) : null;
      if (kitchen && kitchen.tab.status !== "OPEN") throw new Error("ORDER_NOT_ELIGIBLE");
      const amount = parsed.data.confirmedTotalCents / 100;
      const sale = await tx.sale.create({ data: {
        organizationId: session.organization.id, establishmentId: session.establishment.id,
        operatorId: session.user.id, idempotencyKey: `marketplace-paid:${order.id}`,
        channel: "DELIVERY", subtotal: amount, total: amount, printReceipt: false,
        items: { create: capture.data.items.map(item => ({ productName: item.name, quantity: item.quantity, unitPrice: Math.round(item.lineTotalCents / item.quantity) / 100, total: item.lineTotalCents / 100 })) },
        payments: { create: { method: "OTHER", amount } },
      } });
      await tx.deliveryOrder.update({ where: { id: order.id }, data: { saleId: sale.id } });
      if (kitchen) await tx.tab.update({ where: { id: kitchen.tabId }, data: { status: "PAID", closedAt: new Date(), saleId: sale.id } });
      await tx.auditEvent.create({ data: {
        organizationId: session.organization.id, establishmentId: session.establishment.id, actorId: session.user.id,
        action: "SALE_COMPLETE", entityType: "Sale", entityId: sale.id,
        reason: `Pagamento confirmado no Gestor do ${marketplaceLabel(order.origin)} #${capture.data.displayId}`,
        after: { channel: "DELIVERY", deliveryOrderId: order.id, origin: order.origin, grossItemsTotal: amount, payment: "PLATFORM_CONFIRMED", platformPayoutUnknown: true },
        ...requestAuditMetadata(request),
      } });
      return { id: sale.id, total: amount };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return Response.json({ sale: result });
  } catch (error) {
    if (error instanceof Error && error.message === "OFFICIAL_FINANCE_PENDING") return Response.json({ error: "Pedido recebido pela API oficial. O registro financeiro aguarda conciliação dos benefícios e do repasse do iFood." }, { status: 409 });
    if (error instanceof Error && error.message === "TOTAL_MISMATCH") return Response.json({ error: "O valor capturado difere do total informado. Confira o pedido no Gestor." }, { status: 409 });
    if (error instanceof Error && error.message === "ORDER_NOT_ELIGIBLE") return Response.json({ error: "O pedido já foi registrado ou ainda não foi concluído." }, { status: 409 });
    return Response.json({ error: "Não foi possível registrar a venda. Atualize a tela e tente novamente." }, { status: 500 });
  }
}
