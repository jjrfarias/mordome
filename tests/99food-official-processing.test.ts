import assert from "node:assert/strict";
import { test } from "node:test";
import { process99FoodEvent } from "../lib/99food-official-processing.ts";

const event = { id: "event-1", appId: "app-1", appShopId: "shop-1", orderId: "5764706859969744048", type: "orderConfirm", occurredAt: new Date("2026-12-07T22:36:00Z"), processedAt: null };

function fakeDb(activatedAt: Date | null, confirmationMode = "MANUAL") {
  return {
    ninetyNineOfficialEvent: { findUnique: async () => event },
    ninetyNineOfficialStoreLink: { findUnique: async () => ({ appId: "app-1", appShopId: "shop-1", establishmentId: "store-1", operatorId: "operator-1", active: true, activatedAt, confirmationMode }) },
  };
}

test("99Food does not import an order received before production activation", async () => {
  const db = fakeDb(new Date("2026-12-07T22:37:00Z"));
  assert.deepEqual(await process99FoodEvent(db as never, event.id, true), { processed: false });
  assert.deepEqual(await process99FoodEvent(fakeDb(null) as never, event.id, true), { processed: false });
});

test("99Food accepted order waits for operator in manual mode", async () => {
  const db = fakeDb(new Date("2026-12-07T22:30:00Z"));
  assert.deepEqual(await process99FoodEvent(db as never, event.id), { processed: false });
});
