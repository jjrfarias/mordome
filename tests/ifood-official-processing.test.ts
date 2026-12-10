import assert from "node:assert/strict";
import { after, test } from "node:test";
import { processIfoodOfficialEvent } from "../lib/ifood-official-processing.ts";

const merchantId = "00000000-0000-4000-8000-000000000096";
const orderId = "00000000-0000-4000-8000-000000000014";
const order = {
  id: orderId, displayId: "1234", category: "FOOD", orderType: "TAKEOUT", orderTiming: "IMMEDIATE", isTest: true,
  merchant: { id: merchantId, name: "Loja teste" }, customer: { name: "Cliente teste" },
  items: [{ name: "Pastel", quantity: 1, totalPrice: 20 }],
  total: { subTotal: 20, deliveryFee: 0, benefits: 0, additionalFees: 0, orderAmount: 20 },
  payments: { prepaid: 20, pending: 0 },
};

const previousId = process.env.IFOOD_CLIENT_ID;
const previousSecret = process.env.IFOOD_CLIENT_SECRET;
after(() => {
  if (previousId === undefined) delete process.env.IFOOD_CLIENT_ID; else process.env.IFOOD_CLIENT_ID = previousId;
  if (previousSecret === undefined) delete process.env.IFOOD_CLIENT_SECRET; else process.env.IFOOD_CLIENT_SECRET = previousSecret;
});

test("automatic iFood order is confirmed but waits for provider CFM before kitchen import", async t => {
  process.env.IFOOD_CLIENT_ID = "test-id";
  process.env.IFOOD_CLIENT_SECRET = "test-secret";
  const paths: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    paths.push(url);
    if (url.endsWith("/oauth/token")) return Response.json({ accessToken: "test-token", expiresIn: 3600 });
    if (url.endsWith(`/orders/${orderId}`)) return Response.json(order);
    if (url.endsWith(`/orders/${orderId}/confirm`)) return new Response(null, { status: 202 });
    throw new Error("unexpected request");
  });
  let updated = false;
  const db = {
    ifoodOfficialEvent: {
      findUnique: async () => ({ id: "event-1", merchantId, orderId, code: "PLC", fullCode: "PLACED", occurredAt: new Date(), processedAt: null }),
      update: async () => { updated = true; },
    },
    ifoodMerchantLink: { findUnique: async () => ({ merchantId, establishmentId: "store-1", operatorId: "operator-1", active: true, confirmationMode: "AUTOMATIC" }) },
  };
  const result = await processIfoodOfficialEvent(db as never, "event-1");
  assert.deepEqual(result, { processed: true, confirmed: true });
  assert.equal(updated, true);
  assert.equal(paths.filter(path => path.endsWith("/confirm")).length, 1);
});

test("manual iFood order is not confirmed by the webhook worker", async () => {
  const db = {
    ifoodOfficialEvent: { findUnique: async () => ({ id: "event-2", merchantId, orderId, code: "PLC", fullCode: "PLACED", occurredAt: new Date(), processedAt: null }) },
    ifoodMerchantLink: { findUnique: async () => ({ merchantId, active: true, confirmationMode: "MANUAL" }) },
  };
  assert.deepEqual(await processIfoodOfficialEvent(db as never, "event-2"), { processed: false });
});

test("provider cancellation closes the matching imported order once", async () => {
  const changes: string[] = [];
  const db = {
    ifoodOfficialEvent: { findUnique: async () => ({ id: "cancel-1", merchantId, orderId, code: "CAN", fullCode: "CANCELLED", processedAt: null }) },
    ifoodMerchantLink: { findUnique: async () => ({ merchantId, establishmentId: "store-1", operatorId: "operator-1", active: true }) },
    $transaction: async (work: (tx: unknown) => Promise<unknown>) => work({
      deliveryOrder: {
        findUnique: async () => ({ id: "local-1", origin: "IFOOD", status: "PREPARING", kitchenOrderId: null }),
        update: async () => { changes.push("cancelled-local"); },
      },
      establishment: { findUnique: async () => ({ organizationId: "org-1" }) },
      auditEvent: { create: async () => { changes.push("audited"); } },
      ifoodOfficialEvent: { update: async () => { changes.push("processed-event"); } },
    }),
  };
  assert.deepEqual(await processIfoodOfficialEvent(db as never, "cancel-1"), { processed: true, cancelled: true });
  assert.deepEqual(changes, ["cancelled-local", "audited", "processed-event"]);
});

