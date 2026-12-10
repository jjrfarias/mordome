export function publicOrderUrl(establishmentId: string) {
  const base = (process.env.NEXT_PUBLIC_APP_URL ?? process.env.APP_URL ?? "https://web-production-69fa8.up.railway.app").replace(/\/$/, "");
  return `${base}/pedido-online/${establishmentId}`;
}

export function normalizeWhatsAppText(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLocaleLowerCase("pt-BR").replace(/\s+/g, " ");
}

export function parseNumberChoice(value: string) {
  const match = value.trim().match(/^(?:(\d{1,2})\s*x\s*)?(\d{1,2})$/i);
  if (!match) return null;
  return { quantity: Number(match[1] ?? 1), index: Number(match[2]) };
}

export function interactiveChoiceText(id: string | undefined) {
  if (id === "menu:1") return "menu";
  if (id === "menu:2") return "link";
  const match = id?.match(/^category:([1-9]\d?)$/);
  return match ? `categoria:${match[1]}` : null;
}

export function splitWhatsAppList(header: string, entries: string[], footer: string, maxLength = 600) {
  const messages: string[] = [];
  let current = header;
  for (const entry of entries) {
    let remaining = entry;
    while (remaining) {
      const room = maxLength - current.length - 2;
      if (room <= 0 || (remaining.length > room && current !== header)) {
        messages.push(current);
        current = header;
        continue;
      }
      current += `\n\n${remaining.slice(0, room)}`;
      remaining = remaining.slice(room);
      if (remaining) { messages.push(current); current = header; }
    }
  }
  if (`${current}\n\n${footer}`.length > maxLength) {
    messages.push(current);
    current = footer;
  } else current = `${current}\n\n${footer}`;
  messages.push(current);
  return messages;
}
