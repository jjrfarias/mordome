import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { id99FoodDelivery, parse99FoodEvent, verify99FoodSignature } from "@/lib/99food-official-webhook";

export const runtime = "nodejs";

const ack = () => Response.json({ errno: 0, errmsg: "ok" });
const errorResponse = (message: string, status: number) => Response.json({ errno: 1, errmsg: message }, { status });

export async function POST(request: Request) {
  const secret = process.env.FOOD99_APP_SECRET;
  const appId = process.env.FOOD99_APP_ID;
  if (!secret || !appId) return errorResponse("Integração indisponível.", 503);
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.length > 1_000_000) return errorResponse("Evento excede o limite.", 413);
  if (!verify99FoodSignature(body, request.headers.get("didi-header-sign"), secret)) return errorResponse("Assinatura inválida.", 401);
  let event: ReturnType<typeof parse99FoodEvent>;
  try { event = parse99FoodEvent(body); }
  catch { return errorResponse("Evento inválido.", 400); }
  if (event.appId !== appId) return errorResponse("Aplicativo inválido.", 403);
  try {
    await db.ninetyNineOfficialEvent.create({ data: {
      id: id99FoodDelivery(body), appId: event.appId, appShopId: event.appShopId,
      orderId: event.orderId, type: event.type, occurredAt: event.occurredAt,
      payload: event.payload as Prisma.InputJsonValue,
    } });
    return ack();
  } catch (cause) {
    if (cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === "P2002") return ack();
    console.error({ event: "99food_official_event_store_failed", type: event.type });
    return errorResponse("Falha ao registrar evento.", 503);
  }
}
