import test from "node:test";
import assert from "node:assert/strict";
import { isWhatsAppGreeting, shouldSendWhatsAppClosedNotice, whatsappClosedMessage, whatsappGreeting } from "../lib/whatsapp-greeting.ts";

test("aviso de fechado tem identidade da unidade e não oferece pedido", () => {
  const message = whatsappClosedMessage("Ponto do Recheio", "Liberdade");
  assert.match(message, /Ponto do Recheio.*Liberdade/);
  assert.match(message, /Estamos fechados/);
  assert.doesNotMatch(message, /pedido-online|cardápio/);
  assert.ok(message.length <= 600);
});

test("aviso de fechado não repete na sessão, mas volta após reabrir e fechar", () => {
  const now = new Date("2026-12-15T12:00:00Z");
  const sessionExpiresAt = new Date("2026-12-15T12:20:00Z");
  const lastNoticeAt = "2026-12-15T11:55:00Z";
  assert.equal(shouldSendWhatsAppClosedNotice({ now, sessionExpiresAt, lastNoticeAt, closedAt: new Date("2026-12-15T11:50:00Z") }), false);
  assert.equal(shouldSendWhatsAppClosedNotice({ now, sessionExpiresAt, lastNoticeAt, closedAt: new Date("2026-12-15T11:58:00Z") }), true);
  assert.equal(shouldSendWhatsAppClosedNotice({ now, sessionExpiresAt: new Date("2026-12-15T11:59:00Z"), lastNoticeAt, closedAt: new Date("2026-12-15T11:50:00Z") }), true);
});

test("saudações comuns recebem a mensagem inicial; dúvidas não", () => {
  assert.equal(isWhatsAppGreeting("oi, boa noite!"), true);
  assert.equal(isWhatsAppGreeting("bom dia"), true);
  assert.equal(isWhatsAppGreeting("cardapio"), true);
  assert.equal(isWhatsAppGreeting("oi, vocês aceitam pix?"), false);
});

test("saudação usa marca, unidade, slogan e link sem menu numerado", () => {
  const text = whatsappGreeting({ brand: "Ponto do Recheio", unit: "Liberdade", slogan: "Bateu a Fome? Achou o Ponto!", orderUrl: "https://mordome.jordaoconsultoria.com/pedido-online/loja" });
  assert.match(text, /\*Ponto do Recheio\* \| Liberdade/);
  assert.match(text, /Bateu a Fome\? Achou o Ponto!/);
  assert.match(text, /https:\/\/mordome\.jordaoconsultoria\.com\/pedido-online\/loja/);
  assert.doesNotMatch(text, /Responda com|\*1\*/);
  assert.ok(text.length <= 600);
});

test("saudação cabe no limite de envio com identidade longa", () => {
  const text = whatsappGreeting({ brand: "M".repeat(250), unit: "U".repeat(200), slogan: "S".repeat(800), orderUrl: "https://example.com/pedido-online/loja" });
  assert.ok(text.length <= 600);
  assert.match(text, /https:\/\/example\.com\/pedido-online\/loja/);
});
