export function isWhatsAppGreeting(text: string) {
  return /^(?:(?:oi|ola)[!?. ,]*)?(?:bom dia|boa tarde|boa noite|tudo bem|menu|cardapio|pedido)?[!?. ]*$/.test(text);
}

export function whatsappClosedMessage(brandName: string, unitName: string) {
  const brand = brandName.trim().slice(0, 80) || "Nossa loja";
  const unit = unitName.trim().slice(0, 60);
  const heading = `🌙 *${brand}*${unit && unit.toLocaleLowerCase("pt-BR") !== brand.toLocaleLowerCase("pt-BR") ? ` | ${unit}` : ""}`;
  return `${heading}\n\nEstamos fechados no momento. Volte a falar com a gente quando abrirmos. Obrigado pela compreensão! 💛`;
}

export function shouldSendWhatsAppClosedNotice(input: { lastNoticeAt?: string; closedAt: Date | null; sessionExpiresAt: Date | null; now: Date }) {
  const lastNotice = input.lastNoticeAt ? Date.parse(input.lastNoticeAt) : NaN;
  return !input.sessionExpiresAt || input.sessionExpiresAt <= input.now || !Number.isFinite(lastNotice) || lastNotice < (input.closedAt?.getTime() ?? 0) || input.now.getTime() - lastNotice >= 30 * 60 * 1000;
}

export function whatsappGreeting(input: { brand: string; unit: string; slogan: string; orderUrl: string }) {
  const brand = input.brand.trim().slice(0, 80) || "Nossa loja";
  const unit = input.unit.trim().slice(0, 60);
  const slogan = input.slogan.trim().slice(0, 120);
  const heading = `✨ *${brand}*${unit && unit.toLocaleLowerCase("pt-BR") !== brand.toLocaleLowerCase("pt-BR") ? ` | ${unit}` : ""}`;
  const action = `🛍️ Veja o cardápio com fotos e monte seu pedido:\n${input.orderUrl}\n\n💬 Ficou com alguma dúvida? Pode escrever por aqui!`;
  const full = `${heading}${slogan ? `\n_${slogan}_` : ""}\n\nOlá! Que bom ter você por aqui. 😋\n\n${action}`;
  if (full.length <= 600) return full;
  const short = `${heading}\n\nOlá! 😋\n\n${action}`;
  return short.length <= 600 ? short : `Olá! 😋\n\n${action}`;
}
