import test from "node:test";
import assert from "node:assert/strict";
import { interactiveChoiceText, normalizeWhatsAppText, parseNumberChoice, publicOrderUrl, splitWhatsAppList } from "../lib/whatsapp-ordering-helpers.ts";

test("atendimento WhatsApp normaliza comando e escolhas numeradas", () => {
  assert.equal(normalizeWhatsAppText("  CARDÁPIO  "), "cardapio");
  assert.deepEqual(parseNumberChoice("2x 4"), { quantity: 2, index: 4 });
  assert.deepEqual(parseNumberChoice(" 3 "), { quantity: 1, index: 3 });
  assert.equal(parseNumberChoice("quero pastel"), null);
});

test("link de pedido usa a vitrine pública da unidade", () => {
  assert.match(publicOrderUrl("unidade-teste"), /\/pedido-online\/unidade-teste$/);
});

test("lista longa de produtos cabe no limite do envio e mantém a numeração", () => {
  const entries = Array.from({ length: 20 }, (_, index) => `${index + 1}. *Pastel especial ${index + 1}* — R$ 35,00\n   Ingredientes e opções disponíveis`);
  const messages = splitWhatsAppList("*Pastéis Especiais*", entries, "Envie o número do produto. Para voltar, envie *C*.");
  assert.ok(messages.length > 1);
  assert.ok(messages.every(message => message.length <= 600));
  entries.forEach(entry => assert.equal(messages.filter(message => message.includes(entry)).length, 1));
  assert.match(messages.at(-1) ?? "", /Para voltar/);
});

test("descrição longa de um único produto também cabe no limite", () => {
  const messages = splitWhatsAppList("*Pastéis Especiais*", [`1. *Pastel* — R$ 35,00\n${"recheio ".repeat(100)}`], "Para voltar, envie *C*.");
  assert.ok(messages.length > 1);
  assert.ok(messages.every(message => message.length <= 600));
  assert.match(messages.at(-1) ?? "", /Para voltar/);
});

test("botões e linhas interativas preservam a escolha numérica", () => {
  assert.equal(interactiveChoiceText("menu:1"), "menu");
  assert.equal(interactiveChoiceText("menu:2"), "link");
  assert.equal(interactiveChoiceText("category:4"), "categoria:4");
  assert.equal(interactiveChoiceText("category:0;DROP"), null);
});
