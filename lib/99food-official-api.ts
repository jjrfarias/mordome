import JSONBig from "json-bigint";
import { z } from "zod";

const orderIdSchema = z.string().regex(/^\d{10,24}$/);
const tokenResponse = z.object({
  errno: z.number().int(),
  data: z.object({ auth_token: z.string().min(1), app_shop_id: z.string().min(1), token_expiration_time: z.number().int().positive() }).optional(),
});
const confirmationResponse = z.object({ errno: z.number().int(), data: z.boolean().optional() });

async function providerJson(response: Response): Promise<unknown> {
  if (!response.ok) throw new Error(`99Food HTTP ${response.status}`);
  const body = await response.text();
  if (body.length > 1_000_000) throw new Error("Resposta da 99Food excede o limite.");
  return JSONBig({ storeAsString: true }).parse(body) as unknown;
}

export async function get99FoodAuthToken(
  app: { appId: string; secret: string; appShopId: string },
  fetcher: typeof fetch = fetch,
) {
  const url = new URL("https://openapi.99food.com/v1/auth/authtoken/get");
  url.searchParams.set("app_id", app.appId);
  url.searchParams.set("app_secret", app.secret);
  url.searchParams.set("app_shop_id", app.appShopId);
  // The official API requires the secret in the query string. Never log the URL.
  const response = await fetcher(url, { method: "GET", cache: "no-store", signal: AbortSignal.timeout(5_000) });
  const parsed = tokenResponse.parse(await providerJson(response));
  if (parsed.errno !== 0 || !parsed.data || parsed.data.app_shop_id !== app.appShopId) throw new Error("99Food não liberou token para esta loja.");
  return { token: parsed.data.auth_token, expiresAt: new Date(parsed.data.token_expiration_time * 1000) };
}

export async function confirm99FoodOrder(authToken: string, orderId: string, fetcher: typeof fetch = fetch) {
  orderIdSchema.parse(orderId);
  // JSON.stringify(Number(orderId)) would round 64-bit IDs; BigInt keeps the exact decimal digits.
  const body = `{"auth_token":${JSON.stringify(authToken)},"order_id":${orderId}}`;
  const response = await fetcher("https://openapi.99food.com/v1/order/order/confirm", {
    method: "POST", headers: { "Content-Type": "application/json" }, body,
    cache: "no-store", signal: AbortSignal.timeout(5_000),
  });
  const parsed = confirmationResponse.parse(await providerJson(response));
  if (parsed.errno !== 0 || parsed.data !== true) throw new Error(`99Food não confirmou o pedido (código ${parsed.errno}).`);
}
