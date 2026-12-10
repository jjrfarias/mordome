import test from "node:test";
import assert from "node:assert/strict";
import { isOrderIntent, knowledgeScore, matchApprovedAnswer } from "../lib/whatsapp-knowledge-match.ts";

const answers = [
  { question: "Vocês entregam no Centro?", answer: "Entregamos no Centro." },
  { question: "Qual é o horário de funcionamento?", answer: "Abrimos às 18h." },
];

test("recupera resposta aprovada para pergunta equivalente", () => {
  assert.equal(matchApprovedAnswer("Entregam no centro?", answers)?.answer, "Entregamos no Centro.");
});

test("não responde dúvida diferente por coincidência de uma palavra", () => {
  assert.equal(matchApprovedAnswer("Qual a taxa para entregar no Centro?", answers), null);
  assert.equal(matchApprovedAnswer("Vocês entregam no bairro Jardim?", answers), null);
  assert.equal(knowledgeScore("Qual o horário?", "Vocês entregam no Centro?"), 0);
});

test("ambiguidade entre respostas aprovadas exige revisão", () => {
  const ambiguous = [
    { question: "Entrega no Centro?", answer: "Sim." },
    { question: "Entrega no Centro?", answer: "Não." },
  ];
  assert.equal(matchApprovedAnswer("Entrega no Centro?", ambiguous), null);
});

test("pedido escrito em linguagem natural vai ao link de montagem", () => {
  assert.equal(isOrderIntent("Quero 1 pastel de frango?"), true);
  assert.equal(isOrderIntent("Boa noite, vou querer dois pastéis"), true);
  assert.equal(isOrderIntent("Quero saber se vocês aceitam cartão"), false);
});
