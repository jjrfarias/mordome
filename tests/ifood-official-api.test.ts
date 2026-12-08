import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { IfoodOfficialApi, ifoodOfficialEventSchema, verifyIfoodWebhookSignature } from "../lib/ifood-official-api.ts";

test("iFood webhook signature uses the exact received bytes", () => {
  const secret = "test-secret";
  const body = Buffer.from('{ "id": "event-1" }');
  const signature = createHmac("sha256", secret).update(body).digest("hex");
  assert.equal(verifyIfoodWebhookSignature(body, signature, secret), true);
  assert.equal(verifyIfoodWebhookSignature(Buffer.from('{"id":"event-1"}'), signature, secret), false);
  assert.equal(verifyIfoodWebhookSignature(body, "bad", secret), false);
});

test("iFood event parsing rejects incomplete order events", () => {
  const event = { id: "event-1", code: "PLC", fullCode: "PLACED", merchantId: "merchant-1", orderId: "order-1", createdAt: "2026-12-03T12:00:00Z" };
  assert.equal(ifoodOfficialEventSchema.safeParse(event).success, true);
  assert.equal(ifoodOfficialEventSchema.safeParse({ ...event, merchantId: "" }).success, false);
  assert.equal(ifoodOfficialEventSchema.safeParse({ ...event, createdAt: "yesterday" }).success, false);
});

test("iFood client authenticates, reuses its token, and only acknowledges supplied events", async () => {
  const requests: { url: string; init?: RequestInit }[] = [];
  const fetcher = (async (url: string, init?: RequestInit) => {
    requests.push({ url, init });
    if (url.endsWith("/oauth/token")) return Response.json({ accessToken: "token", expiresIn: 3600 });
    if (url.includes("/events:polling")) return new Response(null, { status: 204 });
    if (url.endsWith("/events/acknowledgment")) return new Response(null, { status: 202 });
    throw new Error("unexpected request");
  }) as typeof fetch;
  const api = new IfoodOfficialApi({ clientId: "id", clientSecret: "secret" }, fetcher);
  assert.deepEqual(await api.pollOrders(), []);
  await api.pollOrders();
  await api.acknowledgeEvents([]);
  await api.acknowledgeEvents(["event-1"]);
  assert.equal(requests.filter(request => request.url.endsWith("/oauth/token")).length, 1);
  assert.equal(requests.length, 4);
  assert.equal(requests[3].init?.body, JSON.stringify([{ id: "event-1" }]));
  assert.equal(new Headers(requests[3].init?.headers).get("authorization"), "Bearer token");
});

test("merchant verification uses the official merchant endpoint", async () => {
  const paths: string[] = [];
  const fetcher = (async (url: string) => {
    paths.push(url);
    if (url.endsWith("/oauth/token")) return Response.json({ accessToken: "token", expiresIn: 3600 });
    if (url.endsWith("/merchant/v1.0/merchants/merchant-1")) return Response.json({ id: "merchant-1", name: "Loja teste" });
    throw new Error("unexpected request");
  }) as typeof fetch;
  const api = new IfoodOfficialApi({ clientId: "id", clientSecret: "secret" }, fetcher);
  assert.deepEqual(await api.getMerchant("merchant-1"), { id: "merchant-1", name: "Loja teste" });
  assert.equal(paths.length, 2);
});

test("delivery status uses the methods accepted by the iFood sandbox", async () => {
  const requests: { url: string; method?: string; body?: BodyInit | null }[] = [];
  const fetcher = (async (url: string, init?: RequestInit) => {
    if (url.endsWith("/oauth/token")) return Response.json({ accessToken: "token", expiresIn: 3600 });
    requests.push({ url, method: init?.method, body: init?.body });
    return new Response(null, { status: 202 });
  }) as typeof fetch;
  const api = new IfoodOfficialApi({ clientId: "id", clientSecret: "secret" }, fetcher);
  await api.readyToPickup("order-1");
  await api.dispatch("order-1");
  assert.deepEqual(requests.map(request => [request.url.split("/").at(-1), request.method]), [
    ["readyToPickup", "POST"], ["dispatch", "POST"],
  ]);
  assert.equal(requests[1].body, JSON.stringify({ deliveredBy: "MERCHANT" }));
});

test("cancellation uses provider reasons and only requests the selected code", async () => {
  const calls: { url: string; method?: string; body?: BodyInit | null }[] = [];
  const fetcher = (async (url: string, init?: RequestInit) => {
    if (url.endsWith("/oauth/token")) return Response.json({ accessToken: "token", expiresIn: 3600 });
    calls.push({ url, method: init?.method, body: init?.body });
    if (url.endsWith("/cancellationReasons")) return Response.json({ reasons: [{ code: "503", description: "ITEM INDISPONÍVEL" }] });
    return new Response(null, { status: 202 });
  }) as typeof fetch;
  const api = new IfoodOfficialApi({ clientId: "id", clientSecret: "secret" }, fetcher);
  assert.deepEqual(await api.getCancellationReasons("order-1"), { reasons: [{ code: "503", description: "ITEM INDISPONÍVEL" }] });
  await api.requestCancellation("order-1", "503", "ITEM INDISPONÍVEL");
  assert.equal(calls[0].url.endsWith("/orders/order-1/cancellationReasons"), true);
  assert.equal(calls[1].url.endsWith("/orders/order-1/requestCancellation"), true);
  assert.equal(calls[1].method, "POST");
  assert.equal(calls[1].body, JSON.stringify({ cancellationCode: "503", reason: "ITEM INDISPONÍVEL" }));
});

test("cancellation normalizes the reason list returned by the live sandbox", async () => {
  const fetcher = (async (url: string) => {
    if (url.endsWith("/oauth/token")) return Response.json({ accessToken: "token", expiresIn: 3600 });
    return Response.json([{ cancelCodeId: "501", description: "Problemas de sistema na loja" }]);
  }) as typeof fetch;
  const api = new IfoodOfficialApi({ clientId: "id", clientSecret: "secret" }, fetcher);
  assert.deepEqual(await api.getCancellationReasons("order-1"), { reasons: [{ code: "501", description: "Problemas de sistema na loja" }] });
});

test("merchant status reports provider availability for the linked store", async () => {
  const fetcher = (async (url: string) => {
    if (url.endsWith("/oauth/token")) return Response.json({ accessToken: "token", expiresIn: 3600 });
    if (url.endsWith("/merchants/store-1/status")) return Response.json([{ operation: "delivery", available: true, state: "OK", message: { title: "Loja aberta" } }]);
    throw new Error(`Unexpected request: ${url}`);
  }) as typeof fetch;
  const api = new IfoodOfficialApi({ clientId: "id", clientSecret: "secret" }, fetcher);
  assert.deepEqual(await api.getMerchantStatus("store-1"), [{ operation: "delivery", available: true, state: "OK", message: { title: "Loja aberta" } }]);
});
