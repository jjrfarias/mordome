import { z } from "zod";
import { getCurrentSession, isSameOrigin } from "@/lib/auth";
import { db } from "@/lib/db";
import { process99FoodEvent } from "@/lib/99food-official-processing";

export async function GET() {
  const session = await getCurrentSession();
  if (!session?.canOperateDelivery) return Response.json({ error: "Acesso negado." }, { status: 403 });
  const link = await db.ninetyNineOfficialStoreLink.findUnique({ where: { establishmentId: session.establishment.id } });
  if (!link?.active || !link.activatedAt || link.confirmationMode !== "MANUAL") return Response.json({ orders: [] });
  const events = await db.ninetyNineOfficialEvent.findMany({ where: {
    appId: link.appId, appShopId: link.appShopId, processedAt: null,
    OR: [
      { type: "orderNew", occurredAt: { gt: new Date(Math.max(link.activatedAt.getTime(), Date.now() - 300_000)) } },
      { type: "orderConfirm", occurredAt: { gte: link.activatedAt } },
    ], orderId: { not: null },
  }, select: { id: true, orderId: true, type: true, occurredAt: true }, orderBy: { occurredAt: "desc" }, take: 50 });
  const byOrder = new Map<string, typeof events[number]>();
  for (const event of events) if (event.orderId && !byOrder.has(event.orderId)) byOrder.set(event.orderId, event);
  const orders = [...byOrder.values()];
  return Response.json({ orders });
}

export async function POST(request: Request) {
  if (!request.headers.get("origin") || !isSameOrigin(request)) return Response.json({ error: "Origem inválida." }, { status: 403 });
  const session = await getCurrentSession();
  if (!session?.canOperateDelivery) return Response.json({ error: "Acesso negado." }, { status: 403 });
  const parsed = z.object({ eventId: z.string().regex(/^[\da-f]{64}$/) }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Pedido inválido." }, { status: 400 });
  const link = await db.ninetyNineOfficialStoreLink.findUnique({ where: { establishmentId: session.establishment.id } });
  const event = await db.ninetyNineOfficialEvent.findUnique({ where: { id: parsed.data.eventId } });
  if (!link?.active || !link.activatedAt || link.confirmationMode !== "MANUAL" || !event || !["orderNew", "orderConfirm"].includes(event.type) || event.occurredAt < link.activatedAt ||
      event.appId !== link.appId || event.appShopId !== link.appShopId || !event.orderId) {
    return Response.json({ error: "Pedido indisponível para esta unidade." }, { status: 409 });
  }
  try {
    const result = await process99FoodEvent(db, event.id, true);
    return result.processed ? Response.json({ ok: true, orderId: result.imported?.orderId }) : Response.json({ error: "Pedido já processado ou indisponível." }, { status: 409 });
  } catch (cause) {
    const message = cause instanceof Error && cause.message === "Prazo de confirmação da 99Food expirou." ? cause.message : "A 99Food não confirmou o pedido. Confira no Gestor e tente novamente.";
    console.error({ event: "99food_manual_confirmation_failed", eventId: event.id });
    return Response.json({ error: message }, { status: 409 });
  }
}
