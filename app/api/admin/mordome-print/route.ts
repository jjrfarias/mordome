import { randomInt } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { getCurrentSession, isSameOrigin } from "@/lib/auth";
import { isLocalAuthEnabled } from "@/lib/local-auth";
import { kitchenEscpos, printTokenHash } from "@/lib/kitchen-print";
import { printConfig, queueName, parseConfig } from "@/lib/mordome-print";
import { rateLimit } from "@/lib/rate-limit";

async function actor(request: Request) {
  if (!isSameOrigin(request) || isLocalAuthEnabled()) return null;
  const session = await getCurrentSession();
  return session?.canManageIntegrations ? session : null;
}
const reply = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
const denied = () => reply({ error: "Acesso restrito aos responsáveis pelas integrações." }, 403);
export async function GET(request: Request) {
  const session = await actor(request);
  if (!session) return denied();
  const establishmentId = session.establishment.id;
  const [agent, pending, stations] = await Promise.all([
    db.kitchenPrintAgent.findFirst({ where: { establishmentId, active: true },
      select: { id: true, name: true, lastSeenAt: true, printConfig: true, printers: true, problem: true,
        jobs: { take: 20, orderBy: { updatedAt: "desc" }, select: { id: true, updatedAt: true, status: true, purpose: true, orderId: true, saleId: true } },
        _count: { select: { jobs: { where: { status: { in: ["SENDING", "REVIEW"] } } } } } } }),
    db.printPairing.findFirst({ where: { establishmentId, expiresAt: { gt: new Date() } }, select: { id: true, computer: true, printers: true, expiresAt: true } }),
    db.preparationStation.findMany({ where: { establishmentId, active: true }, select: { id: true, name: true } }),
  ]);
  return reply({ establishmentId, agent, pending, stations, canReprint: session.canReprint, connected: !!agent?.lastSeenAt && Date.now() - agent.lastSeenAt.getTime() < 60000 });
}

const change = z.discriminatedUnion("action", [
  z.object({ action: z.literal("PAIR") }),
  z.object({ action: z.literal("SAVE"), pairingId: z.string().optional(), config: printConfig }),
  z.object({ action: z.literal("RESOLVE"), jobId: z.string().min(1), printed: z.boolean() }),
  z.object({ action: z.literal("TEST"), printer: queueName }),
]);
export async function POST(request: Request) {
  const session = await actor(request);
  if (!session) return denied();
  const establishmentId = session.establishment.id;
  const body = await request.json().catch(() => null);
  if (body?.establishmentId !== establishmentId) return reply({ error: "A unidade mudou. Atualize a página." }, 409);
  const input = change.safeParse(body);
  if (!input.success) return reply({ error: "Confira a impressora selecionada." }, 400);
  const data = input.data;
  const audit = { organizationId: session.organization.id, establishmentId, actorId: session.user.id, action: "UPDATE" as const, entityType: "KitchenPrintAgent" };
  if (data.action === "PAIR") {
    if (!rateLimit("print-code:" + establishmentId, 8, 600000).allowed) return reply({ error: "Aguarde para gerar outro código." }, 429);
    const code = String(randomInt(100000, 1000000));
    const codeHash = printTokenHash(code);
    const expiresAt = new Date(Date.now() + 600000);
    await db.printPairing.deleteMany({ where: { expiresAt: { lte: new Date() } } });
    const pair = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Establishment" WHERE "id" = ${establishmentId} FOR UPDATE`;
      await tx.printPairing.deleteMany({ where: { establishmentId } });
      return tx.printPairing.create({ data: { establishmentId, codeHash, expiresAt } });
    }).catch(() => null);
    return pair ? reply({ code, id: pair.id }) : reply({ error: "Gere outro código." }, 409);
  }
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "Establishment" WHERE "id" = ${establishmentId} FOR UPDATE`;
    const current = await tx.kitchenPrintAgent.findFirst({ where: { establishmentId, active: true } });
    if (data.action === "RESOLVE") {
      if (!current?.printConfig || !session.canReprint) return denied();
      const job = await tx.kitchenPrintJob.findFirst({ where: { id: data.jobId, agentId: current.id, status: "SENDING", updatedAt: { lt: new Date(Date.now() - 120000) } } });
      if (!job) return reply({ error: "Aguarde dois minutos e confira o estado atual da impressão." },409);
      const changed = await tx.kitchenPrintJob.updateMany({ where: { id: job.id, status: "SENDING", updatedAt: job.updatedAt }, data: { status: data.printed ? "SENT" : "PENDING" } });
      if (!changed.count) return reply({ error: "A impressão já foi atualizada." },409);
      await tx.auditEvent.create({ data: { ...audit, entityType: "KitchenPrintJob", entityId: job.id, reason: data.printed ? "Saída confirmada pelo operador" : "Reenvio autorizado após conferência" } });
      return reply({ message: data.printed ? "Saída confirmada." : "Reenvio solicitado." });
    }
    if (data.action === "TEST") {
      if (!current?.printConfig || !current.printers.includes(data.printer)) return reply({ error: "Selecione uma fila do computador conectado." }, 409);
      const payload = kitchenEscpos({ establishment: session.establishment.name, label: "TESTE - SEM VALOR", orderId: "TESTE", sentAt: new Date(), items: [{ name: data.printer, quantity: 1 }] });
      await tx.kitchenPrintJob.create({ data: { agentId: current.id, purpose: "TEST", payload, parts: [{ printer: data.printer, payload }] } });
      return reply({ message: "Teste colocado na fila. Confira a saída na impressora." });
    }
    const pair = data.pairingId ? await tx.printPairing.findFirst({ where: { establishmentId, id: data.pairingId, expiresAt: { gt: new Date() } } }) : null;
    if (data.pairingId ? !pair?.tokenHash : !current?.printConfig || current.id !== body.agentId) return reply({ error: "Vínculo inválido ou expirado. Atualize a tela." }, 409);
    const printers = pair?.printers ?? current?.printers ?? [];
    const config = data.config;
    if (![config.primary, ...Object.values(config.routes)].every(name => printers.includes(name))) return reply({ error: "Escolha apenas impressoras instaladas neste computador." }, 400);
    const old = parseConfig(current?.printConfig);
    const values = {
      printConfig: config, printers, problem: null,
      ...(pair?.tokenHash ? { name: pair.computer!, tokenHash: pair.tokenHash, lastSeenAt: null } : {}),
      ...(old && !old.orders && config.orders ? { activatedAt: new Date() } : {}),
      receiptsActivatedAt: config.receipts ? current?.receiptsActivatedAt ?? new Date() : null,
    };
    const agent = current ? await tx.kitchenPrintAgent.update({ where: { id: current.id }, data: values })
      : await tx.kitchenPrintAgent.create({ data: { ...values, establishmentId, name: pair!.computer!, tokenHash: pair!.tokenHash! } });
    if (pair) await tx.printPairing.delete({ where: { id: pair.id } });
    await tx.auditEvent.create({ data: { ...audit, entityId: agent.id, reason: pair ? "Vínculo do Mordomê Print" : "Impressoras atualizadas", after: { config } } });
    return reply({ message: "Configuração salva para toda a unidade." });
  });
}
