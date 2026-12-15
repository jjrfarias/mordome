import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { isOrderIntent, matchApprovedAnswer } from "@/lib/whatsapp-knowledge-match";
import { normalizeWhatsAppText, publicOrderUrl } from "@/lib/whatsapp-ordering-helpers";
import { isWhatsAppGreeting, shouldSendWhatsAppClosedNotice, whatsappClosedMessage, whatsappGreeting } from "@/lib/whatsapp-greeting";

const DAY = 24 * 60 * 60 * 1000;
const IDLE = 30 * 60 * 1000;
const greetingPrefix = /^(oi|ola|bom dia|boa tarde|boa noite)[!?. ,]+/;
const linkRequest = /\b(cardapio|catalogo|link|site|pedido online|fazer pedido)\b/;

export async function handleWhatsAppKnowledgeInbound(input: { establishmentId: string; phone: string; messageId: string; text: string }, send: (text: string) => Promise<void>) {
  const original = input.text.trim();
  const text = normalizeWhatsAppText(original);
  const inquiry = text.replace(greetingPrefix, "").trim() || text;
  if (!text || text.length > 500) return;
  const connection = await db.whatsAppConnection.findUnique({ where: { establishmentId: input.establishmentId }, select: { orderingEnabled: true, serviceOpen: true, serviceClosedAt: true } });
  if (!connection?.orderingEnabled) return;
  try { await db.whatsAppInboundReceipt.create({ data: { establishmentId: input.establishmentId, messageId: input.messageId, expiresAt: new Date(Date.now() + DAY) } }); }
  catch (error) { if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return; throw error; }

  try {

  const now = new Date();
  const key = { establishmentId_phone: { establishmentId: input.establishmentId, phone: input.phone } };
  const saved = await db.whatsAppOrderingSession.findUnique({ where: key });
  const previous = saved?.state && typeof saved.state === "object" && !Array.isArray(saved.state) ? saved.state as { startedAt?: string; orderId?: string; closedNoticeAt?: string } : {};
  if (!connection.serviceOpen) {
    if (!shouldSendWhatsAppClosedNotice({ lastNoticeAt: previous.closedNoticeAt, closedAt: connection.serviceClosedAt, sessionExpiresAt: saved?.expiresAt ?? null, now })) return;
    const store = await db.establishment.findUnique({ where: { id: input.establishmentId }, select: { name: true, organization: { select: { name: true } } } });
    await send(whatsappClosedMessage(store?.organization.name ?? "Nossa loja", store?.name ?? ""));
    await db.whatsAppOrderingSession.upsert({ where: key, create: { establishmentId: input.establishmentId, phone: input.phone, state: { ...previous, closedNoticeAt: now.toISOString() }, expiresAt: new Date(now.getTime() + IDLE) }, update: { state: { ...previous, closedNoticeAt: now.toISOString() }, expiresAt: saved?.expiresAt && saved.expiresAt > now ? saved.expiresAt : new Date(now.getTime() + IDLE) } });
    return;
  }
  const startedAt = previous.startedAt && !Number.isNaN(Date.parse(previous.startedAt)) ? new Date(previous.startedAt) : saved?.createdAt ?? now;
  const trackedOrder = previous.orderId ? await db.deliveryOrder.findFirst({ where: { id: previous.orderId, establishmentId: input.establishmentId, customerPhone: input.phone }, select: { id: true, status: true } }) : null;
  const order = trackedOrder ?? (saved ? await db.deliveryOrder.findFirst({ where: { establishmentId: input.establishmentId, customerPhone: input.phone, createdAt: { gte: startedAt }, status: { notIn: ["DELIVERED", "CANCELLED"] } }, orderBy: { createdAt: "desc" }, select: { id: true, status: true } }) : null);
  const keepOrder = order && order.status !== "DELIVERED" && order.status !== "CANCELLED";
  const sameSession = Boolean(saved && (keepOrder || saved.expiresAt > now && !trackedOrder));
  const sessionStart = sameSession ? startedAt : now;
  await db.whatsAppOrderingSession.upsert({ where: key, create: { establishmentId: input.establishmentId, phone: input.phone, state: { startedAt: sessionStart.toISOString(), orderId: keepOrder ? order.id : null }, expiresAt: new Date(now.getTime() + (keepOrder ? DAY : IDLE)) }, update: { state: { startedAt: sessionStart.toISOString(), orderId: keepOrder ? order.id : null }, expiresAt: new Date(now.getTime() + (keepOrder ? DAY : IDLE)) } });

  const orderUrl = publicOrderUrl(input.establishmentId);
  if (isWhatsAppGreeting(text)) {
    const store = await db.establishment.findUnique({ where: { id: input.establishmentId }, select: { name: true, organization: { select: { name: true } }, tvConfig: { select: { slogan: true } } } });
    await send(whatsappGreeting({ brand: store?.organization.name ?? "Nossa loja", unit: store?.name ?? "", slogan: store?.tvConfig?.slogan ?? "", orderUrl }));
    return;
  }
  const answers = await db.whatsAppKnowledge.findMany({ where: { establishmentId: input.establishmentId, active: true }, select: { question: true, answer: true }, take: 500, orderBy: { updatedAt: "desc" } });
  const approved = matchApprovedAnswer(inquiry, answers);
  if (approved) { await send(approved.answer); return; }
  if (linkRequest.test(inquiry)) {
    await send(`Você pode ver o cardápio atualizado e montar seu pedido aqui:\n${orderUrl}\n\nSe tiver alguma dúvida, é só me escrever.`);
    return;
  }
  if (isOrderIntent(inquiry)) {
    await send(`Para escolher o produto, personalizar e confirmar o pedido, use o cardápio da loja:\n${orderUrl}\n\nSe tiver alguma dúvida, pode me escrever por aqui.`);
    return;
  }

  const pending = await db.whatsAppQuestion.findFirst({ where: { establishmentId: input.establishmentId, phone: input.phone, status: "PENDING", question: { equals: original, mode: "insensitive" } }, select: { id: true } });
  if (!pending) {
    const recent = await db.whatsAppQuestion.count({ where: { establishmentId: input.establishmentId, phone: input.phone, createdAt: { gt: new Date(Date.now() - DAY) } } });
    if (recent < 10) await db.whatsAppQuestion.create({ data: { establishmentId: input.establishmentId, phone: input.phone, question: original } });
  }
  } catch (error) {
    // A reconnect may interrupt the reply. Permit WhatsApp to redeliver this message.
    await db.whatsAppInboundReceipt.deleteMany({ where: { establishmentId: input.establishmentId, messageId: input.messageId } }).catch(() => {});
    throw error;
  }
}
