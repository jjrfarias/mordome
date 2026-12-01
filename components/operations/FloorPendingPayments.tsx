import { money } from "@/lib/domain";

export type PendingFloorPayment = { id: string; tableNumber: number; name: string; openedAt: string; subtotal: number; stage: string };

export function FloorPendingPayments({ entries }: { entries: PendingFloorPayment[] }) {
  const subtotal = entries.reduce((sum, entry) => sum + Math.round(entry.subtotal * 100), 0) / 100;
  return <section className="panel floor-pending-payments" aria-labelledby="floor-pending-title">
    <div className="floor-pending-heading"><div><h2 id="floor-pending-title">Pendentes no salão</h2><p>Comandas abertas com itens aguardando pagamento</p></div><strong>{entries.length} {entries.length === 1 ? "comanda" : "comandas"} · {money(subtotal)} em itens</strong></div>
    {entries.length === 0 ? <p className="floor-pending-empty">Nenhuma comanda com itens aguardando pagamento.</p> : <div className="floor-pending-list">
      {entries.map(entry => <div key={entry.id} className="floor-pending-row">
        <span className="floor-pending-table">Mesa {String(entry.tableNumber).padStart(2, "0")}</span>
        <span className="floor-pending-name">{entry.name || "Comanda da mesa"}<small>{entry.stage}</small></span>
        <strong>{money(entry.subtotal)}</strong>
      </div>)}
    </div>}
    <p className="floor-pending-note">Valores dos itens, antes da taxa de serviço e de eventuais descontos.</p>
  </section>;
}
