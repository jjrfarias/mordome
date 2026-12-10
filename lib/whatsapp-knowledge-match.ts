import { normalizeWhatsAppText } from "./whatsapp-ordering-helpers.ts";

const ignored = new Set(["a", "as", "o", "os", "de", "da", "das", "do", "dos", "e", "eu", "me", "um", "uma", "por", "favor", "que", "qual", "quais", "como", "voce", "voces", "tem", "ter", "pra", "para", "pode", "podem", "gostaria", "queria", "saber"]);

function tokens(value: string) {
  return [...new Set(normalizeWhatsAppText(value).replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(word => word.length > 1 && !ignored.has(word)).map(word => word.length > 4 && word.endsWith("s") ? word.slice(0, -1) : word))];
}

export function knowledgeScore(question: string, example: string) {
  const a = tokens(question);
  const b = tokens(example);
  if (!a.length || !b.length) return 0;
  const intersection = a.filter(word => b.includes(word)).length;
  if (!intersection) return 0;
  const precision = intersection / a.length;
  const recall = intersection / b.length;
  return 2 * precision * recall / (precision + recall);
}

export function isOrderIntent(value: string) {
  const text = normalizeWhatsAppText(value);
  return /\b(?:quero|vou querer|me ve|manda|separa|gostaria de)\s+(?:\d+|um|uma|dois|duas|tres|quatro)\b/.test(text);
}

export function matchApprovedAnswer<T extends { question: string; answer: string }>(question: string, entries: T[]) {
  const ranked = entries.map(entry => ({ entry, score: knowledgeScore(question, entry.question) })).sort((a, b) => b.score - a.score);
  const best = ranked[0];
  if (!best || best.score < 0.86 || (ranked[1] && best.score - ranked[1].score < 0.15 && ranked[1].entry.answer !== best.entry.answer)) return null;
  return best.entry;
}
