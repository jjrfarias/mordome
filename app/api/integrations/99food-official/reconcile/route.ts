import { createHash, timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { process99FoodEvent } from "@/lib/99food-official-processing";

export const runtime = "nodejs";
export const maxDuration = 55;

function authorized(request: Request) {
  const secret = process.env.FOOD99_WORKER_SECRET;
  const received = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  if (!secret || !received) return false;
  const expected = createHash("sha256").update(secret).digest();
  const actual = createHash("sha256").update(received).digest();
  return timingSafeEqual(expected, actual);
}

export async function POST(request: Request) {
  if (!authorized(request)) return Response.json({ error: "Acesso negado." }, { status: 401 });
  const events = await db.ninetyNineOfficialEvent.findMany({ where: {
    processedAt: null, orderId: { not: null }, OR: [
      { type: "orderNew", occurredAt: { gt: new Date(Date.now() - 300_000) } },
      { type: "orderConfirm", occurredAt: { gt: new Date(Date.now() - 7 * 86_400_000) } },
    ],
  }, select: { id: true, type: true, appId: true, appShopId: true, occurredAt: true }, orderBy: { receivedAt: "asc" }, take: 50 });
  const links = await db.ninetyNineOfficialStoreLink.findMany({ where: { active: true, activatedAt: { not: null } }, select: { appId: true, appShopId: true, confirmationMode: true, activatedAt: true } });
  const allowed = new Map(links.filter(link => link.confirmationMode === "AUTOMATIC").map(link => [`${link.appId}:${link.appShopId}`, link.activatedAt!]));
  let processed = 0, failed = 0;
  for (const event of events) {
    const key = `${event.appId}:${event.appShopId}`;
    const activatedAt = allowed.get(key);
    if (!activatedAt || event.occurredAt < activatedAt) continue;
    try {
      const result = await process99FoodEvent(db, event.id);
      if (result.processed) processed++;
    } catch {
      failed++;
      console.error({ event: "99food_reconcile_failed", eventId: event.id });
    }
  }
  return Response.json({ processed, failed });
}
