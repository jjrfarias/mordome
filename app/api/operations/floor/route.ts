import { isMarketplaceOrder } from "@/lib/ifood-import";
import { ifoodMetadata } from "@/lib/ifood-import";
import { manageNamedTab } from "@/lib/named-tabs-server";
import { deliveryFinished } from "@/lib/delivery-workflow";
import { MembershipStatus, OrderStatus, Prisma } from "@/generated/prisma/client";
import { z } from "zod";
import { requestAuditMetadata } from "@/lib/audit";
import { getCurrentSession, isSameOrigin } from "@/lib/auth";
import { db } from "@/lib/db";
import { manageLocalNamedTab, addLocalTabItem, cancelLocalSentItem, cancelLocalTab, changeLocalOrderStatus, changeLocalTabItem, getLocalFloor, sendLocalOrder } from "@/lib/local-floor";
import { recordLocalAudit } from "@/lib/local-audit";
import { getLocalSession, isLocalAuthEnabled } from "@/lib/local-auth";
import { listLocalCatalog } from "@/lib/local-catalog";
import { resolveIngredientSelections } from "@/lib/ingredient-options";
import { comboGroupsInclude, mapComboGroupsToIngredientGroups } from "@/lib/combo-catalog";
import { dispatchDeliveryWhatsAppAutomation } from "@/lib/whatsapp-automation";

const optionSelectionSchema = z.object({ groupId: z.string().min(1), optionIds: z.array(z.string().min(1)).max(20) });
const tabNameSchema = z.string().trim().min(1).max(60);
const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("CREATE_TAB"), tableId: z.string().min(1), name: tabNameSchema }),
  z.object({ action: z.literal("RENAME_TAB"), tabId: z.string().min(1), name: tabNameSchema }),
  z.object({ action: z.literal("CLOSE_EMPTY_TAB"), tabId: z.string().min(1) }),
  z.object({ action: z.literal("CANCEL_TAB"), tabId: z.string().min(1), reason: z.string().trim().min(3).max(200) }),
  z.object({ action: z.literal("ADD_ITEM"), tableId: z.string().min(1), tabId: z.string().min(1).optional(), productId: z.string().min(1), notes: z.string().trim().max(300).optional(), selectedOptions: z.array(optionSelectionSchema).max(10).optional() }),
  z.object({ action: z.literal("CHANGE_ITEM"), tabItemId: z.string().min(1), quantity: z.number().int().min(0).max(999) }),
  z.object({ action: z.literal("CANCEL_SENT_ITEM"), tabItemId: z.string().min(1), quantity: z.number().int().positive().max(999), reason: z.string().trim().min(3).max(200) }),
  z.object({ action: z.literal("SEND_ORDER"), computerPrint: z.boolean().default(false), tabId: z.string().min(1), printKitchen: z.boolean().default(true), takeaway: z.boolean().default(false) }),
  z.object({ action: z.literal("CHANGE_ORDER_STATUS"), orderId: z.string().min(1), status: z.enum(OrderStatus) }),
]);

const floorInclude = {
  tabs: { where: { status: "OPEN" as const }, orderBy: { openedAt: "asc" as const }, include: { openedBy: { select: { id: true, name: true, username: true } }, items: { where: { active: true }, orderBy: { createdAt: "asc" as const } }, orders: { orderBy: { sentAt: "asc" as const }, include: { sentBy: { select: { id: true, name: true, username: true } }, items: { include: { cancellations: true, tabItem: { select: { productId: true, notes: true, selectedOptionsSnapshot: true } } } }, statusHistory: { include: { actor: { select: { id: true, name: true, username: true } } }, orderBy: { createdAt: "asc" as const } } } } } },
} satisfies Prisma.DiningTableInclude;

class IngredientOptionError extends Error {}

async function stationLookup(establishmentId: string) {
  const [links, stations] = await Promise.all([
    db.productStation.findMany({ where: { establishmentId } }),
    db.preparationStation.findMany({ where: { establishmentId, active: true }, orderBy: { name: "asc" }, include: { integrations: { where: { category: "PRINTER", active: true }, take: 1 } } }),
  ]);
  return { byProduct: new Map(links.map(link => [link.productId, link.stationId])), stations: stations.map(station => ({ id: station.id, name: station.name, printerDriver: station.integrations[0]?.driver ?? "manual", printerConfig: (station.integrations[0]?.config as Record<string, string>) ?? {} })) };
}

async function actor() {
  const session = await getCurrentSession(); if (!session) return null;
  const membership = await db.organizationMembership.findFirst({ where: { userId: session.user.id, organizationId: session.organization.id, status: MembershipStatus.ACTIVE } });
  return membership ? session : null;
}

