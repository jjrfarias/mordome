import assert from "node:assert/strict";
import test from "node:test";
import { confirm99FoodOrder, get99FoodAuthToken, get99FoodOrderDetail } from "../lib/99food-official-api.ts";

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

test("99Food renova token expirado e busca o novo token", async () => {
  let gets = 0, refreshes = 0;
  const fetcher = (async (url: string | URL | Request) => {
    if (String(url).includes("/refresh")) { refreshes++; return Response.json({ errno: 0, data: true }); }
    gets++;
    return gets === 1 ? Response.json({ errno: 10102 }) : Response.json({ errno: 0, data: { auth_token: "new-test-token", app_shop_id: "9900002", token_expiration_time: 1796460000 } });
  }) as typeof fetch;
  const result = await get99FoodAuthToken({ appId: "123", secret: "test-secret", appShopId: "9900002" }, fetcher);
  assert.equal(result.token, "new-test-token");
  assert.equal(gets, 2);
  assert.equal(refreshes, 1);
});

test("99Food preserva o ID longo nos detalhes do pedido", async () => {
  const fetcher = (async (url: string | URL | Request) => {
    assert.match(String(url), /order_id=5764705444488613079/);
    return new Response('{"errno":0,"data":{"order_id":5764705444488613079,"order_info":{"order_id":5764705444488613079,"status":200}}}');
  }) as typeof fetch;
  const detail = await get99FoodOrderDetail("test-token", "5764705444488613079", fetcher);
  assert.equal(detail.order_info.order_id, "5764705444488613079");
});

test("99Food aceita o formato de detalhe retornado pela API sandbox", async () => {
  const fetcher = (async () => new Response('{"errno":0,"data":{"order_id":5764705444488613079,"status":200,"shop":{"app_shop_id":"9900002"}}}')) as typeof fetch;
  const detail = await get99FoodOrderDetail("test-token", "5764705444488613079", fetcher);
  assert.equal(detail.order_info.order_id, "5764705444488613079");
  assert.equal(detail.order_info.status, 200);
});
