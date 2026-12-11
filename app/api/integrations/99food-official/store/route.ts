import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { getCurrentSession, isSameOrigin } from "@/lib/auth";
import { db } from "@/lib/db";

const settings = z.object({ confirmationMode: z.enum(["MANUAL", "AUTOMATIC"]) });

export async function GET() {
  const session = await getCurrentSession();
  if (!session?.canOperateDelivery) return Response.json({ error: "Acesso negado." }, { status: 403 });
  const link = await db.ninetyNineOfficialStoreLink.findUnique({
    where: { establishmentId: session.establishment.id },
    select: { appShopId: true, providerStoreId: true, confirmationMode: true, active: true },
  });
  return Response.json({ link, canManage: session.canManageIntegrations });
}

export async function PATCH(request: Request) {
  if (!request.headers.get("origin") || !isSameOrigin(request)) return Response.json({ error: "Origem inválida." }, { status: 403 });
  const session = await getCurrentSession();
  if (!session?.canManageIntegrations) return Response.json({ error: "Acesso negado." }, { status: 403 });
  const parsed = settings.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Modo de confirmação inválido." }, { status: 400 });
  const link = await db.ninetyNineOfficialStoreLink.findUnique({ where: { establishmentId: session.establishment.id } });
  if (!link) return Response.json({ error: "A loja ainda não foi vinculada à API da 99Food." }, { status: 409 });
  if (link.confirmationMode === parsed.data.confirmationMode) return Response.json({ ok: true });
  await db.$transaction(async tx => {
    await tx.ninetyNineOfficialStoreLink.update({ where: { id: link.id }, data: { confirmationMode: parsed.data.confirmationMode } });
    await tx.auditEvent.create({ data: {
      organizationId: session.organization.id, establishmentId: session.establishment.id, actorId: session.user.id,
      action: "UPDATE", entityType: "NinetyNineOfficialStoreLink", entityId: link.id,
      reason: "Modo de confirmação de pedidos da 99Food alterado",
      before: { confirmationMode: link.confirmationMode }, after: { confirmationMode: parsed.data.confirmationMode },
    } });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  return Response.json({ ok: true });
}
