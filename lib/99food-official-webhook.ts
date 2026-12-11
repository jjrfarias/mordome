import { createHash, timingSafeEqual } from "node:crypto";
import JSONBig from "json-bigint";
import { z } from "zod";

// The provider signs the exact raw POST body followed by the app secret.
// This is MD5 concatenation, not HMAC-MD5.
export function verify99FoodSignature(body: Uint8Array, signature: string | null, secret: string): boolean {
  if (!secret || !signature || !/^[\da-f]{32}$/i.test(signature)) return false;
  const expected = createHash("md5").update(body).update(secret, "utf8").digest();
  const received = Buffer.from(signature, "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export function signed99FoodAppIds(body: Uint8Array, signature: string | null, apps: { appId: string; secret: string }[]): string[] {
  return apps.filter(app => verify99FoodSignature(body, signature, app.secret)).map(app => app.appId);
}

const numericId = z.union([z.string().regex(/^\d+$/), z.number().int().nonnegative().safe()]).transform(String);
const eventSchema = z.object({
  app_id: numericId,
  app_shop_id: z.string().min(1).max(255),
  type: z.string().min(1).max(100),
  timestamp: z.number().int().nonnegative(),
  data: z.unknown(),
}).passthrough();

export function parse99FoodEvent(body: Uint8Array) {
  const decoded = new TextDecoder("utf-8", { fatal: true }).decode(body);
  const event = eventSchema.parse(JSONBig({ storeAsString: true }).parse(decoded) as unknown);
  let data: unknown = event.data;
  if (typeof data === "string") {
    try { data = JSONBig({ storeAsString: true }).parse(data) as unknown; }
    catch { /* Some event types carry plain text rather than JSON. */ }
  }
  const orderId = data && typeof data === "object" && !Array.isArray(data) && "order_id" in data
    ? numericId.safeParse(data.order_id).data ?? null : null;
  return { appId: event.app_id, appShopId: event.app_shop_id, type: event.type,
    occurredAt: new Date(event.timestamp * 1000), orderId,
    payload: event as Record<string, unknown> };
}

export function id99FoodDelivery(body: Uint8Array): string {
  return createHash("sha256").update(body).digest("hex");
}
