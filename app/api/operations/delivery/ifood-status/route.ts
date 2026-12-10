import { MembershipStatus } from "@/generated/prisma/client";
import { getCurrentSession, isSameOrigin } from "@/lib/auth";
import { db } from "@/lib/db";
import { linkedKitchen } from "@/lib/delivery-kitchen";
import { IfoodOfficialApi } from "@/lib/ifood-official-api";
import { ifoodOfficialStoredSchema } from "@/lib/ifood-official-order";
import { isLocalAuthEnabled } from "@/lib/local-auth";
import { z } from "zod";

const bodySchema = z.object({ orderId: z.string().min(1), action: z.enum(["READY", "DISPATCH"]) });

export async function POST(request: Request) {
  if (!request.headers.get("origin") || !isSameOrigin(request) || isLocalAuthEnabled()) return Response.json({ error: "Origem inválida." }, { status: 403 });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Ação inválida." }, { status: 400 });
  const session = await getCurrentSession();
  if (!session?.canOperateDelivery) return Response.json({ error: "Acesso negado." }, { status: 403 });
  const membership = await db.organizationMembership.findFirst({ where: {
    userId: session.user.id, organizationId: session.organization.id, status: MembershipStatus.ACTIVE,
  } });
  if (!membership) return Response.json({ error: "Acesso negado." }, { status: 403 });
  const order = await db.deliveryOrder.findFirst({ where: { id: parsed.data.orderId, establishmentId: session.establishment.id } });
  const stored = order?.origin === "IFOOD" ? ifoodOfficialStoredSchema.safeParse(order.ifoodImport) : null;
  const link = await db.ifoodMerchantLink.findUnique({ where: { establishmentId: session.establishment.id } });
  if (!order || !stored?.success || !link?.active || order.status === "CANCELLED" || order.status === "DELIVERED") return Response.json({ error: "Pedido iFood indisponível." }, { status: 409 });
  const clientId = process.env.IFOOD_CLIENT_ID;
  const clientSecret = process.env.IFOOD_CLIENT_SECRET;
  if (!clientId || !clientSecret) return Response.json({ error: "Integração iFood indisponível." }, { status: 503 });
  const api = new IfoodOfficialApi({ clientId, clientSecret });
  const externalId = stored.data.externalId;
  try {
    if (parsed.data.action === "READY") {
      const kitchen = await linkedKitchen(db, session.establishment.id, order.kitchenOrderId);
      if (!kitchen || !["READY", "DELIVERED"].includes(kitchen.status)) return Response.json({ error: "Aguarde a cozinha concluir o preparo." }, { status: 409 });
      const alreadyReady = await db.ifoodOfficialEvent.findFirst({ where: {
        merchantId: link.merchantId, orderId: externalId,
        OR: [{ code: { in: ["SPE", "RTP"] } }, { fullCode: { in: ["SEPARATION_ENDED", "READY_TO_PICKUP"] } }],
      }, select: { id: true } });
      if (alreadyReady) return Response.json({ ready: true, already: true });
      await api.readyToPickup(externalId);
      return Response.json({ requested: true, awaitingProviderEvent: true });
    }
    if (order.fulfillment !== "DELIVERY" || stored.data.deliveredBy !== "MERCHANT") return Response.json({ error: "Despacho pela loja indisponível para este pedido." }, { status: 409 });
    const ready = await db.ifoodOfficialEvent.findFirst({ where: {
      merchantId: link.merchantId, orderId: externalId,
      OR: [{ code: { in: ["SPE", "RTP"] } }, { fullCode: { in: ["SEPARATION_ENDED", "READY_TO_PICKUP"] } }],
    }, select: { id: true } });
    if (!ready) return Response.json({ error: "Aguarde o iFood confirmar que o pedido está pronto." }, { status: 409 });
    if (order.status === "OUT_FOR_DELIVERY") return Response.json({ dispatched: true, already: true });
    await api.dispatch(externalId);
    return Response.json({ requested: true, awaitingProviderEvent: true });
  } catch {
    return Response.json({ error: "O iFood não confirmou a mudança de etapa. Confira o pedido no Gestor." }, { status: 502 });
  }
}
