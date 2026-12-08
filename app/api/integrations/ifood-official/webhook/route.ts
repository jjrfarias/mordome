import { db } from "@/lib/db";
import { ifoodOfficialEventSchema, verifyIfoodWebhookSignature } from "@/lib/ifood-official-api";
import { Prisma } from "@/generated/prisma/client";
import { after } from "next/server";
import { processIfoodOfficialEvent } from "@/lib/ifood-official-processing";
import { acknowledgeIfoodOfficialEvents } from "@/lib/ifood-official-acknowledgment";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const secret = process.env.IFOOD_CLIENT_SECRET;
  if (!secret) return Response.json({ error: "Integração indisponível." }, { status: 503 });
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > 64_000) return Response.json({ error: "Evento excede o limite." }, { status: 413 });
  if (!verifyIfoodWebhookSignature(bytes, request.headers.get("x-ifood-signature"), secret)) {
    return Response.json({ error: "Assinatura inválida." }, { status: 401 });
  }
  let value: unknown;
  try { value = JSON.parse(new TextDecoder().decode(bytes)); }
  catch { return Response.json({ error: "Evento inválido." }, { status: 400 }); }
  const event = ifoodOfficialEventSchema.safeParse(value);
  // The same webhook also carries presence events, which have no orderId.
  if (!event.success) {
    const presence = value && typeof value === "object" && !Array.isArray(value) && !("orderId" in value);
    return presence ? new Response(null, { status: 202 }) : Response.json({ error: "Evento inválido." }, { status: 400 });
  }
  try {
    await db.ifoodOfficialEvent.create({ data: {
      id: event.data.id,
      merchantId: event.data.merchantId,
      orderId: event.data.orderId,
      code: event.data.code,
      fullCode: event.data.fullCode ?? null,
      category: event.data.category ?? null,
      occurredAt: new Date(event.data.createdAt),
      payload: event.data as Prisma.InputJsonValue,
    } });
    after(async () => {
      try { await acknowledgeIfoodOfficialEvents(db, [event.data.id]); }
      catch { console.error({ event: "ifood_official_acknowledgment_failed", eventId: event.data.id }); }
      if (["PLC", "PLACED", "CFM", "CONFIRMED", "CAN", "CANCELLED", "SPS", "SEPARATION_STARTED", "SPE", "SEPARATION_ENDED", "RTP", "READY_TO_PICKUP", "DSP", "DISPATCHED", "CON", "CONCLUDED"].includes(event.data.fullCode ?? event.data.code)) {
        try { await processIfoodOfficialEvent(db, event.data.id); }
        catch { console.error({ event: "ifood_official_processing_failed", eventId: event.data.id }); }
      }
    });
    return new Response(null, { status: 202 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      after(async () => {
        try { await acknowledgeIfoodOfficialEvents(db, [event.data.id]); }
        catch { console.error({ event: "ifood_official_acknowledgment_failed", eventId: event.data.id }); }
      });
      return new Response(null, { status: 202 });
    }
    console.error({ event: "ifood_official_event_store_failed" });
    return Response.json({ error: "Falha ao registrar evento." }, { status: 503 });
  }
}
