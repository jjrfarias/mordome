import test from "node:test";
import assert from "node:assert/strict";
import { printKitchenOrder, printReceipt } from "../lib/integrations/print-client.ts";

test("impressão direta preserva a fila de cada tela e não redireciona em caso de falha", async t => {
  const sent: { printer: string; html: string }[] = [];
  const notices: string[] = [];
  const network = String.raw`\\servidor\cozinha`;
  Object.defineProperty(globalThis, "window", { configurable: true, value: { alert: (s: string) => notices.push(s) } });
  t.after(() => { Reflect.deleteProperty(globalThis, "window"); });
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.equal(url, "http://127.0.0.1:19327/print");
    sent.push(JSON.parse(String(options.body)));
    return Response.json({}, { status: sent.length === 2 ? 409 : 200 });
  });
  printKitchenOrder({ establishmentName: "Loja", stationName: "Cozinha", orderId: "1", sentAt: new Date().toISOString(), label: "Mesa 1", items: [{name: "Pastel", quantity: 1}] }, "queue:" + network);
  printReceipt({ establishmentName: "Loja", items: [], payment: "Pix", channel: "POS", total: 10 }, undefined, "queue:Caixa");
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(sent.map(item => item.printer), [network, "Caixa"]);
  assert.match(sent[0].html, /Pastel/);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /Caixa/);
});
