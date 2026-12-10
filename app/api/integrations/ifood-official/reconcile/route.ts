import { createHash, timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { processIfoodOfficialEvent } from "@/lib/ifood-official-processing";
import { acknowledgeIfoodOfficialEvents } from "@/lib/ifood-official-acknowledgment";

export const runtime = "nodejs";
export const maxDuration = 55;

function authorized(request: Request) {
  const secret = process.env.IFOOD_WORKER_SECRET;
  const received = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  if (!secret || !received) return false;
  return timingSafeEqual(createHash("sha256").update(secret).digest(), createHash("sha256").update(received).digest());
}

export async function POST(request: Request) {
  if (!authorized(request)) return Response.json({ error: "Acesso negado." }, { status: 401 });
  const unacknowledged = await db.ifoodOfficialEvent.findMany({
    where: { acknowledgedAt: null }, select: { id: true },
    orderBy: { receivedAt: "asc" }, take: 200,
  });
  let acknowledged = 0, acknowledgmentFailed = false;
  try { acknowledged = await acknowledgeIfoodOfficialEvents(db, unacknowledged.map(event => event.id)); }
  catch { acknowledgmentFailed = true; console.error({ event: "ifood_reconcile_acknowledgment_failed" }); }
  const events = await db.ifoodOfficialEvent.findMany({ where: {
    processedAt: null, OR: [
      { code: { in: ["PLC", "CFM", "CAN", "SPS", "SPE", "RTP", "DSP", "CON"] } },
      { fullCode: { in: ["PLACED", "CONFIRMED", "CANCELLED", "SEPARATION_STARTED", "SEPARATION_ENDED", "READY_TO_PICKUP", "DISPATCHED", "CONCLUDED"] } },
    ],
    occurredAt: { gt: new Date(Date.now() - 7 * 86_400_000) },
  }, select: { id: true, merchantId: true, code: true, fullCode: true }, orderBy: { receivedAt: "asc" }, take: 50 });
  const links = await db.ifoodMerchantLink.findMany({ where: { active: true }, select: { merchantId: true, confirmationMode: true } });
  const modes = new Map(links.map(link => [link.merchantId, link.confirmationMode]));
  let processed = 0, failed = 0;
  for (const event of events) {
    const mode = modes.get(event.merchantId);
    if (!mode || (["PLC", "PLACED"].includes(event.fullCode ?? event.code) && mode !== "AUTOMATIC")) continue;
    try { if ((await processIfoodOfficialEvent(db, event.id)).processed) processed++; }
    catch { failed++; console.error({ event: "ifood_reconcile_failed", eventId: event.id }); }
  }
  return Response.json({ acknowledged, acknowledgmentFailed, processed, failed });
}
