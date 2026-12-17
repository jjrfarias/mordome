import { randomUUID } from "node:crypto";
import { isMarketplaceOrder, marketplaceLabel } from "@/lib/ifood-import";
import { ifoodMetadata } from "@/lib/ifood-import";
import { fulfillmentLabel } from "@/lib/order-fulfillment";
import { z } from "zod";
import { db } from "@/lib/db";
import { kitchenEscpos, printTokenHash, selectedOptionNames } from "@/lib/kitchen-print";
import { parseConfig, destinations, groupTickets, queueName } from "@/lib/mordome-print";
import { queueSaleReceipts } from "@/lib/receipt-print-jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function authenticate(request: Request) {
  const token = request.headers.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if (!token) return null;
  const agent = await db.kitchenPrintAgent.findUnique({ where: { tokenHash: printTokenHash(token) }, include: { establishment: { include: { organization: true } } } });
  if (!agent?.active || !agent.establishment.active || !agent.establishment.organization.active) return null;
  return agent;
}

export async function GET(request: Request) {
  const agent = await authenticate(request);
  if (!agent) return Response.json({ error: "Agente não autorizado." }, { status: 401 });
  // Scan committed orders, not the browser response: covers salão, PDV and delivery,
  // including orders sent while this PC was offline. Activation excludes old tickets.
  const config = parseConfig(agent.printConfig);
  const orders = config && !config.orders ? [] : await db.order.findMany({
    where: { sentAt: { gte: agent.activatedAt }, printKitchen: true, status: { not: "CANCELLED" }, tab: { establishmentId: agent.establishmentId }, kitchenPrintJobs: { none: { agentId: agent.id } } },
    orderBy: [{ sentAt: "asc" }, { id: "asc" }], take: 50,
    include: { tab: { include: { table: true } }, items: { include: { cancellations: true, tabItem: true } } },
  });
  const links = config && orders.length && Object.keys(config.routes).some(key => key.startsWith("station:"))
    ? await db.productStation.findMany({ where: { establishmentId: agent.establishmentId, station: { active: true } }, select: { productId: true, stationId: true } }) : [];
  const stations = new Map(links.map(link => [link.productId, link.stationId]));
  for (const order of orders) {
    const items = order.items.map(item => ({ station: stations.get(item.tabItem.productId ?? ""), name: [item.productName, ...selectedOptionNames(item.tabItem.selectedOptionsSnapshot), ...(item.tabItem.notes ? [`OBS: ${item.tabItem.notes}`] : [])].join(" - "), quantity: Number(item.quantity) - item.cancellations.reduce((sum, item) => sum + Number(item.quantity), 0) })).filter(item => item.quantity > 0);
    const delivery = await db.deliveryOrder.findFirst({ where: { establishmentId: agent.establishmentId, OR: [{ kitchenOrderId: order.id }, { id: order.deliveryParentId ?? "" }] }, select: { customerName: true, fulfillment: true, origin: true, ifoodImport: true } });
    let label = !order.tab.table.isCounter ? `Mesa ${order.tab.table.number}${order.tab.name ? ` - ${order.tab.name}` : ""}` : delivery && isMarketplaceOrder(delivery.origin) ? `${marketplaceLabel(delivery.origin)} #${ifoodMetadata(delivery.ifoodImport)?.displayId ?? ""} - ${delivery.customerName}` : delivery ? `${fulfillmentLabel(delivery)} - ${delivery.customerName}` : order.tab.table.isCounter ? "Balcao" : `Mesa ${order.tab.table.number}${order.tab.name ? ` - ${order.tab.name}` : ""}`;
    if (order.takeaway) label += " - PRA LEVAR";
    const ticket = { establishment: agent.establishment.name, label: order.deliveryParentId ? `COMPLEMENTO - ${label}` : label, orderId: order.id, sentAt: order.sentAt, items };
    const parts = config ? groupTickets(config, delivery ? "delivery" : order.tab.table.isCounter ? "counter" : "floor", ticket) : undefined;
    await db.kitchenPrintJob.upsert({ where: { agentId_orderId: { agentId: agent.id, orderId: order.id } }, update: {}, create: { agentId: agent.id, orderId: order.id, status: items.length ? "PENDING" : "SKIPPED", parts, payload: kitchenEscpos(ticket) } });
  }
  await queueSaleReceipts(db, agent);
  if (!agent.lastSeenAt || Date.now() - agent.lastSeenAt.getTime() >= 15000)
    await db.kitchenPrintAgent.updateMany({ where: { id: agent.id, tokenHash: agent.tokenHash }, data: { lastSeenAt: new Date() } });
  const jobs = await db.kitchenPrintJob.findMany({ where: { agentId: agent.id, status: "PENDING" }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 20, select: { id: true, parts: true, purpose: true, saleId: true, conferenceTabId: true, conferenceDeliveryOrderId: true } });
  const uncertain = await db.kitchenPrintJob.count({ where: { agentId: agent.id, status: { in: ["SENDING", "REVIEW"] } } });
  return Response.json({ jobs: jobs.map(job => ({ id: job.id, printers: config ? destinations(config, { ...job, payload: "" }).map(part => part.printer) : [] })), uncertain, unit: agent.establishment.name }, { headers: { "Cache-Control": "no-store" } });
}

