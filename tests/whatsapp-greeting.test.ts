import test from "node:test";
import assert from "node:assert/strict";
import { isWhatsAppGreeting, whatsappGreeting } from "../lib/whatsapp-greeting.ts";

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
