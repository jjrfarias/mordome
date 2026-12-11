import { z } from "zod";
import { ifoodCaptureSchema } from "./ifood-import.ts";

const cents = z.number().int().nonnegative().max(100_000_000);
const item = z.object({
  name: z.string().trim().min(1).max(300),
  amount: z.number().int().min(1).max(99),
  total_price: cents,
  remark: z.string().nullish(),
  sub_item_list: z.array(z.object({ name: z.string().trim().min(1), amount: z.number().int().min(1) })).nullish(),
});
const orderInfo = z.object({
  order_id: z.string().regex(/^\d{10,24}$/),
  order_index: z.number().int().nonnegative().optional(),
  status: z.number().int(),
  delivery_type: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  shop: z.object({ shop_name: z.string().trim().min(1).max(200), app_shop_id: z.string().min(1) }),
  receive_address: z.object({
    name: z.string().nullish(), first_name: z.string().nullish(), last_name: z.string().nullish(),
    poi_address: z.string().nullish(), street_name: z.string().nullish(), street_number: z.string().nullish(),
    house_number: z.string().nullish(), complement: z.string().nullish(), district: z.string().nullish(), city: z.string().nullish(),
  }).nullish(),
  price: z.object({ order_price: cents }),
  order_items: z.array(item).min(1).max(100),
  remark: z.string().nullish(),
});

export function normalize99FoodOrder(payload: unknown, appShopId: string) {
  const envelope = z.object({ data: z.object({ order_id: z.string().regex(/^\d{10,24}$/), order_info: orderInfo }) }).parse(payload);
  const order = envelope.data.order_info;
  if (order.status !== 200) throw new Error("Importe na cozinha somente pedidos aceitos pela 99Food.");
  if (order.order_id !== envelope.data.order_id || order.shop.app_shop_id !== appShopId) throw new Error("Pedido e loja divergentes no evento da 99Food.");
  const lineTotal = order.order_items.reduce((sum, entry) => sum + entry.total_price, 0);
  if (lineTotal !== order.price.order_price) throw new Error("Itens não conferem com o total da 99Food.");
  const recipient = order.receive_address;
  const customerName = [recipient?.first_name, recipient?.last_name].filter(Boolean).join(" ").trim() || recipient?.name?.trim() || "Cliente 99Food";
  const address = recipient?.poi_address?.trim() || [recipient?.street_name, recipient?.street_number || recipient?.house_number, recipient?.complement, recipient?.district, recipient?.city].filter(Boolean).join(", ");
  const fulfillment = order.delivery_type === 0 ? "PICKUP" : "DELIVERY";
  if (fulfillment === "DELIVERY" && !address) throw new Error("Endereço de entrega ausente no pedido da 99Food.");
  return ifoodCaptureSchema.parse({
    version: 1, provider: "FOOD99", externalId: order.order_id, displayId: String(order.order_index ?? order.order_id),
    customerName, storeName: order.shop.shop_name, sourceStatus: "Em preparo", address: address ?? "", fulfillment,
    payment: "UNKNOWN", deliveryFeeCents: 0, subtotalCents: order.price.order_price,
    orderNotes: order.remark?.trim() ?? "",
    items: order.order_items.map(entry => ({
      name: entry.name, quantity: entry.amount, lineTotalCents: entry.total_price,
      details: [entry.remark?.trim(), ...(entry.sub_item_list ?? []).map(sub => `${sub.amount}× ${sub.name}`)].filter(Boolean).join(" · ").slice(0, 4000),
    })),
    sourceText: "Pedido recebido pela API oficial da 99Food. Confirme cobrança e entrega na plataforma.",
  });
}
