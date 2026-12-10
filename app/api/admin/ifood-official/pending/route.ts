import { getCurrentSession, isSameOrigin } from "@/lib/auth";
import { db } from "@/lib/db";
import { IfoodOfficialApi } from "@/lib/ifood-official-api";
import { normalizeIfoodOfficialOrder } from "@/lib/ifood-official-order";
import { isLocalAuthEnabled } from "@/lib/local-auth";
import { z } from "zod";

const bodySchema = z.object({ eventId: z.uuid() });

async function context(request: Request) {
  if (!isSameOrigin(request) || isLocalAuthEnabled()) return null;
  const session = await getCurrentSession();
  if (!session?.canManageIntegrations) return null;
  const link = await db.ifoodMerchantLink.findUnique({ where: { establishmentId: session.establishment.id } });
  return { session, link };
}

export async function GET(request: Request) {
  const ctx = await context(request);
  if (!ctx) return Response.json({ error: "Acesso negado." }, { status: 403 });
  if (!ctx.link?.active) return Response.json({ orders: [] });
  const events = await db.ifoodOfficialEvent.findMany({ where: {
    merchantId: ctx.link.merchantId, processedAt: null,
    OR: [{ code: "PLC" }, { fullCode: "PLACED" }],
    occurredAt: { gt: new Date(Date.now() - 8 * 60_000) },
  }, orderBy: { occurredAt: "asc" }, take: 10 });
  const clientId = process.env.IFOOD_CLIENT_ID;
  const clientSecret = process.env.IFOOD_CLIENT_SECRET;
  if (!clientId || !clientSecret) return Response.json({ error: "Credenciais do iFood ausentes." }, { status: 503 });
  const api = new IfoodOfficialApi({ clientId, clientSecret });
  const orders = await Promise.all(events.map(async event => {
    try {
      const detail = normalizeIfoodOfficialOrder(await api.getOrder(event.orderId));
      if (detail.merchantId.toLowerCase() !== ctx.link!.merchantId.toLowerCase() || detail.externalId.toLowerCase() !== event.orderId.toLowerCase()) return null;
      return { eventId: event.id, orderId: event.orderId, displayId: detail.displayId, receivedAt: event.receivedAt,
        customerName: detail.customerName, items: detail.items.map(item => `${item.quantity}× ${item.name}${item.details ? ` (${item.details})` : ""}`),
        totalCents: detail.orderAmountCents, pendingCents: detail.pendingCents };
    } catch { return null; }
  }));
  return Response.json({ orders: orders.filter(order => order !== null) });
}

export async function POST(request: Request) {
  if (!request.headers.get("origin")) return Response.json({ error: "Origem inválida." }, { status: 403 });
  const ctx = await context(request);
  if (!ctx) return Response.json({ error: "Acesso negado." }, { status: 403 });
  if (!ctx.link?.active || ctx.link.confirmationMode !== "MANUAL") return Response.json({ error: "Confirmação manual indisponível nesta loja." }, { status: 409 });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Evento inválido." }, { status: 400 });
  const event = await db.ifoodOfficialEvent.findFirst({ where: { id: parsed.data.eventId, merchantId: ctx.link.merchantId, processedAt: null, OR: [{ code: "PLC" }, { fullCode: "PLACED" }] } });
  if (!event) return Response.json({ error: "Pedido pendente não encontrado." }, { status: 404 });
  if (Date.now() - event.occurredAt.getTime() >= 8 * 60_000) return Response.json({ error: "Prazo de confirmação do iFood expirou." }, { status: 409 });
  const clientId = process.env.IFOOD_CLIENT_ID;
  const clientSecret = process.env.IFOOD_CLIENT_SECRET;
  if (!clientId || !clientSecret) return Response.json({ error: "Credenciais do iFood ausentes." }, { status: 503 });
  try {
    const api = new IfoodOfficialApi({ clientId, clientSecret });
    const order = normalizeIfoodOfficialOrder(await api.getOrder(event.orderId));
    if (order.merchantId.toLowerCase() !== ctx.link.merchantId.toLowerCase() || order.externalId.toLowerCase() !== event.orderId.toLowerCase()) return Response.json({ error: "Pedido não pertence à loja vinculada." }, { status: 409 });
    await api.confirmOrder(event.orderId);
    await db.ifoodOfficialEvent.update({ where: { id: event.id }, data: { processedAt: new Date() } });
    return Response.json({ confirmed: true, awaitingProviderEvent: true });
  } catch {
    console.error({ event: "ifood_manual_confirmation_failed", eventId: event.id });
    return Response.json({ error: "O iFood não confirmou o pedido. Consulte o estado no Gestor." }, { status: 502 });
  }
}
