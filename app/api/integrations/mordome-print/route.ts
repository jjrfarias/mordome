import { z } from "zod";
import { db } from "@/lib/db";
import { rateLimit } from "@/lib/rate-limit";
import { printTokenHash } from "@/lib/kitchen-print";
import { queueName } from "@/lib/mordome-print";

const registration = z.object({
  code: z.string().regex(/^\d{6}$/),
  computer: queueName,
  printers: z.array(queueName).min(1).max(200),
});
export async function POST(request: Request) {
  const ip = request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "unknown";
  if (!rateLimit("print-pair:" + ip, 8, 600000).allowed || !rateLimit("print-pair:global", 120, 60000).allowed) return new Response(null, { status: 429 });
  const secret = request.headers.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  const input = registration.safeParse(await request.json().catch(() => null));
  if (!secret || !input.success) return new Response(null, { status: 400 });
  const { code, computer, printers } = input.data;
  // The short code only proposes a PC. No jobs or unit data until admin approval.
  const result = await db.printPairing.updateMany({
    where: { codeHash: printTokenHash(code), expiresAt: { gt: new Date() }, tokenHash: null },
    data: { codeHash: null, tokenHash: printTokenHash(secret), computer, printers },
  });
  return new Response(null, { status: result.count ? 204 : 409 });
}
