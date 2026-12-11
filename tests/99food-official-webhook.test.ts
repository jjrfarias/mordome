import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { id99FoodDelivery, parse99FoodEvent, signed99FoodAppIds, verify99FoodSignature } from "../lib/99food-official-webhook.ts";

test("99Food signature verifies raw bytes and rejects altered payloads", () => {
  const secret = "test-secret";
  const body = Buffer.from('{ "app_id": 5764607785021474907 }');
  const signature = createHash("md5").update(body).update(secret).digest("hex");
  assert.equal(verify99FoodSignature(body, signature, secret), true);
  assert.equal(verify99FoodSignature(Buffer.from('{"app_id":5764607785021474907}'), signature, secret), false);
  assert.equal(verify99FoodSignature(body, "bad", secret), false);
});

test("99Food keeps test and production signatures separated by app", () => {
  const body = Buffer.from('{"app_id":5764607537482041392}');
  const signature = createHash("md5").update(body).update("production-secret").digest("hex");
  const apps = [
    { appId: "5764607785021474907", secret: "test-secret" },
    { appId: "5764607537482041392", secret: "production-secret" },
  ];
  assert.deepEqual(signed99FoodAppIds(body, signature, apps), ["5764607537482041392"]);
  assert.deepEqual(signed99FoodAppIds(body, signature, apps.slice(0, 1)), []);
  assert.notEqual(signed99FoodAppIds(body, signature, apps)[0], "5764607785021474907");
});

test("99Food event parser preserves 64-bit IDs exactly", () => {
  const body = Buffer.from('{"app_id":5764607785021474907,"app_shop_id":"mordome-sandbox-001","type":"orderNew","timestamp":1796330000,"data":{"order_id":5764607801871631353}}');
  const event = parse99FoodEvent(body);
  assert.equal(event.appId, "5764607785021474907");
  assert.equal(event.orderId, "5764607801871631353");
  assert.equal((event.payload.data as { order_id: string }).order_id, "5764607801871631353");
  assert.equal(event.occurredAt.toISOString(), new Date(1796330000 * 1000).toISOString());
  assert.equal(id99FoodDelivery(body), id99FoodDelivery(body));
  assert.notEqual(id99FoodDelivery(body), id99FoodDelivery(Buffer.from('{}')));
});

test("99Food parser rejects unsafe IDs and missing shop", () => {
  const base = { app_id: 123, app_shop_id: "test", type: "orderCancel", timestamp: 1796330000, data: { order_id: 123 } };
  assert.throws(() => parse99FoodEvent(Buffer.from(JSON.stringify({ ...base, app_shop_id: "" }))));
  assert.throws(() => parse99FoodEvent(Buffer.from(JSON.stringify({ ...base, app_id: 123.5 }))));
});
