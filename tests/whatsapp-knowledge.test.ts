import test from "node:test";
import assert from "node:assert/strict";
import { knowledgeScore, matchApprovedAnswer } from "../lib/whatsapp-knowledge-match.ts";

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
