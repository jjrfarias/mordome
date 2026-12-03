import { getCurrentSession, isSameOrigin } from "@/lib/auth";
import { db } from "@/lib/db";
import { IfoodApiError, IfoodOfficialApi } from "@/lib/ifood-official-api";
import { normalizeIfoodOfficialOrder } from "@/lib/ifood-official-order";
import { isLocalAuthEnabled } from "@/lib/local-auth";
import { z } from "zod";

const bodySchema = z.object({ orderId: z.uuid() });

export async function POST(request: Request) {
  if (!request.headers.get("origin") || !isSameOrigin(request)) return Response.json({ error: "Origem inválida." }, { status: 403 });
  if (isLocalAuthEnabled()) return Response.json({ error: "Teste disponível apenas no servidor." }, { status: 409 });
  const session = await getCurrentSession();
  if (!session?.canManageIntegrations) return Response.json({ error: "Acesso negado." }, { status: 403 });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Identificador do pedido inválido." }, { status: 400 });
  const link = await db.ifoodMerchantLink.findUnique({ where: { establishmentId: session.establishment.id } });
  if (!link) return Response.json({ error: "Vincule primeiro a loja do iFood a esta unidade." }, { status: 409 });
  const clientId = process.env.IFOOD_CLIENT_ID;
  const clientSecret = process.env.IFOOD_CLIENT_SECRET;
  if (!clientId || !clientSecret) return Response.json({ error: "Credenciais do iFood ainda não configuradas." }, { status: 503 });
  try {
    const raw = await new IfoodOfficialApi({ clientId, clientSecret }).getOrder(parsed.data.orderId);
    const order = normalizeIfoodOfficialOrder(raw);
    if (order.externalId.toLowerCase() !== parsed.data.orderId.toLowerCase() || order.merchantId.toLowerCase() !== link.merchantId.toLowerCase()) {
      return Response.json({ error: "Pedido não pertence à loja vinculada." }, { status: 409 });
    }
    if (!order.isTest) return Response.json({ error: "Esta verificação aceita apenas pedidos marcados como teste pelo iFood." }, { status: 409 });
    return Response.json({ order: { displayId: order.displayId, orderType: order.orderType, orderTiming: order.orderTiming,
      customerName: order.customerName, address: order.address, items: order.items,
      subTotalCents: order.subTotalCents, deliveryFeeCents: order.deliveryFeeCents,
      additionalFeesCents: order.additionalFeesCents, benefitsCents: order.benefitsCents,
      orderAmountCents: order.orderAmountCents, prepaidCents: order.prepaidCents,
      pendingCents: order.pendingCents, pickupCode: order.pickupCode } });
  } catch (error) {
    if (error instanceof IfoodApiError && error.status === 404) return Response.json({ error: "Pedido de teste não encontrado no iFood." }, { status: 404 });
    console.error({ event: "ifood_test_order_preview_failed", establishmentId: session.establishment.id });
    return Response.json({ error: "Não foi possível validar os detalhes deste pedido de teste." }, { status: 409 });
  }
}
