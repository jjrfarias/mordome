import assert from "node:assert/strict";
import { after, test } from "node:test";
import { acknowledgeIfoodOfficialEvents } from "../lib/ifood-official-acknowledgment.ts";

const previousId = process.env.IFOOD_CLIENT_ID;
const previousSecret = process.env.IFOOD_CLIENT_SECRET;
after(() => {
  if (previousId === undefined) delete process.env.IFOOD_CLIENT_ID; else process.env.IFOOD_CLIENT_ID = previousId;
  if (previousSecret === undefined) delete process.env.IFOOD_CLIENT_SECRET; else process.env.IFOOD_CLIENT_SECRET = previousSecret;
});

test("durably received events are acknowledged once, including events for manual stores", async t => {
  process.env.IFOOD_CLIENT_ID = "test-id";
  process.env.IFOOD_CLIENT_SECRET = "test-secret";
  const pending = new Set(["event-1", "event-2"]);
  const sent: string[][] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    if (url.endsWith("/oauth/token")) return Response.json({ accessToken: "token", expiresIn: 3600 });
    if (url.endsWith("/orders:acknowledgment")) {
      sent.push(JSON.parse(String(init?.body)).acknowledgedEventIds);
      return new Response(null, { status: 202 });
    }
    throw new Error("unexpected request");
  });
  const db = {
    ifoodOfficialEvent: {
      findMany: async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.filter(id => pending.has(id)).map(id => ({ id })),
      updateMany: async ({ where }: { where: { id: { in: string[] } } }) => { for (const id of where.id.in) pending.delete(id); },
    },
  };
  assert.equal(await acknowledgeIfoodOfficialEvents(db as never, ["event-1", "event-2"]), 2);
  assert.equal(await acknowledgeIfoodOfficialEvents(db as never, ["event-1"]), 0);
  assert.deepEqual(sent, [["event-1", "event-2"]]);
});