async function serializeTables(tables: Awaited<ReturnType<typeof loadTables>>, byProduct: Map<string, string>) {
  const ids = tables.flatMap(table => table.tabs.flatMap(tab => tab.orders.map(order => order.id)));
  const deliveries = ids.length ? await db.deliveryOrder.findMany({ where: { kitchenOrderId: { in: ids } }, include: { items: true } }) : [];
  return tables.map(table => {
    const allTabs = table.tabs.map(tab => ({ ...tab,
      linkedOrder: deliveries.find(d => tab.orders.some(o => o.id === d.kitchenOrderId)) ? { id: deliveries.find(d => tab.orders.some(o => o.id === d.kitchenOrderId))!.id, customerName: deliveries.find(d => tab.orders.some(o => o.id === d.kitchenOrderId))!.customerName } : null,
      items: deliveries.find(d => tab.orders.some(o => o.id === d.kitchenOrderId))?.items.map(item => ({ ...item, quantity: Number(item.quantity), sentQuantity: Number(item.quantity), unitPrice: Number(item.unitPrice), active: true, notes: null })) ?? tab.items.map(item => ({ ...item, quantity: Number(item.quantity), sentQuantity: Number(item.sentQuantity), unitPrice: Number(item.unitPrice) })),
      orders: tab.orders.map(order => ({ ...order, tabName: tab.name, tableNumber: table.number,
        items: order.items.map(item => ({ ...item, quantity: Number(item.quantity), stationId: byProduct.get(item.tabItem.productId ?? "") ?? null, selectedOptionsSnapshot: item.tabItem.selectedOptionsSnapshot, notes: item.tabItem.notes, cancelledQuantity: item.cancellations.reduce((sum, cancellation) => sum + Number(cancellation.quantity), 0), cancellations: item.cancellations.map(cancellation => ({ ...cancellation, quantity: Number(cancellation.quantity) })) })) }))
    }));
    const tabs = allTabs.filter(tab => tab.status === "OPEN");
    const kitchenOrders = allTabs.flatMap(tab => tab.orders.filter(order => !["DELIVERED", "CANCELLED"].includes(order.status)).map(order => ({ ...order, tableId: table.id, tableNumber: table.number, tabId: tab.id, isCounter: false, delivery: null })));
    return { ...table, tabs, tab: tabs[0] ?? null, kitchenOrders };
  });
}

async function loadTables(establishmentId: string, viewer: { userId: string; canManageFloor: boolean }) {
  return db.diningTable.findMany({ where: { establishmentId, active: true, isCounter: false, ...(viewer.canManageFloor ? {} : { OR: [{ assignedWaiterId: null }, { assignedWaiterId: viewer.userId }] }) }, include: floorInclude, orderBy: { number: "asc" } });
}

// A mesa virtual do PDV/delivery não aparece no mapa físico do salão. Seus pedidos
// são carregados separadamente para compor a fila da cozinha.
async function loadCounterOrders(establishmentId: string) {
  const tabs = await db.tab.findMany({
    where: { establishmentId, table: { isCounter: true }, orders: { some: { status: { notIn: ["DELIVERED", "CANCELLED"] } } } },
    include: { orders: { where: { status: { notIn: ["DELIVERED", "CANCELLED"] } }, orderBy: { sentAt: "asc" }, include: { sentBy: { select: { id: true, name: true, username: true } }, items: { include: { cancellations: true, tabItem: { select: { productId: true, notes: true, selectedOptionsSnapshot: true } } } }, statusHistory: { include: { actor: { select: { id: true, name: true, username: true } } }, orderBy: { createdAt: "asc" } } } } },
  });
  // Delivery também usa a mesa virtual "Balcão" (ADR 0050); o vínculo kitchenOrderId identifica quais
  // pedidos da fila vieram do delivery, para a cozinha não confundi-los com vendas do PDV.
  const orderIds = tabs.flatMap(tab => tab.orders.map(order => order.id));
  const deliveries = orderIds.length ? await db.deliveryOrder.findMany({ where: { establishmentId, OR: [{ kitchenOrderId: { in: orderIds } }, { supplements: { some: { id: { in: orderIds } } } }] }, select: { supplements: { select: { id: true } }, id: true, kitchenOrderId: true, ifoodImport: true, origin: true, customerName: true, status: true, fulfillment: true } }) : [];
  const deliveryByOrder = new Map(deliveries.flatMap(delivery => [delivery.kitchenOrderId!, ...delivery.supplements.map(item => item.id)].map(id => [id, { externalNumber: ifoodMetadata(delivery.ifoodImport)?.displayId, fulfillment: delivery.fulfillment, deliveryOrderId: delivery.id, status: delivery.status, origin: delivery.origin, customerName: delivery.customerName.trim().split(/\s+/)[0] ?? "" }] as const)));
  return { tabs, deliveryByOrder };
}

function serializeCounterOrders({ tabs, deliveryByOrder }: Awaited<ReturnType<typeof loadCounterOrders>>, byProduct: Map<string, string>) {
  return tabs.flatMap(tab => tab.orders.map(order => ({
    ...order,
    items: order.items.map(item => ({ ...item, quantity: Number(item.quantity), stationId: byProduct.get(item.tabItem.productId ?? "") ?? null, selectedOptionsSnapshot: item.tabItem.selectedOptionsSnapshot, notes: item.tabItem.notes, cancelledQuantity: item.cancellations.reduce((sum, cancellation) => sum + Number(cancellation.quantity), 0), cancellations: item.cancellations.map(cancellation => ({ ...cancellation, quantity: Number(cancellation.quantity) })) })),
    tableId: null, tableNumber: 0, tabId: tab.id, isCounter: true, delivery: deliveryByOrder.get(order.id) ?? null,
  })));
}

