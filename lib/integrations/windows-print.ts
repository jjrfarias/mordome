export async function connectorRequest(action: "printers" | "print", payload = {}) {
  const response = await fetch("http://127.0.0.1:19327/" + action, {
    method: "POST", headers: { "Content-Type": "application/json" },
    credentials: "omit", redirect: "error", signal: AbortSignal.timeout(action === "print" ? 90000 : 12000),
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw new Error("Conector indisponível");
  return await response.json() as { printers: string[] };
}

let pending = Promise.resolve();
export function directPrint(destination: string, html: string) {
  const printer = destination.slice(6);
  pending = pending.then(async () => {
    try { await connectorRequest("print", { printer, html }); }
    catch {
      window.alert(`Impressão sem confirmação em ${printer}. Confira a fila do Windows e o conector antes de reimprimir. Não repita o pagamento.`);
    }
  });
}
