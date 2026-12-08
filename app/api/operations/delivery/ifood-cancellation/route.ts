import { MembershipStatus } from "@/generated/prisma/client";
import { getCurrentSession, isSameOrigin } from "@/lib/auth";
import { db } from "@/lib/db";
import { IfoodOfficialApi } from "@/lib/ifood-official-api";
import { ifoodOfficialStoredSchema } from "@/lib/ifood-official-order";
import { isLocalAuthEnabled } from "@/lib/local-auth";
import { z } from "zod";

const bodySchema = z.object({ orderId: z.string().min(1), reason: z.string().min(1).max(40) });

async function context(request: Request, orderId: string) {
  if (!isSameOrigin(request) || isLocalAuthEnabled()) return null;
  const session = await getCurrentSession();
  if (!session?.canOperateDelivery) return null;
  const membership = await db.organizationMembership.findFirst({ where: {
    userId: session.user.id, organizationId: session.organization.id, status: MembershipStatus.ACTIVE,
  } });
  if (!membership) return null;
  const order = await db.deliveryOrder.findFirst({ where: { id: orderId, establishmentId: session.establishment.id } });
  const stored = order?.origin === "IFOOD" ? ifoodOfficialStoredSchema.safeParse(order.ifoodImport) : null;
  if (!order || !stored?.success || order.status === "CANCELLED" || order.status === "DELIVERED") return null;
  const link = await db.ifoodMerchantLink.findUnique({ where: { establishmentId: session.establishment.id } });
  if (!link?.active) return null;
  const clientId = process.env.IFOOD_CLIENT_ID;
  const clientSecret = process.env.IFOOD_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  return { order, externalId: stored.data.externalId, api: new IfoodOfficialApi({ clientId, clientSecret }) };
}

export async function GET(request: Request) {
  const orderId = new URL(request.url).searchParams.get("orderId") ?? "";
  const ctx = await context(request, orderId);
  if (!ctx) return Response.json({ error: "Cancelamento iFood indisponível para este pedido." }, { status: 403 });
  try {
    const data = await ctx.api.getCancellationReasons(ctx.externalId);
    if (!Array.isArray(data.reasons)) throw new Error("Motivos inválidos");
    return Response.json({ reasons: data.reasons.filter(reason => typeof reason.code === "string" && typeof reason.description === "string") });
  } catch {
    return Response.json({ error: "Não foi possível consultar os motivos de cancelamento no iFood." }, { status: 502 });
  }
}

export async function POST(request: Request) {
  if (!request.headers.get("origin")) return Response.json({ error: "Origem inválida." }, { status: 403 });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Pedido ou motivo inválido." }, { status: 400 });
  const ctx = await context(request, parsed.data.orderId);
  if (!ctx) return Response.json({ error: "Cancelamento iFood indisponível para este pedido." }, { status: 403 });
  try {
    const available = await ctx.api.getCancellationReasons(ctx.externalId);
    const selected = available.reasons.find(reason => reason.code === parsed.data.reason);
    if (!selected) return Response.json({ error: "Motivo não disponível para este pedido." }, { status: 409 });
    await ctx.api.requestCancellation(ctx.externalId, selected.code, selected.description);
    return Response.json({ requested: true, awaitingProviderEvent: true });
  } catch {
    return Response.json({ error: "O iFood não aceitou a solicitação. Confira o pedido no Gestor." }, { status: 502 });
  }
}
