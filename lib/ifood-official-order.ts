import { z } from "zod";

const money = z.number().finite().min(0).max(1_000_000);
const optionSchema = z.object({
  name: z.string().trim().min(1).max(300),
  quantity: z.number().finite().positive().optional(),
  groupName: z.string().max(300).optional(),
  customization: z.array(z.object({ name: z.string().trim().min(1).max(300), quantity: z.number().finite().positive().optional() })).optional(),
});

export const ifoodOfficialOrderSchema = z.object({
  id: z.uuid(),
  displayId: z.string().min(1).max(40),
  category: z.literal("FOOD"),
  orderType: z.enum(["DELIVERY", "TAKEOUT", "DINE_IN"]),
  orderTiming: z.enum(["IMMEDIATE", "SCHEDULED"]),
  isTest: z.boolean().optional(),
  merchant: z.object({ id: z.uuid(), name: z.string().min(1) }),
  customer: z.object({ name: z.string().trim().min(1).max(150), phone: z.object({ number: z.string().max(50) }).optional() }),
  items: z.array(z.object({
    name: z.string().trim().min(1).max(300),
    quantity: z.number().int().min(1).max(99),
    price: money.optional(),
    totalPrice: money.optional(),
    observations: z.string().max(1024).optional(),
    options: z.array(optionSchema).optional(),
  })).min(1).max(100),
  total: z.object({ subTotal: money, deliveryFee: money, benefits: money, additionalFees: money, orderAmount: money }),
  payments: z.object({ prepaid: money, pending: money, methods: z.array(z.object({ method: z.string(), type: z.string(), card: z.object({ brand: z.string().optional() }).optional(), cash: z.object({ changeFor: money.optional() }).optional() })).optional() }),
  delivery: z.object({ deliveredBy: z.string().optional(), pickupCode: z.string().optional(), observations: z.string().optional(), deliveryAddress: z.object({
    formattedAddress: z.string().optional(), streetName: z.string().optional(), streetNumber: z.string().optional(), neighborhood: z.string().optional(), complement: z.string().optional(), reference: z.string().optional(), city: z.string().optional(), state: z.string().optional(),
  }).optional() }).optional(),
  takeout: z.object({ observations: z.string().optional() }).optional(),
  extraInfo: z.string().optional(),
});

export type IfoodOfficialOrder = z.infer<typeof ifoodOfficialOrderSchema>;

export const ifoodOfficialStoredSchema = z.object({
  version: z.literal(2), provider: z.literal("IFOOD"),
  externalId: z.string().min(1), displayId: z.string().min(1),
  deliveredBy: z.string().optional(),
  notes: z.string(),
  items: z.array(z.object({ name: z.string(), quantity: z.number().int().positive(), lineTotalCents: z.number().int().min(0), details: z.string(), observations: z.string() })).min(1),
  subTotalCents: z.number().int().min(0), deliveryFeeCents: z.number().int().min(0),
  benefitsCents: z.number().int().min(0), additionalFeesCents: z.number().int().min(0),
  orderAmountCents: z.number().int().min(0), prepaidCents: z.number().int().min(0), pendingCents: z.number().int().min(0),
});

const cents = (amount: number) => Math.round(amount * 100);

export function normalizeIfoodOfficialOrder(value: unknown) {
  const order = ifoodOfficialOrderSchema.parse(value);
  const items = order.items.map(item => {
    const price = item.totalPrice ?? item.price;
    if (price === undefined) throw new Error("Item do iFood sem preço total");
    const optionNames = item.options?.flatMap(option => [
      `${option.quantity && option.quantity !== 1 ? `${option.quantity}× ` : ""}${option.name}`,
      ...(option.customization ?? []).map(part => `${part.quantity && part.quantity !== 1 ? `${part.quantity}× ` : ""}${part.name}`),
    ]) ?? [];
    return { name: item.name, quantity: item.quantity, lineTotalCents: cents(price), details: optionNames.join(", "), observations: item.observations ?? "" };
  });
  const subTotalCents = cents(order.total.subTotal);
  const itemsCents = items.reduce((sum, item) => sum + item.lineTotalCents, 0);
  if (Math.abs(itemsCents - subTotalCents) > 1) throw new Error("Itens e subtotal do iFood divergem");
  const deliveryFeeCents = cents(order.total.deliveryFee);
  const benefitsCents = cents(order.total.benefits);
  const additionalFeesCents = cents(order.total.additionalFees);
  const orderAmountCents = cents(order.total.orderAmount);
  if (Math.abs(Math.max(0, subTotalCents + deliveryFeeCents + additionalFeesCents - benefitsCents) - orderAmountCents) > 1) throw new Error("Total do iFood não confere");
  const addressParts = order.delivery?.deliveryAddress;
  const address = order.orderType === "DELIVERY" ? [
    addressParts?.formattedAddress ?? [addressParts?.streetName, addressParts?.streetNumber].filter(Boolean).join(", "),
    addressParts?.complement, addressParts?.neighborhood, addressParts?.city, addressParts?.state,
  ].filter(Boolean).join(" · ") : "Retirada no estabelecimento";
  if (order.orderType === "DELIVERY" && !address) throw new Error("Pedido do iFood sem endereço de entrega");
  return {
    externalId: order.id,
    displayId: order.displayId,
    merchantId: order.merchant.id,
    customerName: order.customer.name,
    customerPhone: order.customer.phone?.number ?? "",
    fulfillment: order.orderType === "DELIVERY" ? "DELIVERY" as const : "PICKUP" as const,
    orderType: order.orderType,
    orderTiming: order.orderTiming,
    isTest: order.isTest ?? false,
    address,
    pickupCode: order.delivery?.pickupCode ?? "",
    deliveredBy: order.delivery?.deliveredBy ?? "",
    notes: [order.extraInfo, order.delivery?.observations, order.takeout?.observations].filter(Boolean).join(" · "),
    items,
    subTotalCents,
    deliveryFeeCents,
    benefitsCents,
    additionalFeesCents,
    orderAmountCents,
    prepaidCents: cents(order.payments.prepaid),
    pendingCents: cents(order.payments.pending),
    paymentMethods: order.payments.methods?.map(method => ({ method: method.method, type: method.type, cardBrand: method.card?.brand ?? null, changeForCents: method.cash?.changeFor === undefined ? null : cents(method.cash.changeFor) })) ?? [],
  };
}