test("late confirmation never imports an order with a recorded cancellation", async () => {
  let processed = false;
  const db = {
    ifoodOfficialEvent: {
      findUnique: async () => ({ id: "confirm-1", merchantId, orderId, code: "CFM", fullCode: "CONFIRMED", processedAt: null }),
      findFirst: async () => ({ id: "cancel-1" }),
      update: async () => { processed = true; },
    },
    ifoodMerchantLink: { findUnique: async () => ({ merchantId, establishmentId: "store-1", operatorId: "operator-1", active: true }) },
  };
  assert.deepEqual(await processIfoodOfficialEvent(db as never, "confirm-1"), { processed: true, skippedCancelled: true });
  assert.equal(processed, true);
});

test("provider dispatch advances only its linked iFood order", async () => {
  const changes: string[] = [];
  const db = {
    ifoodOfficialEvent: { findUnique: async () => ({ id: "dispatch-1", merchantId, orderId, code: "DSP", fullCode: "DISPATCHED", processedAt: null }) },
    ifoodMerchantLink: { findUnique: async () => ({ merchantId, establishmentId: "store-1", operatorId: "operator-1", active: true }) },
    $transaction: async (work: (tx: unknown) => Promise<unknown>) => work({
      deliveryOrder: {
        findUnique: async ({ where }: { where: { establishmentId_clientRequestId: { clientRequestId: string } } }) => {
          assert.equal(where.establishmentId_clientRequestId.clientRequestId, `ifood:${orderId}`);
          return { id: "local-1", origin: "IFOOD", status: "PREPARING", kitchenOrderId: null };
        },
        update: async () => { changes.push("out-for-delivery"); },
      },
      establishment: { findUnique: async () => ({ organizationId: "org-1" }) },
      auditEvent: { create: async () => { changes.push("audited"); } },
      ifoodOfficialEvent: { update: async () => { changes.push("processed-event"); } },
    }),
  };
  assert.deepEqual(await processIfoodOfficialEvent(db as never, "dispatch-1"), { processed: true, synchronized: true });
  assert.deepEqual(changes, ["out-for-delivery", "audited", "processed-event"]);
});

test("provider conclusion marks the linked delivery completed", async () => {
  const changes: string[] = [];
  const db = {
    ifoodOfficialEvent: { findUnique: async () => ({ id: "concluded-1", merchantId, orderId, code: "CON", fullCode: "CONCLUDED", processedAt: null }) },
    ifoodMerchantLink: { findUnique: async () => ({ merchantId, establishmentId: "store-1", operatorId: "operator-1", active: true }) },
    $transaction: async (work: (tx: unknown) => Promise<unknown>) => work({
      deliveryOrder: {
        findUnique: async () => ({ id: "local-1", origin: "IFOOD", status: "OUT_FOR_DELIVERY", kitchenOrderId: null }),
        update: async ({ data }: { data: { status: string } }) => { assert.equal(data.status, "DELIVERED"); changes.push("delivered"); },
      },
      establishment: { findUnique: async () => ({ organizationId: "org-1" }) },
      auditEvent: { create: async () => { changes.push("audited"); } },
      ifoodOfficialEvent: { update: async () => { changes.push("processed-event"); } },
    }),
  };
  assert.deepEqual(await processIfoodOfficialEvent(db as never, "concluded-1"), { processed: true, synchronized: true });
  assert.deepEqual(changes, ["delivered", "audited", "processed-event"]);
});