export async function GET(request: Request) {
  if (!isSameOrigin(request)) return Response.json({ error: "Origem inválida." }, { status: 403 });
  if (isLocalAuthEnabled()) { const session = await getLocalSession(); if (!session) return Response.json({ error: "Não autenticado." }, { status: 401 }); if (!session.canOperateFloor) return Response.json({ error: "Acesso negado ao salão." }, { status: 403 }); return Response.json(getLocalFloor(session.establishment.id, { userId: session.user.id, canManageFloor: session.canManageFloor })); }
  const session = await actor(); if (!session) return Response.json({ error: "Não autenticado." }, { status: 401 }); if (!session.canOperateFloor) return Response.json({ error: "Acesso negado ao salão." }, { status: 403 });
  const { byProduct, stations } = await stationLookup(session.establishment.id);
  const tables = await serializeTables(await loadTables(session.establishment.id, { userId: session.user.id, canManageFloor: session.canManageFloor }), byProduct);
  const tableOrders = tables.flatMap(table => table.kitchenOrders);
  const counterOrders = serializeCounterOrders(await loadCounterOrders(session.establishment.id), byProduct);
  const unit = await db.establishment.findUniqueOrThrow({ where: { id: session.establishment.id }, select: { serviceRate: true, kitchenPrintAgents: { where: { active: true }, take: 1, select: { printConfig: true, lastSeenAt: true, problem: true } } } });
  const printer = unit.kitchenPrintAgents[0];
  const printWarning = !printer?.printConfig ? undefined
    : !printer.lastSeenAt || Date.now() - printer.lastSeenAt.getTime() > 60000 ? "Central de impressão offline. Confira os pedidos na cozinha."
    : printer.problem ? "Confira a central de impressão. Há um alerta na unidade." : undefined;
  return Response.json({ printWarning, tables, orders: [...tableOrders, ...counterOrders], stations, serviceRate: Number(unit.serviceRate) });
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return Response.json({ error: "Origem inválida." }, { status: 403 });
  const parsed = actionSchema.safeParse(await request.json().catch(() => null)); if (!parsed.success) return Response.json({ error: "Operação do salão inválida." }, { status: 400 });
  const data = parsed.data;
  if (isLocalAuthEnabled()) {
    const session = await getLocalSession(); if (!session) return Response.json({ error: "Não autenticado." }, { status: 401 }); if (!session.canOperateFloor) return Response.json({ error: "Acesso negado ao salão." }, { status: 403 });
    const base = { organizationId: session.organization.id, establishmentId: session.establishment.id, establishmentName: session.establishment.name, actorId: session.user.id, actorName: session.user.name, actorUsername: session.user.username, ...requestAuditMetadata(request) };
    if (data.action === "CREATE_TAB" || data.action === "RENAME_TAB" || data.action === "CLOSE_EMPTY_TAB") {
      const result = manageLocalNamedTab(session.establishment.id, session.user.id, data);
      if (typeof result === "string") return Response.json({ error: result === "DUPLICATE_NAME" ? "Nome já usado nesta mesa." : result === "TAB_NOT_EMPTY" ? "Comanda ainda possui consumo." : "Comanda não encontrada." }, { status: 409 });
      recordLocalAudit({ ...base, action: data.action === "CREATE_TAB" ? "TAB_OPEN" : data.action === "RENAME_TAB" ? "UPDATE" : "TAB_CLOSE", entityType: "Tab", entityId: result.tab.id, reason: "Identificação de comanda por nome", after: { name: result.tab.name, tableNumber: result.table.number, status: result.tab.status } });
      return Response.json({ ...getLocalFloor(session.establishment.id, { userId: session.user.id, canManageFloor: session.canManageFloor }), createdTabId: data.action === "CREATE_TAB" ? result.tab.id : undefined });
    }
    if (data.action === "CANCEL_TAB") {
      const result = cancelLocalTab({ establishmentId: session.establishment.id, tabId: data.tabId, actorId: session.user.id, reason: data.reason, canCancelSentItems: session.canCancelSentItems });
      if (typeof result === "string") return Response.json({ error: result === "CANCEL_PERMISSION_REQUIRED" ? "Você não tem permissão para cancelar itens enviados." : result === "LINKED_ORDER" ? "Cancele o pedido vinculado na tela de Delivery." : result === "TAB_ALREADY_PAID" ? "Esta comanda já foi paga." : "Comanda não encontrada." }, { status: result === "CANCEL_PERMISSION_REQUIRED" ? 403 : 409 });
      recordLocalAudit({ ...base, action: "TAB_CLOSE", entityType: "Tab", entityId: result.tab.id, reason: data.reason, after: { status: "CANCELLED", tableNumber: result.table.number, sent: result.sent, freedTable: result.freedTable } });
      return Response.json(getLocalFloor(session.establishment.id, { userId: session.user.id, canManageFloor: session.canManageFloor }));
    }
    if (data.action === "ADD_ITEM") {
      const product = listLocalCatalog(session.establishment.id).find(item => item.id === data.productId && item.channels.includes("FLOOR"));
      if (!product) return Response.json({ error: "Produto indisponível no salão." }, { status: 409 });
      const resolved = resolveIngredientSelections(product.ingredientGroups, data.selectedOptions);
      if ("error" in resolved) return Response.json({ error: resolved.error }, { status: 400 });
      const unitPrice = Math.round((product.price + resolved.priceDelta + Number.EPSILON) * 100) / 100;
      const result = addLocalTabItem({ establishmentId: session.establishment.id, tableId: data.tableId, tabId: data.tabId, operatorId: session.user.id, product: { id: product.id, name: product.name }, unitPrice, notes: data.notes || undefined, selectedOptionsSnapshot: resolved.snapshot.length ? resolved.snapshot : undefined });
      if (result === "TABLE_NOT_FOUND") return Response.json({ error: "Mesa não encontrada." }, { status: 404 });
      if (result.opened) recordLocalAudit({ ...base, action: "TAB_OPEN", entityType: "Tab", entityId: result.tab.id, reason: `Comanda aberta na mesa ${result.table.number}`, after: { tableId: result.table.id, tableNumber: result.table.number } });
      recordLocalAudit({ ...base, action: "TAB_ITEM_CHANGE", entityType: "TabItem", entityId: result.item.id, reason: `${product.name} adicionado à mesa ${result.table.number}`, before: { quantity: result.beforeQuantity }, after: { quantity: result.item.quantity, productId: product.id, productName: product.name, unitPrice, selectedOptionsSnapshot: resolved.snapshot, notes: data.notes } });
      return Response.json(getLocalFloor(session.establishment.id, { userId: session.user.id, canManageFloor: session.canManageFloor }), { status: result.opened ? 201 : 200 });
    }
    if (data.action === "CHANGE_ITEM") { const result = changeLocalTabItem({ establishmentId: session.establishment.id, tabItemId: data.tabItemId, quantity: data.quantity }); if (result === "ITEM_NOT_FOUND") return Response.json({ error: "Item da comanda não encontrado." }, { status: 404 }); if (result === "ALREADY_SENT") return Response.json({ error: "Itens já enviados exigem cancelamento justificado." }, { status: 409 }); recordLocalAudit({ ...base, action: "TAB_ITEM_CHANGE", entityType: "TabItem", entityId: result.item.id, reason: data.quantity === 0 ? `Item removido da mesa ${result.table.number}` : `Quantidade alterada na mesa ${result.table.number}`, before: { quantity: result.beforeQuantity }, after: { quantity: data.quantity, active: data.quantity > 0, productName: result.item.productName } }); return Response.json(getLocalFloor(session.establishment.id, { userId: session.user.id, canManageFloor: session.canManageFloor })); }
    if (data.action === "CANCEL_SENT_ITEM") { if (!session.canCancelSentItems) return Response.json({ error: "Você não tem permissão para cancelar itens enviados." }, { status: 403 }); const result = cancelLocalSentItem({ establishmentId: session.establishment.id, tabItemId: data.tabItemId, quantity: data.quantity, reason: data.reason, actorId: session.user.id }); if (result === "ITEM_NOT_FOUND") return Response.json({ error: "Item da comanda não encontrado." }, { status: 404 }); if (result === "INVALID_CANCEL_QUANTITY") return Response.json({ error: "Quantidade de cancelamento inválida." }, { status: 409 }); recordLocalAudit({ ...base, action: "TAB_ITEM_CANCEL", entityType: "TabItem", entityId: result.item.id, reason: data.reason, before: result.before, after: { quantity: result.item.quantity, sentQuantity: result.item.sentQuantity, cancelledQuantity: data.quantity, tableNumber: result.table.number } }); return Response.json(getLocalFloor(session.establishment.id, { userId: session.user.id, canManageFloor: session.canManageFloor })); }
    if (data.action === "SEND_ORDER") { const result = sendLocalOrder({ establishmentId: session.establishment.id, tabId: data.tabId, operatorId: session.user.id, printKitchen: data.printKitchen, takeaway: data.takeaway }); if (result === "TAB_NOT_FOUND") return Response.json({ error: "Comanda não encontrada." }, { status: 404 }); if (result === "NOTHING_TO_SEND") return Response.json({ error: "Não há novos itens para enviar." }, { status: 409 }); recordLocalAudit({ ...base, action: "ORDER_SENT", entityType: "Order", entityId: result.order.id, reason: `Pedido enviado para a cozinha — mesa ${result.table.number}`, after: { tabId: result.tab.id, tableNumber: result.table.number, takeaway: result.order.takeaway, items: result.order.items } }); return Response.json(getLocalFloor(session.establishment.id, { userId: session.user.id, canManageFloor: session.canManageFloor }), { status: 201 }); }
    const result = changeLocalOrderStatus({ establishmentId: session.establishment.id, orderId: data.orderId, status: data.status, actorId: session.user.id }); if (result === "ORDER_NOT_FOUND") return Response.json({ error: "Pedido não encontrado." }, { status: 404 }); if (result === "DELIVERY_HANDOFF_REQUIRED") return Response.json({ error: "Registre a saída para entrega na tela de delivery." }, { status: 409 }); if (result === "INVALID_ORDER_TRANSITION") return Response.json({ error: "Esta mudança de etapa não é permitida." }, { status: 409 }); recordLocalAudit({ ...base, action: "ORDER_STATUS_CHANGE", entityType: "Order", entityId: result.order.id, reason: `Etapa do pedido alterada — ${result.table ? `mesa ${result.table.number}` : "Balcão"}`, before: { status: result.before }, after: { status: result.order.status } }); return Response.json(getLocalFloor(session.establishment.id, { userId: session.user.id, canManageFloor: session.canManageFloor }));
  }

  const session = await actor(); if (!session) return Response.json({ error: "Não autenticado." }, { status: 401 }); if (!session.canOperateFloor) return Response.json({ error: "Acesso negado ao salão." }, { status: 403 });
  try {
    if (["ADD_ITEM", "CHANGE_ITEM", "CANCEL_SENT_ITEM", "SEND_ORDER", "CANCEL_TAB"].includes(data.action)) {
      const tabId = "tabItemId" in data ? (await db.tabItem.findUnique({ where: { id: data.tabItemId }, select: { tabId: true } }))?.tabId : "tabId" in data ? data.tabId : undefined;
      const ids = tabId ? (await db.order.findMany({ where: { tabId, tab: { establishmentId: session.establishment.id } }, select: { id: true } })).map(o => o.id) : [];
      if (ids.length && await db.deliveryOrder.findFirst({ where: { kitchenOrderId: { in: ids }, establishmentId: session.establishment.id } })) return Response.json({ error: data.action === "CANCEL_TAB" ? "Cancele o pedido vinculado na tela de Delivery." : "Use Acrescentar itens / adicionais nesta comanda vinculada." }, { status: 409 });
    }
    const centralPrint = data.action === "SEND_ORDER" && !!(await db.kitchenPrintAgent.findFirst({ where: { establishmentId: session.establishment.id, active: true }, select: { printConfig: true } }))?.printConfig;
    if (data.action === "SEND_ORDER" && data.computerPrint && !centralPrint) data.printKitchen = false;
    let createdTabId: string | undefined;
    if (data.action === "CREATE_TAB" || data.action === "RENAME_TAB" || data.action === "CLOSE_EMPTY_TAB") createdTabId = await manageNamedTab(session, data, request);
    else if (data.action === "CANCEL_TAB") await cancelTab(session, data, request);
    else if (data.action === "ADD_ITEM") await addItem(session, data, request);
    else if (data.action === "CHANGE_ITEM") await changeItem(session, data, request);
    else if (data.action === "CANCEL_SENT_ITEM") { if (!session.canCancelSentItems) return Response.json({ error: "Você não tem permissão para cancelar itens enviados." }, { status: 403 }); await cancelSentItem(session, data, request); }
    else if (data.action === "SEND_ORDER") await sendOrder(session, data, request);
    else await changeOrderStatus(session, data, request);
    const { byProduct, stations } = await stationLookup(session.establishment.id);
    const tables = await serializeTables(await loadTables(session.establishment.id, { userId: session.user.id, canManageFloor: session.canManageFloor }), byProduct); const tableOrders = tables.flatMap(table => table.kitchenOrders);
    const counterOrders = serializeCounterOrders(await loadCounterOrders(session.establishment.id), byProduct);
    return Response.json({ tables, orders: [...tableOrders, ...counterOrders], stations, createdTabId, centralPrint });
  } catch (error) {
    if (error instanceof IngredientOptionError) return Response.json({ error: error.message }, { status: 400 });
    const messages: Record<string, [string, number]> = { SELECT_TAB: ["Selecione a comanda pelo nome antes de adicionar o item.", 409], TAB_NOT_EMPTY: ["Esta comanda ainda possui consumo. Feche pelo pagamento.", 409], CANCEL_PERMISSION_REQUIRED: ["Você não tem permissão para cancelar itens enviados.", 403], TAB_ALREADY_PAID: ["Esta comanda já foi paga.", 409], LINKED_ORDER: ["Cancele o pedido vinculado na tela de Delivery.", 409], DELIVERY_HANDOFF_REQUIRED: ["Registre a saída para entrega na tela de delivery.", 409], TABLE_NOT_FOUND: ["Mesa não encontrada.", 404], PRODUCT_NOT_AVAILABLE: ["Produto indisponível no salão.", 409], ITEM_NOT_FOUND: ["Item da comanda não encontrado.", 404], ALREADY_SENT: ["Itens já enviados exigem cancelamento justificado.", 409], INVALID_CANCEL_QUANTITY: ["Quantidade de cancelamento inválida.", 409], TAB_NOT_FOUND: ["Comanda não encontrada.", 404], NOTHING_TO_SEND: ["Não há novos itens para enviar.", 409], ORDER_NOT_FOUND: ["Pedido não encontrado.", 404], INVALID_ORDER_TRANSITION: ["Esta mudança de etapa não é permitida.", 409] };
    const known = error instanceof Error ? messages[error.message] : undefined; if (known) return Response.json({ error: known[0] }, { status: known[1] });
    if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2002" || error.code === "P2034")) return Response.json({ error: "Nome já usado nesta mesa ou comanda alterada por outra pessoa. Atualize e tente novamente." }, { status: 409 });
    return Response.json({ error: "Não foi possível atualizar o salão." }, { status: 500 });
  }
}

