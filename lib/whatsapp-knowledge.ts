import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { isOrderIntent, matchApprovedAnswer } from "@/lib/whatsapp-knowledge-match";
import { normalizeWhatsAppText, publicOrderUrl } from "@/lib/whatsapp-ordering-helpers";
import { whatsappGreeting } from "@/lib/whatsapp-greeting";

const DAY = 24 * 60 * 60 * 1000;
const greeting = /^(oi|ola|bom dia|boa tarde|boa noite|tudo bem|menu|cardapio|pedido)[!?. ]*$/;
const greetingPrefix = /^(oi|ola|bom dia|boa tarde|boa noite)[!?. ,]+/;
const linkRequest = /\b(cardapio|catalogo|link|site|pedir|pedido online|comprar|fazer pedido)\b/;

export async function handleWhatsAppKnowledgeInbound(input: { establishmentId: string; phone: string; messageId: string; text: string }, send: (text: string) => Promise<void>) {
  const original = input.text.trim();
  const text = normalizeWhatsAppText(original);
  const inquiry = text.replace(greetingPrefix, "").trim() || text;
  if (!text || text.length > 500) return;
  const connection = await db.whatsAppConnection.findUnique({ where: { establishmentId: input.establishmentId }, select: { orderingEnabled: true } });
  if (!connection?.orderingEnabled) return;
  try { await db.whatsAppInboundReceipt.create({ data: { establishmentId: input.establishmentId, messageId: input.messageId, expiresAt: new Date(Date.now() + DAY) } }); }
  catch (error) { if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return; throw error; }

  const orderUrl = publicOrderUrl(input.establishmentId);
  if (greeting.test(text)) {
    const store = await db.establishment.findUnique({ where: { id: input.establishmentId }, select: { name: true, organization: { select: { name: true } }, tvConfig: { select: { slogan: true } } } });
    await send(whatsappGreeting({ brand: store?.organization.name ?? "Nossa loja", unit: store?.name ?? "", slogan: store?.tvConfig?.slogan ?? "", orderUrl }));
    return;
  }
  if (linkRequest.test(inquiry)) {
    await send(`Você pode ver o cardápio atualizado e montar seu pedido aqui:\n${orderUrl}\n\nSe tiver alguma dúvida, é só me escrever.`);
    return;
  }

  const answers = await db.whatsAppKnowledge.findMany({ where: { establishmentId: input.establishmentId, active: true }, select: { question: true, answer: true }, take: 500, orderBy: { updatedAt: "desc" } });
  const approved = matchApprovedAnswer(inquiry, answers);
  if (approved) { await send(approved.answer); return; }
  if (isOrderIntent(inquiry)) {
    await send(`Para escolher o produto, personalizar e confirmar o pedido, use o cardápio da loja:\n${orderUrl}\n\nSe tiver alguma dúvida, pode me escrever por aqui.`);
    return;
  }

  const pending = await db.whatsAppQuestion.findFirst({ where: { establishmentId: input.establishmentId, phone: input.phone, status: "PENDING", question: { equals: original, mode: "insensitive" } }, select: { id: true } });
  if (!pending) {
    const recent = await db.whatsAppQuestion.count({ where: { establishmentId: input.establishmentId, phone: input.phone, createdAt: { gt: new Date(Date.now() - DAY) } } });
    if (recent < 10) await db.whatsAppQuestion.create({ data: { establishmentId: input.establishmentId, phone: input.phone, question: original } });
  }
  await send("Vou confirmar isso com nossa equipe e responder por aqui assim que possível.");
}
