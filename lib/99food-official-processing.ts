import type { PrismaClient } from "../generated/prisma/client.ts";
import { get99FoodAuthToken, confirm99FoodOrder, get99FoodOrderDetail } from "./99food-official-api.ts";
import { normalize99FoodOrder } from "./99food-official-order.ts";
import { importIfoodOrder } from "./ifood-import-service.ts";

type Link = { appId: string; appShopId: string; establishmentId: string; operatorId: string; confirmationMode: string; active: boolean; activatedAt: Date | null };
const tokenCache = new Map<string, { token: string; expiresAt: Date }>();
const tokenRequests = new Map<string, Promise<string>>();

function appSecret(appId: string): string {
  if (appId === process.env.FOOD99_APP_ID && process.env.FOOD99_APP_SECRET) return process.env.FOOD99_APP_SECRET;
  if (appId === process.env.FOOD99_PROD_APP_ID && process.env.FOOD99_PROD_APP_SECRET) return process.env.FOOD99_PROD_APP_SECRET;
  throw new Error("Aplicativo 99Food sem credenciais configuradas.");
}

async function storeToken(link: Link): Promise<string> {
  const key = `${link.appId}:${link.appShopId}`;
  const cached = tokenCache.get(key);
  if (cached && cached.expiresAt.getTime() - Date.now() > 120_000) return cached.token;
  const existing = tokenRequests.get(key);
  if (existing) return existing;
  const request = get99FoodAuthToken({ appId: link.appId, secret: appSecret(link.appId), appShopId: link.appShopId })
    .then(result => { tokenCache.set(key, result); return result.token; })
    .finally(() => { tokenRequests.delete(key); });
  tokenRequests.set(key, request);
  return request;
}

export async function process99FoodEvent(db: PrismaClient, eventId: string, manualConfirmation = false) {
  const event = await db.ninetyNineOfficialEvent.findUnique({ where: { id: eventId } });
  if (!event?.orderId || event.processedAt || !["orderNew", "orderConfirm"].includes(event.type)) return { processed: false };
  const link = await db.ninetyNineOfficialStoreLink.findUnique({ where: { appId_appShopId: { appId: event.appId, appShopId: event.appShopId } } });
  if (!link?.active || !link.activatedAt || event.occurredAt < link.activatedAt) return { processed: false };
  if (link.confirmationMode === "MANUAL" && !manualConfirmation) return { processed: false };
  if (event.type === "orderNew" && Date.now() - event.occurredAt.getTime() >= 300_000) throw new Error("Prazo de confirmação da 99Food expirou.");

  const authToken = await storeToken(link);
  if (event.type === "orderNew") {
    // The merchant app may have accepted it first. Check provider state before sending a duplicate confirmation.
    const before = await get99FoodOrderDetail(authToken, event.orderId);
    if (before.order_info.status === 100) await confirm99FoodOrder(authToken, event.orderId);
  }
  const detail = await get99FoodOrderDetail(authToken, event.orderId);
  if (detail.order_info.status !== 200) {
    if (event.type === "orderNew") throw new Error("99Food ainda não confirmou o pedido.");
    return { processed: false };
  }
  const capture = normalize99FoodOrder({ data: detail }, link.appShopId);
  const establishment = await db.establishment.findUnique({ where: { id: link.establishmentId }, select: { organizationId: true } });
  if (!establishment) throw new Error("Unidade vinculada à 99Food não existe.");
  const imported = await importIfoodOrder(db, {
    establishmentId: link.establishmentId, organizationId: establishment.organizationId, userId: link.operatorId,
  }, capture, "official");
  await db.ninetyNineOfficialEvent.update({ where: { id: event.id }, data: { processedAt: new Date() } });
  if (event.type === "orderConfirm") await db.ninetyNineOfficialEvent.updateMany({
    where: { appId: event.appId, appShopId: event.appShopId, orderId: event.orderId, type: "orderNew", processedAt: null },
    data: { processedAt: new Date() },
  });
  return { processed: true, imported };
}
