"use client";

import { useCallback, useEffect, useState } from "react";

type Pending = { id: string; orderId: string; occurredAt: string };

export function Food99OfficialPending({ onImported, onToast }: { onImported: () => Promise<void>; onToast: (message: string) => void }) {
  const [orders, setOrders] = useState<Pending[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/integrations/99food-official/pending", { cache: "no-store" });
      if (!response.ok) return;
      const data = await response.json();
      setOrders(data.orders ?? []);
    } catch { /* The delivery board remains available when 99Food cannot be checked. */ }
  }, []);
  useEffect(() => {
    const first = window.setTimeout(() => { void load(); }, 0);
    const interval = window.setInterval(() => { void load(); }, 15_000);
    return () => { window.clearTimeout(first); window.clearInterval(interval); };
  }, [load]);

  async function confirm(id: string) {
    setBusy(id); setError("");
    try {
      const response = await fetch("/api/integrations/99food-official/pending", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ eventId: id }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "A 99Food não confirmou o pedido.");
      await load(); await onImported(); onToast("Pedido confirmado na 99Food e enviado à cozinha.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Falha ao confirmar pedido."); }
    finally { setBusy(null); }
  }

  if (!orders.length && !error) return null;
  return <section className="panel" aria-label="Pedidos 99Food aguardando confirmação">
    <h2>99Food · aguardando confirmação</h2>
    <p>Confirme cada pedido em até 5 minutos. O aceite será enviado à 99Food antes da comanda entrar na cozinha.</p>
    {error && <div className="auth-error">{error}</div>}
    {orders.map(order => <div key={order.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "8px 0" }}>
      <span>Pedido #{order.orderId} · recebido às {new Date(order.occurredAt).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" })}</span>
      <button className="primary" disabled={Boolean(busy)} onClick={() => void confirm(order.id)}>Confirmar na 99Food</button>
    </div>)}
  </section>;
}