const action = z.object({ claimId: z.string().uuid().optional(), printers: z.array(queueName).max(200).optional(), jobId: z.string().min(1).max(100), action: z.enum(["CLAIM", "ACK"]) });

export async function POST(request: Request) {
  const agent = await authenticate(request);
  if (!agent) return Response.json({ error: "Agente não autorizado." }, { status: 401 });
  const body = await request.json().catch(() => null);
  if (agent.printConfig && body?.action === "STATUS") {
    const status = z.object({ printers: z.array(queueName).max(200), problem: z.string().max(300).nullable() }).safeParse(body);
    if (!status.success) return new Response(null, { status: 400 });
    await db.kitchenPrintAgent.updateMany({ where: { id: agent.id, tokenHash: agent.tokenHash }, data: { ...status.data, lastSeenAt: new Date() } });
    return Response.json({ ok: true });
  }
  const parsed = action.safeParse(body);
  if (!parsed.success) return Response.json({ error: "Dados inválidos." }, { status: 400 });
  const { jobId, action: operation } = parsed.data;
  const job = await db.kitchenPrintJob.findFirst({ where: { id: jobId, agentId: agent.id }, include: { conferenceDeliveryOrder: true, conferenceTab: true, sale: true, order: { include: { items: { include: { cancellations: true } } } } } });
  if (!job) return Response.json({ error: "Comanda não encontrada." }, { status: 404 });
  if (operation === "ACK") {
    await db.kitchenPrintJob.updateMany({ where: { id: job.id, agentId: agent.id, status: "SENDING", claimId: parsed.data.claimId ?? null }, data: { status: "SENT" } });
    return Response.json({ ok: true });
  }
  // Changes after queuing need operator review; never print a stale cancelled item.
  if ((job.conferenceDeliveryOrder && (job.conferenceDeliveryOrder.saleId || ["DELIVERED", "CANCELLED"].includes(job.conferenceDeliveryOrder.status) || job.conferenceDeliveryOrder.establishmentId !== agent.establishmentId)) || (job.conferenceTab && (job.conferenceTab.status !== "OPEN" || job.conferenceTab.establishmentId !== agent.establishmentId)) || (job.sale && job.sale.status !== "COMPLETED") || (job.order && (job.order.status === "CANCELLED" || job.order.items.some(item => item.cancellations.length)))) {
    await db.kitchenPrintJob.updateMany({ where: { id: job.id, agentId: agent.id, status: "PENDING" }, data: { status: "REVIEW" } });
    return Response.json({ error: "Pedido cancelado ou alterado; confira na cozinha." }, { status: 409 });
  }
  const config = parseConfig(agent.printConfig);
  const parts = config ? destinations(config, job) : undefined;
  if (parts && !parts.every(part => parsed.data.printers?.includes(part.printer))) return new Response(null, { status: 409 });
  const claimId = config ? randomUUID() : null;
  const claimed = await db.kitchenPrintJob.updateMany({ where: { id: job.id, agentId: agent.id, agent: { active: true, tokenHash: agent.tokenHash }, status: "PENDING", ...(job.conferenceDeliveryOrderId ? { conferenceDeliveryOrder: { saleId: null, status: { notIn: ["DELIVERED", "CANCELLED"] }, establishmentId: agent.establishmentId } } : {}), ...(job.conferenceTabId ? { conferenceTab: { status: "OPEN", establishmentId: agent.establishmentId } } : {}), ...(job.saleId ? { sale: { status: "COMPLETED", establishmentId: agent.establishmentId } } : {}) }, data: { status: "SENDING", claimId } });
  if (!claimed.count) return Response.json({ error: "Comanda já reservada." }, { status: 409 });
  return Response.json({ id: job.id, claimId, parts, payload: job.payload }, { headers: { "Cache-Control": "no-store" } });
}
