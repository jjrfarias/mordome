import assert from "node:assert/strict";
import test from "node:test";
import { tableOrderStatus } from "../lib/table-order-status.ts";

test("mesa mostra pedido entregue somente após todas as rodadas, sem itens por enviar", () => {
  const tab = { items: [{ quantity: 1, sentQuantity: 1 }], orders: [{ status: "DELIVERED" }] };
  assert.equal(tableOrderStatus([tab]), "Pedido entregue");
  assert.equal(tableOrderStatus([{ ...tab, orders: [...tab.orders, { status: "PREPARING" }] }]), null);
  assert.equal(tableOrderStatus([{ ...tab, items: [{ quantity: 2, sentQuantity: 1 }] }]), null);
  assert.equal(tableOrderStatus([{ ...tab, orders: [] }]), null);
  assert.equal(tableOrderStatus([tab, { ...tab, orders: [{ status: "READY" }] }]), null);
});
