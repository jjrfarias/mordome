import assert from "node:assert/strict";
import test from "node:test";
import { normalize99FoodOrder } from "../lib/99food-official-order.ts";

const sample = () => ({ data: { order_id: "5764705444488613079", order_info: {
  order_id: "5764705444488613079", order_index: 27, status: 200, delivery_type: 2,
  shop: { shop_name: "Loja de teste", app_shop_id: "9900002" },
  receive_address: { first_name: "Cliente", last_name: "Teste", poi_address: "Rua Exemplo, 10" },
  price: { order_price: 10100 }, remark: "Sem cebola",
  order_items: [
    { name: "Pastel", amount: 2, total_price: 8400, remark: "Bem passado", sub_item_list: [{ name: "Queijo", amount: 2 }] },
    { name: "Bebida", amount: 1, total_price: 1700, sub_item_list: [] },
  ],
} } });

test("99Food oficial preserva ID longo, adicionais e subtotal dos itens", () => {
  const order = normalize99FoodOrder(sample(), "9900002");
  assert.equal(order.externalId, "5764705444488613079");
  assert.equal(order.displayId, "27");
  assert.equal(order.subtotalCents, 10100);
  assert.equal(order.deliveryFeeCents, 0);
  assert.equal(order.payment, "UNKNOWN");
  assert.equal(order.items[0].lineTotalCents, 8400);
  assert.match(order.items[0].details, /2× Queijo/);
});

test("99Food oficial rejeita outra loja e divergência financeira", () => {
  assert.throws(() => normalize99FoodOrder(sample(), "outra-loja"), /divergentes/);
  const wrongTotal = sample();
  wrongTotal.data.order_info.price.order_price = 10000;
  assert.throws(() => normalize99FoodOrder(wrongTotal, "9900002"), /não conferem/);
});

test("99Food oficial não envia pedido novo sem aceite à cozinha", () => {
  const pending = sample();
  pending.data.order_info.status = 100;
  assert.throws(() => normalize99FoodOrder(pending, "9900002"), /somente pedidos aceitos/);
});
