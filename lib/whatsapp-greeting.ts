export function isWhatsAppGreeting(text: string) {
  return /^(?:(?:oi|ola)[!?. ,]*)?(?:bom dia|boa tarde|boa noite|tudo bem|menu|cardapio|pedido)?[!?. ]*$/.test(text);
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
