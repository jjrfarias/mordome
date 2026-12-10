import type { PrismaClient } from "@/generated/prisma/client";
import { IfoodOfficialApi } from "./ifood-official-api.ts";

export async function acknowledgeIfoodOfficialEvents(db: PrismaClient, ids: string[]) {
  if (!ids.length) return 0;
  const pending = await db.ifoodOfficialEvent.findMany({
    where: { id: { in: ids }, acknowledgedAt: null }, select: { id: true },
  });
  if (!pending.length) return 0;
  const clientId = process.env.IFOOD_CLIENT_ID;
  const clientSecret = process.env.IFOOD_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error("Credenciais do iFood ausentes.");
  const eventIds = pending.map(event => event.id);
  await new IfoodOfficialApi({ clientId, clientSecret }).acknowledgeEvents(eventIds);
  await db.ifoodOfficialEvent.updateMany({
    where: { id: { in: eventIds }, acknowledgedAt: null },
    data: { acknowledgedAt: new Date() },
  });
  return eventIds.length;
}
