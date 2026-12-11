import { Prisma } from "@/generated/prisma/client";
import { after } from "next/server";
import { db } from "@/lib/db";
import { id99FoodDelivery, parse99FoodEvent, signed99FoodAppIds } from "@/lib/99food-official-webhook";
import { process99FoodEvent } from "@/lib/99food-official-processing";

export const runtime = "nodejs";

const ack = () => Response.json({ errno: 0, errmsg: "ok" });
const errorResponse = (message: string, status: number) => Response.json({ errno: 1, errmsg: message }, { status });

export async function POST(request: Request) {
  const apps = [
    { appId: process.env.FOOD99_APP_ID, secret: process.env.FOOD99_APP_SECRET },
    { appId: process.env.FOOD99_PROD_APP_ID, secret: process.env.FOOD99_PROD_APP_SECRET },
  ].filter((app): app is { appId: string; secret: string } => Boolean(app.appId && app.secret));
  if (!apps.length) return errorResponse("Integração indisponível.", 503);
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.length > 1_000_000) return errorResponse("Evento excede o limite.", 413);
  const signature = request.headers.get("didi-header-sign");
  const signedAppIds = signed99FoodAppIds(body, signature, apps);
  if (!signedAppIds.length) return errorResponse("Assinatura inválida.", 401);
  let event: ReturnType<typeof parse99FoodEvent>;
  try { event = parse99FoodEvent(body); }
  catch { return errorResponse("Evento inválido.", 400); }
  if (!signedAppIds.includes(event.appId)) return errorResponse("Aplicativo inválido.", 403);
  try {
    const eventId = id99FoodDelivery(body);
    await db.ninetyNineOfficialEvent.create({ data: {
      id: eventId, appId: event.appId, appShopId: event.appShopId,
      orderId: event.orderId, type: event.type, occurredAt: event.occurredAt,
      payload: event.payload as Prisma.InputJsonValue,
    } });
    if (event.type === "orderNew" || event.type === "orderConfirm") after(async () => {
      try { await process99FoodEvent(db, eventId); }
      catch { console.error({ event: "99food_official_processing_failed", eventId }); }
    });
    return ack();
  } catch (cause) {
    if (cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === "P2002") return ack();
    console.error({ event: "99food_official_event_store_failed", type: event.type });
    return errorResponse("Falha ao registrar evento.", 503);
  }
}
