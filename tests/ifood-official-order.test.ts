import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeIfoodOfficialOrder } from "../lib/ifood-official-order.ts";

const sample = {
  id: "00000000-0000-4000-8000-000000000014",
  displayId: "1234", category: "FOOD", orderType: "DELIVERY", orderTiming: "IMMEDIATE", isTest: true,
  merchant: { id: "00000000-0000-4000-8000-000000000096", name: "Restaurante Teste" },
  customer: { name: "Cliente Teste", phone: { number: "0800 700 3050" } },
  items: [{ name: "X-Burger", quantity: 2, price: 40, totalPrice: 45, observations: "Sem cebola", options: [{ name: "Queijo", quantity: 2, customization: [{ name: "Cheddar" }] }] }],
  total: { subTotal: 45, deliveryFee: 8, additionalFees: 2, benefits: 5, orderAmount: 50 },
  payments: { prepaid: 50, pending: 0, methods: [{ method: "CREDIT", type: "ONLINE", card: { brand: "VISA" } }] },
  delivery: { deliveredBy: "IFOOD", pickupCode: "9034", deliveryAddress: { formattedAddress: "Rua Teste, 999", neighborhood: "Centro", city: "Rio", state: "RJ" } },
};

test("normalizes a discounted iFood order without losing options or payment totals", () => {
  const order = normalizeIfoodOfficialOrder(sample);
  assert.equal(order.items[0].lineTotalCents, 4500);
  assert.equal(order.items[0].details, "2× Queijo, Cheddar");
  assert.equal(order.items[0].observations, "Sem cebola");
  assert.equal(order.subTotalCents, 4500);
  assert.equal(order.benefitsCents, 500);
  assert.equal(order.orderAmountCents, 5000);
  assert.equal(order.paymentMethods[0].cardBrand, "VISA");
  assert.match(order.address, /Rua Teste, 999/);
});

test("rejects a total mismatch before any kitchen import", () => {
  assert.throws(() => normalizeIfoodOfficialOrder({ ...sample, total: { ...sample.total, orderAmount: 49 } }), /Total do iFood não confere/);
  assert.throws(() => normalizeIfoodOfficialOrder({ ...sample, items: [{ ...sample.items[0], totalPrice: 44 }] }), /Itens e subtotal do iFood divergem/);
});
