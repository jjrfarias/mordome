import { z } from "zod";
import { getCurrentSession, isSameOrigin } from "@/lib/auth";
import { db } from "@/lib/db";
import { sendWhatsAppMessage } from "@/lib/whatsapp-gateway";

export const runtime = "nodejs";

async function actorFor(request: Request) {
  if (!isSameOrigin(request) || request.headers.get("sec-fetch-site") === "cross-site") return null;
  const actor = await getCurrentSession();
  return actor?.canManageIntegrations ? actor : null;
}

export async function GET(request: Request) {
  const actor = await actorFor(request);
  if (!actor) return Response.json({ error: "Acesso negado." }, { status: 403 });
  const establishmentId = actor.establishment.id;
  const [questions, knowledge] = await Promise.all([
    db.whatsAppQuestion.findMany({ where: { establishmentId, status: "PENDING" }, orderBy: { createdAt: "asc" }, take: 100, select: { id: true, phone: true, question: true, createdAt: true } }),
    db.whatsAppKnowledge.findMany({ where: { establishmentId, active: true }, orderBy: { updatedAt: "desc" }, take: 100, select: { id: true, question: true, answer: true, updatedAt: true } }),
  ]);
  return Response.json({ questions, knowledge }, { headers: { "Cache-Control": "no-store, private" } });
}

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve"), questionId: z.string().cuid(), answer: z.string().trim().min(2).max(500) }),
  z.object({ action: z.literal("dismiss"), questionId: z.string().cuid() }),
  z.object({ action: z.literal("deactivate"), knowledgeId: z.string().cuid() }),
]);

export async function POST(request: Request) {
  const actor = await actorFor(request);
  if (!actor) return Response.json({ error: "Acesso negado." }, { status: 403 });
  const parsed = actionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Confira os dados da resposta." }, { status: 400 });
  const { establishmentId } = { establishmentId: actor.establishment.id };
  const action = parsed.data;
  if (action.action === "deactivate") {
    const result = await db.whatsAppKnowledge.updateMany({ where: { id: action.knowledgeId, establishmentId, active: true }, data: { active: false } });
    if (!result.count) return Response.json({ error: "Resposta não encontrada." }, { status: 404 });
  } else {
    const question = await db.whatsAppQuestion.findFirst({ where: { id: action.questionId, establishmentId, status: "PENDING" } });
    if (!question) return Response.json({ error: "Pergunta já tratada ou não encontrada." }, { status: 409 });
    if (action.action === "approve") {
      try { await sendWhatsAppMessage(establishmentId, `55${question.phone}`, action.answer); }
      catch { return Response.json({ error: "WhatsApp indisponível. A resposta não foi aprovada; tente novamente." }, { status: 503 }); }
    }
    await db.$transaction(async tx => {
      const changed = await tx.whatsAppQuestion.updateMany({ where: { id: question.id, establishmentId, status: "PENDING" }, data: { status: action.action === "approve" ? "APPROVED" : "DISMISSED", answer: action.action === "approve" ? action.answer : null, resolvedAt: new Date() } });
      if (!changed.count) return;
      if (action.action === "approve") await tx.whatsAppKnowledge.create({ data: { establishmentId, question: question.question, answer: action.answer } });
    });
  }
  await db.auditEvent.create({ data: { organizationId: actor.organization.id, establishmentId, actorId: actor.user.id, action: "UPDATE", entityType: "WhatsAppKnowledge", entityId: action.action === "deactivate" ? action.knowledgeId : action.questionId, reason: action.action === "approve" ? "Resposta de WhatsApp aprovada" : action.action === "dismiss" ? "Pergunta de WhatsApp descartada" : "Resposta de WhatsApp desativada" } });
  return Response.json({ ok: true });
}
