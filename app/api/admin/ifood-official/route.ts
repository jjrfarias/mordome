import { getCurrentSession, isSameOrigin } from "@/lib/auth";
import { db } from "@/lib/db";
import { IfoodApiError, IfoodOfficialApi } from "@/lib/ifood-official-api";
import { getLocalSession, isLocalAuthEnabled } from "@/lib/local-auth";
import { Prisma } from "@/generated/prisma/client";
import { z } from "zod";

const bodySchema = z.object({ merchantId: z.uuid() });
const modeSchema = z.object({ confirmationMode: z.enum(["MANUAL", "AUTOMATIC"]) });
const activationSchema = z.object({ active: z.boolean() });

export async function GET(request: Request) {
  if (!isSameOrigin(request)) return Response.json({ error: "Origem inválida." }, { status: 403 });
  if (isLocalAuthEnabled()) {
    const session = await getLocalSession();
    if (!session?.canManageIntegrations) return Response.json({ error: "Acesso negado." }, { status: 403 });
    return Response.json({ link: null, merchants: [], configured: false });
  }
  const session = await getCurrentSession();
  if (!session?.canManageIntegrations) return Response.json({ error: "Acesso negado." }, { status: 403 });
  const link = await db.ifoodMerchantLink.findUnique({ where: { establishmentId: session.establishment.id } });
  const clientId = process.env.IFOOD_CLIENT_ID;
  const clientSecret = process.env.IFOOD_CLIENT_SECRET;
  if (!clientId || !clientSecret) return Response.json({ link: link ? { merchantId: link.merchantId, active: link.active, confirmationMode: link.confirmationMode } : null, merchants: [], configured: false });
  try {
    const api = new IfoodOfficialApi({ clientId, clientSecret });
    const merchants = await api.listMerchants();
    const status = link ? await api.getMerchantStatus(link.merchantId).catch(() => null) : null;
    return Response.json({ link: link ? { merchantId: link.merchantId, active: link.active, confirmationMode: link.confirmationMode } : null, merchants: merchants.map(merchant => ({ id: merchant.id, name: merchant.name })), status: Array.isArray(status) ? status.map(item => ({ operation: item.operation, available: item.available, state: item.state, title: item.message?.title })) : null, configured: true });
  } catch {
    return Response.json({ link: link ? { merchantId: link.merchantId, active: link.active, confirmationMode: link.confirmationMode } : null, merchants: [], configured: true, error: "Não foi possível consultar as lojas autorizadas no iFood." });
  }
}

export async function PUT(request: Request) {
  if (!request.headers.get("origin") || !isSameOrigin(request)) return Response.json({ error: "Origem inválida." }, { status: 403 });
  if (isLocalAuthEnabled()) return Response.json({ error: "Integração disponível apenas no servidor." }, { status: 409 });
  const session = await getCurrentSession();
  if (!session?.canManageIntegrations) return Response.json({ error: "Acesso negado." }, { status: 403 });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Identificador da loja inválido." }, { status: 400 });
  const clientId = process.env.IFOOD_CLIENT_ID;
  const clientSecret = process.env.IFOOD_CLIENT_SECRET;
  if (!clientId || !clientSecret) return Response.json({ error: "Credenciais do iFood ainda não configuradas." }, { status: 503 });
  try {
    const merchant = await new IfoodOfficialApi({ clientId, clientSecret }).getMerchant(parsed.data.merchantId);
    if (merchant.id.toLowerCase() !== parsed.data.merchantId.toLowerCase()) throw new Error("MERCHANT_MISMATCH");
    await db.$transaction(async tx => {
      await tx.ifoodMerchantLink.upsert({ where: { establishmentId: session.establishment.id },
        update: { merchantId: parsed.data.merchantId, operatorId: session.user.id, active: false },
        create: { merchantId: parsed.data.merchantId, establishmentId: session.establishment.id, operatorId: session.user.id, active: false },
      });
      await tx.auditEvent.create({ data: { organizationId: session.organization.id, establishmentId: session.establishment.id, actorId: session.user.id,
        action: "UPDATE", entityType: "IfoodMerchantLink", entityId: parsed.data.merchantId,
        reason: "Loja iFood validada e vinculada, aguardando ativação do processamento", after: { merchantId: parsed.data.merchantId, active: false },
      } });
    });
    const link = await db.ifoodMerchantLink.findUniqueOrThrow({ where: { establishmentId: session.establishment.id } });
    return Response.json({ link: { merchantId: parsed.data.merchantId, name: merchant.name, active: false, confirmationMode: link.confirmationMode } });
  } catch (error) {
    if (error instanceof IfoodApiError && [403, 404].includes(error.status)) return Response.json({ error: "Esta loja não está autorizada para o aplicativo iFood configurado." }, { status: 409 });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return Response.json({ error: "Esta loja já está vinculada a outro estabelecimento." }, { status: 409 });
    console.error({ event: "ifood_merchant_link_failed", establishmentId: session.establishment.id });
    return Response.json({ error: "Não foi possível verificar a loja no iFood." }, { status: 503 });
  }
}

export async function PATCH(request: Request) {
  if (!request.headers.get("origin") || !isSameOrigin(request)) return Response.json({ error: "Origem inválida." }, { status: 403 });
  if (isLocalAuthEnabled()) return Response.json({ error: "Integração disponível apenas no servidor." }, { status: 409 });
  const session = await getCurrentSession();
  if (!session?.canManageIntegrations) return Response.json({ error: "Acesso negado." }, { status: 403 });
  const body = await request.json().catch(() => null);
  const activation = activationSchema.safeParse(body);
  const parsed = modeSchema.safeParse(body);
  if (!activation.success && !parsed.success) return Response.json({ error: "Configuração inválida." }, { status: 400 });
  const current = await db.ifoodMerchantLink.findUnique({ where: { establishmentId: session.establishment.id } });
  if (!current) return Response.json({ error: "Vincule uma loja do iFood antes de configurar a confirmação." }, { status: 409 });
  if (activation.success && activation.data.active) {
    const clientId = process.env.IFOOD_CLIENT_ID;
    const clientSecret = process.env.IFOOD_CLIENT_SECRET;
    if (!clientId || !clientSecret) return Response.json({ error: "Credenciais do iFood ausentes." }, { status: 503 });
    try {
      const merchant = await new IfoodOfficialApi({ clientId, clientSecret }).getMerchant(current.merchantId);
      if (merchant.id.toLowerCase() !== current.merchantId.toLowerCase()) throw new Error("MERCHANT_MISMATCH");
    } catch { return Response.json({ error: "A loja não está autorizada para o aplicativo iFood configurado." }, { status: 409 }); }
  }
  const link = await db.$transaction(async tx => {
    const updated = await tx.ifoodMerchantLink.update({ where: { establishmentId: session.establishment.id }, data: activation.success ? { active: activation.data.active, operatorId: session.user.id } : { confirmationMode: parsed.data!.confirmationMode, operatorId: session.user.id } });
    await tx.auditEvent.create({ data: { organizationId: session.organization.id, establishmentId: session.establishment.id, actorId: session.user.id,
      action: "UPDATE", entityType: "IfoodMerchantLink", entityId: current.merchantId,
      reason: activation.success ? "Processamento iFood alterado" : "Modo de confirmação de pedidos iFood alterado",
      before: activation.success ? { active: current.active } : { confirmationMode: current.confirmationMode },
      after: activation.success ? { active: updated.active } : { confirmationMode: updated.confirmationMode },
    } });
    return updated;
  });
  return Response.json({ link: { merchantId: link.merchantId, active: link.active, confirmationMode: link.confirmationMode } });
}