type Session = NonNullable<Awaited<ReturnType<typeof getCurrentSession>>>;
async function addItem(session: Session, data: Extract<z.infer<typeof actionSchema>, { action: "ADD_ITEM" }>, request: Request) {
  await db.$transaction(async tx => {
    const table = await tx.diningTable.findFirst({ where: { id: data.tableId, establishmentId: session.establishment.id, active: true, isCounter: false } }); if (!table) throw new Error("TABLE_NOT_FOUND");
    const product = await tx.product.findFirst({ where: { id: data.productId, organizationId: session.organization.id, active: true }, include: { ingredientGroups: { where: { active: true }, include: { options: { where: { active: true } } } }, comboGroups: comboGroupsInclude, variants: { where: { isDefault: true, active: true }, take: 1, include: { offerings: { where: { establishmentId: session.establishment.id, channel: "FLOOR", active: true }, take: 1 } } } } });
    const offering = product?.variants[0]?.offerings[0]; if (!product || !offering) throw new Error("PRODUCT_NOT_AVAILABLE");
    const groups = product.isCombo ? mapComboGroupsToIngredientGroups(product.comboGroups) : product.ingredientGroups.map(group => ({ id: group.id, name: group.name, minSelections: group.minSelections, maxSelections: group.maxSelections, active: group.active, options: group.options.map(option => ({ id: option.id, name: option.name, priceDelta: Number(option.priceDelta), active: option.active })) }));
    const resolved = resolveIngredientSelections(groups, data.selectedOptions);
    if ("error" in resolved) throw new IngredientOptionError(resolved.error);
    const unitPrice = Math.round((Number(offering.price) + resolved.priceDelta + Number.EPSILON) * 100) / 100;
    const selectedOptionsSnapshot: Prisma.InputJsonValue | typeof Prisma.JsonNull = resolved.snapshot.length ? resolved.snapshot : Prisma.JsonNull;
    const openTabs = await tx.tab.findMany({ where: { tableId: table.id, establishmentId: session.establishment.id, status: "OPEN", ...(data.tabId ? { id: data.tabId } : {}) }, take: 2 });
    if (!data.tabId && openTabs.length > 1) throw new Error("SELECT_TAB");
    if (data.tabId && !openTabs.length) throw new Error("TAB_NOT_FOUND");
    let tab = openTabs[0] ?? null;
    if (!tab) { tab = await tx.tab.create({ data: { establishmentId: session.establishment.id, tableId: table.id, openedById: session.user.id } }); await tx.auditEvent.create({ data: { organizationId: session.organization.id, establishmentId: session.establishment.id, actorId: session.user.id, action: "TAB_OPEN", entityType: "Tab", entityId: tab.id, reason: `Comanda aberta na mesa ${table.number}`, after: { tableId: table.id, tableNumber: table.number }, ...requestAuditMetadata(request) } }); }
    if (await tx.deliveryOrder.findFirst({ where: { establishmentId: session.establishment.id, kitchenOrderId: { in: (await tx.order.findMany({ where: { tabId: tab.id }, select: { id: true } })).map(o => o.id) } } })) throw new IngredientOptionError("Use Acrescentar itens / adicionais nesta comanda vinculada.");
    // Itens com opções escolhidas nunca são agrupados com outra linha existente — cada personalização
    // vira sua própria linha na comanda, espelhando o critério do carrinho local (lib/local-floor.ts).
    const current = resolved.snapshot.length || data.notes ? null : await tx.tabItem.findFirst({ where: { tabId: tab.id, productId: product.id, active: true, notes: null, selectedOptionsSnapshot: { equals: Prisma.JsonNull } } });
    const item = current ? await tx.tabItem.update({ where: { id: current.id }, data: { quantity: { increment: 1 } } }) : await tx.tabItem.create({ data: { tabId: tab.id, productId: product.id, productName: product.name, quantity: 1, unitPrice, notes: data.notes || null, selectedOptionsSnapshot, addedById: session.user.id } });
    await tx.auditEvent.create({ data: { organizationId: session.organization.id, establishmentId: session.establishment.id, actorId: session.user.id, action: "TAB_ITEM_CHANGE", entityType: "TabItem", entityId: item.id, reason: `${product.name} adicionado à mesa ${table.number}`, before: { quantity: Number(current?.quantity ?? 0) }, after: { quantity: Number(item.quantity), productId: product.id, productName: product.name, unitPrice, selectedOptionsSnapshot: resolved.snapshot, notes: data.notes, tabId: tab.id, tableNumber: table.number }, ...requestAuditMetadata(request) } });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

async function changeItem(session: Session, data: Extract<z.infer<typeof actionSchema>, { action: "CHANGE_ITEM" }>, request: Request) {
  await db.$transaction(async tx => { const item = await tx.tabItem.findFirst({ where: { id: data.tabItemId, tab: { establishmentId: session.establishment.id, status: "OPEN" } }, include: { tab: { include: { table: true } } } }); if (!item) throw new Error("ITEM_NOT_FOUND"); if (data.quantity < Number(item.sentQuantity)) throw new Error("ALREADY_SENT"); const updated = await tx.tabItem.update({ where: { id: item.id }, data: { quantity: data.quantity, active: data.quantity > 0 } }); await tx.auditEvent.create({ data: { organizationId: session.organization.id, establishmentId: session.establishment.id, actorId: session.user.id, action: "TAB_ITEM_CHANGE", entityType: "TabItem", entityId: item.id, reason: data.quantity === 0 ? `Item removido da mesa ${item.tab.table.number}` : `Quantidade alterada na mesa ${item.tab.table.number}`, before: { quantity: Number(item.quantity), active: item.active }, after: { quantity: Number(updated.quantity), active: updated.active, productName: item.productName, tabId: item.tabId, tableNumber: item.tab.table.number }, ...requestAuditMetadata(request) } }); }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

async function cancelSentItem(session: Session, data: Extract<z.infer<typeof actionSchema>, { action: "CANCEL_SENT_ITEM" }>, request: Request) {
  await db.$transaction(async tx => {
    const item = await tx.tabItem.findFirst({ where: { id: data.tabItemId, tab: { establishmentId: session.establishment.id, status: "OPEN" } }, include: { tab: { include: { table: true } } } });
    if (!item) throw new Error("ITEM_NOT_FOUND");
    if (data.quantity > Number(item.sentQuantity)) throw new Error("INVALID_CANCEL_QUANTITY");
    const orderItems = await tx.orderItem.findMany({ where: { tabItemId: item.id }, include: { cancellations: true, order: true }, orderBy: { order: { sentAt: "desc" } } });
    let remaining = data.quantity; const affectedOrderIds = new Set<string>();
    for (const orderItem of orderItems) {
      const available = Number(orderItem.quantity) - orderItem.cancellations.reduce((sum, cancellation) => sum + Number(cancellation.quantity), 0);
      const quantity = Math.min(remaining, available); if (quantity <= 0) continue;
      await tx.orderItemCancellation.create({ data: { orderItemId: orderItem.id, quantity, reason: data.reason, actorId: session.user.id } });
      affectedOrderIds.add(orderItem.orderId); remaining -= quantity; if (remaining === 0) break;
    }
    if (remaining > 0) throw new Error("INVALID_CANCEL_QUANTITY");
    const updated = await tx.tabItem.update({ where: { id: item.id }, data: { quantity: { decrement: data.quantity }, sentQuantity: { decrement: data.quantity }, active: Number(item.quantity) > data.quantity } });
    for (const orderId of affectedOrderIds) {
      const order = await tx.order.findUnique({ where: { id: orderId }, include: { items: { include: { cancellations: true } } } });
      if (order && order.status !== "CANCELLED" && order.items.every(orderItem => orderItem.cancellations.reduce((sum, cancellation) => sum + Number(cancellation.quantity), 0) >= Number(orderItem.quantity))) {
        await tx.order.update({ where: { id: order.id }, data: { status: "CANCELLED" } });
        await tx.orderStatusHistory.create({ data: { orderId: order.id, status: "CANCELLED", actorId: session.user.id } });
      }
    }
    await tx.auditEvent.create({ data: { organizationId: session.organization.id, establishmentId: session.establishment.id, actorId: session.user.id, action: "TAB_ITEM_CANCEL", entityType: "TabItem", entityId: item.id, reason: data.reason, before: { quantity: Number(item.quantity), sentQuantity: Number(item.sentQuantity), productName: item.productName }, after: { quantity: Number(updated.quantity), sentQuantity: Number(updated.sentQuantity), cancelledQuantity: data.quantity, tableNumber: item.tab.table.number, affectedOrderIds: [...affectedOrderIds] }, ...requestAuditMetadata(request) } });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

async function cancelTab(session: Session, data: Extract<z.infer<typeof actionSchema>, { action: "CANCEL_TAB" }>, request: Request) {
  await db.$transaction(async tx => {
    const tab = await tx.tab.findFirst({ where: { id: data.tabId, establishmentId: session.establishment.id, status: "OPEN", table: { isCounter: false } }, include: { table: true, items: true, orders: { include: { items: { include: { cancellations: true } } } } } });
    if (!tab) throw new Error("TAB_NOT_FOUND");
    if (tab.saleId) throw new Error("TAB_ALREADY_PAID");
    const orderIds = tab.orders.map(order => order.id);
    if (orderIds.length && await tx.deliveryOrder.findFirst({ where: { establishmentId: session.establishment.id, kitchenOrderId: { in: orderIds } } })) throw new Error("LINKED_ORDER");
    const hasSentItems = tab.orders.some(order => order.items.some(item => Number(item.quantity) > item.cancellations.reduce((sum, cancellation) => sum + Number(cancellation.quantity), 0)));
    if (hasSentItems && !session.canCancelSentItems) throw new Error("CANCEL_PERMISSION_REQUIRED");
    const now = new Date();
    for (const order of tab.orders) {
      for (const item of order.items) {
        const remaining = Number(item.quantity) - item.cancellations.reduce((sum, cancellation) => sum + Number(cancellation.quantity), 0);
        if (remaining > 0) await tx.orderItemCancellation.create({ data: { orderItemId: item.id, quantity: remaining, reason: data.reason, actorId: session.user.id } });
      }
      if (order.status !== "CANCELLED") {
        await tx.order.update({ where: { id: order.id }, data: { status: "CANCELLED" } });
        await tx.orderStatusHistory.create({ data: { orderId: order.id, status: "CANCELLED", actorId: session.user.id } });
      }
    }
    if (orderIds.length) await tx.kitchenPrintJob.updateMany({ where: { orderId: { in: orderIds }, status: "PENDING" }, data: { status: "SKIPPED" } });
    await tx.tabItem.updateMany({ where: { tabId: tab.id }, data: { quantity: 0, sentQuantity: 0, active: false } });
    await tx.tab.update({ where: { id: tab.id }, data: { status: "CANCELLED", closedAt: now } });
    await tx.auditEvent.create({ data: { organizationId: session.organization.id, establishmentId: session.establishment.id, actorId: session.user.id, action: "TAB_CLOSE", entityType: "Tab", entityId: tab.id, reason: data.reason, before: { status: "OPEN", itemCount: tab.items.filter(item => item.active).length }, after: { status: "CANCELLED", tableNumber: tab.table.number, orderIds, sent: hasSentItems }, ...requestAuditMetadata(request) } });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

async function sendOrder(session: Session, data: Extract<z.infer<typeof actionSchema>, { action: "SEND_ORDER" }>, request: Request) {
  await db.$transaction(async tx => { const tab = await tx.tab.findFirst({ where: { id: data.tabId, establishmentId: session.establishment.id, status: "OPEN" }, include: { table: true, items: { where: { active: true } } } }); if (!tab) throw new Error("TAB_NOT_FOUND"); const pending = tab.items.map(item => ({ item, quantity: Number(item.quantity) - Number(item.sentQuantity) })).filter(entry => entry.quantity > 0); if (!pending.length) throw new Error("NOTHING_TO_SEND"); const order = await tx.order.create({ data: { tabId: tab.id, sentById: session.user.id, printKitchen: data.printKitchen, takeaway: data.takeaway, items: { create: pending.map(entry => ({ tabItemId: entry.item.id, productName: entry.item.productName, quantity: entry.quantity })) }, statusHistory: { create: { status: "RECEIVED", actorId: session.user.id } } } }); for (const entry of pending) await tx.tabItem.update({ where: { id: entry.item.id }, data: { sentQuantity: entry.item.quantity } }); await tx.auditEvent.create({ data: { organizationId: session.organization.id, establishmentId: session.establishment.id, actorId: session.user.id, action: "ORDER_SENT", entityType: "Order", entityId: order.id, reason: `Pedido enviado para a cozinha — mesa ${tab.table.number}`, after: { tabId: tab.id, tableNumber: tab.table.number, takeaway: data.takeaway, items: pending.map(entry => ({ tabItemId: entry.item.id, productName: entry.item.productName, quantity: entry.quantity })) }, ...requestAuditMetadata(request) } }); }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

async function changeOrderStatus(session: Session, data: Extract<z.infer<typeof actionSchema>, { action: "CHANGE_ORDER_STATUS" }>, request: Request) {
  const next: Partial<Record<OrderStatus, OrderStatus>> = { RECEIVED: "PREPARING", PREPARING: "READY", READY: "DELIVERED" };
  const deliveryToNotify = await db.$transaction(async tx => {
    const order = await tx.order.findFirst({ where: { id: data.orderId, tab: { establishmentId: session.establishment.id, status: { in: ["OPEN", "PAID"] } } }, include: { tab: { include: { table: true } } } });
    if (!order) throw new Error("ORDER_NOT_FOUND");
    const delivery = order.tab.table.isCounter ? await tx.deliveryOrder.findFirst({ where: { establishmentId: session.establishment.id, OR: [{ kitchenOrderId: order.id }, { id: order.deliveryParentId ?? "" }] } }) : null;
    if (delivery) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`delivery:${delivery.id}`}))`;
    const reconcile = delivery && deliveryFinished(delivery.status) && !["DELIVERED", "CANCELLED"].includes(order.status) && data.status === "DELIVERED";
    if (!reconcile && next[order.status] !== data.status) throw new Error("INVALID_ORDER_TRANSITION");
    if (delivery && !isMarketplaceOrder(delivery.origin) && !deliveryFinished(delivery.status) && delivery.status !== "OUT_FOR_DELIVERY" && data.status === "DELIVERED") throw new Error("DELIVERY_HANDOFF_REQUIRED");
    if (delivery && isMarketplaceOrder(delivery.origin) && !reconcile && data.status === "DELIVERED") await tx.deliveryOrder.update({ where: { id: delivery.id }, data: { status: "DELIVERED" } });
    const status = reconcile ? (delivery.status === "CANCELLED" ? "CANCELLED" : "DELIVERED") : data.status;
    await tx.order.update({ where: { id: order.id }, data: { status } });
    await tx.orderStatusHistory.create({ data: { orderId: order.id, status, actorId: session.user.id } });
    if (delivery?.status === "RECEIVED" && (status === "PREPARING" || status === "READY")) {
      await tx.deliveryOrder.update({ where: { id: delivery.id }, data: { status: "PREPARING" } });
      await tx.auditEvent.create({ data: { organizationId: session.organization.id, establishmentId: session.establishment.id, actorId: session.user.id, action: "UPDATE", entityType: "DeliveryOrder", entityId: delivery.id, reason: "Preparo atualizado pela cozinha", before: { status: delivery.status }, after: { status: "PREPARING" } } });
    }
    await tx.auditEvent.create({ data: { organizationId: session.organization.id, establishmentId: session.establishment.id, actorId: session.user.id, action: "ORDER_STATUS_CHANGE", entityType: "Order", entityId: order.id, reason: reconcile ? "Encerramento de tíquete pendente de delivery já finalizado" : "Etapa da cozinha alterada", before: { status: order.status }, after: { status, tabId: order.tabId, deliveryOrderId: delivery?.id ?? null }, ...requestAuditMetadata(request) } });
    if (!delivery || isMarketplaceOrder(delivery.origin)) return null;
    const preparing = delivery.status === "RECEIVED" && (status === "PREPARING" || status === "READY");
    const pendingTickets = status === "READY" && delivery.fulfillment === "PICKUP"
      ? await tx.order.count({ where: { OR: [{ id: delivery.kitchenOrderId ?? "" }, { deliveryParentId: delivery.id }], status: { notIn: ["READY", "DELIVERED"] } } })
      : -1;
    return { id: delivery.id, preparing, readyForPickup: pendingTickets === 0 && Boolean(delivery.kitchenOrderId) && !deliveryFinished(delivery.status) };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  if (deliveryToNotify?.preparing) void dispatchDeliveryWhatsAppAutomation(deliveryToNotify.id, "PREPARING").catch(() => {});
  if (deliveryToNotify?.readyForPickup) void dispatchDeliveryWhatsAppAutomation(deliveryToNotify.id, "READY_FOR_PICKUP").catch(() => {});
}
