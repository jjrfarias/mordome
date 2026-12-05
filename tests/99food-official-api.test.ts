import assert from "node:assert/strict";
import test from "node:test";
import { confirm99FoodOrder, get99FoodAuthToken } from "../lib/99food-official-api.ts";

test("99Food envia ID longo exato ao confirmar pedido", async () => {
  let sent = "";
  const fetcher = (async (_url: string | URL | Request, init?: RequestInit) => {
    sent = String(init?.body);
    return Response.json({ errno: 0, data: true });
  }) as typeof fetch;
  await confirm99FoodOrder("test-token", "5764705444488613079", fetcher);
  assert.match(sent, /"order_id":5764705444488613079/);
  assert.doesNotMatch(sent, /5764705444488613000/);
});

test("99Food não trata erro da plataforma como aceite", async () => {
  const fetcher = (async () => Response.json({ errno: 10102, data: false })) as typeof fetch;
  await assert.rejects(confirm99FoodOrder("test-token", "5764705444488613079", fetcher), /não confirmou/);
});

test("99Food valida a loja antes de usar token", async () => {
  const fetcher = (async (url: string | URL | Request) => {
    assert.match(String(url), /app_shop_id=9900002/);
    return Response.json({ errno: 0, data: { auth_token: "test-token", app_shop_id: "outra-loja", token_expiration_time: 1796460000 } });
  }) as typeof fetch;
  await assert.rejects(get99FoodAuthToken({ appId: "123", secret: "test-secret", appShopId: "9900002" }, fetcher), /não liberou token/);
});
