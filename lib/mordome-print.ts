import { z } from "zod";
import { kitchenEscpos } from "./kitchen-print.ts";

export const queueName = z.string().trim().min(1).max(256).refine(name => [...name].every(char => char.charCodeAt(0) >= 32));
export const printConfig = z.object({
  primary: queueName,
  orders: z.boolean(),
  receipts: z.boolean(),
  conferences: z.boolean(),
  routes: z.record(z.string().regex(/^(counter|floor|delivery|receipt|conference|station:[a-zA-Z0-9_-]+)$/), queueName),
});
export type PrintConfig = z.infer<typeof printConfig>;
export function parseConfig(value: unknown) {
  return printConfig.safeParse(value).data;
}
export function routeReceipt(config: PrintConfig, conference: boolean) {
  return config.routes[conference ? "conference" : "receipt"] ?? config.primary;
}
export function groupTickets(config: PrintConfig, channel: "counter" | "floor" | "delivery",
  ticket: Omit<Parameters<typeof kitchenEscpos>[0], "items"> & { items: Array<{ name: string; quantity: number; station?: string }> }) {
  const groups = new Map<string, typeof ticket.items>();
  for (const item of ticket.items) {
    const printer = (item.station && config.routes["station:" + item.station]) || config.routes[channel] || config.primary;
    const group = groups.get(printer) ?? [];
    group.push(item);
    groups.set(printer, group);
  }
  return Array.from(groups, ([printer, items]) => ({ printer, payload: kitchenEscpos({ ...ticket, items }) }));
}
export const printPart = z.object({ printer: queueName, payload: z.string().min(1) });
export function destinations(config: PrintConfig, job: { parts: unknown; purpose: string | null; saleId: string | null; conferenceTabId: string | null; conferenceDeliveryOrderId: string | null; payload: string }) {
  if (job.parts != null) return z.array(printPart).min(1).parse(job.parts);
  const conference = !!(job.conferenceDeliveryOrderId || job.conferenceTabId);
  const printer = conference || job.saleId ? routeReceipt(config, conference) : config.primary;
  return [{ printer, payload: job.payload }];
}
