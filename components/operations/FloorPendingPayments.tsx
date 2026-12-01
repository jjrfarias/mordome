import { money } from "@/lib/domain";

type PendingTab = {
  id: string;
  name?: string;
  openedAt: string;
  items: { quantity: number; sentQuantity: number; unitPrice: number; active: boolean }[];
  orders: { status: string }[];
};
type PendingTable = { id: string; number: number; tabs: PendingTab[] };

export function FloorPendingPayments({ tables, onOpen }: { tables: PendingTable[]; onOpen: (tableId: string, tabId: string) => void }) {
  const pending = tables.flatMap(table => table.tabs.map(tab => ({ table, tab })))
    .filter(({ tab }) => tab.items.some(item => item.active && item.quantity > 0))
    .sort((a, b) => a.tab.openedAt.localeCompare(b.tab.openedAt));
  const subtotal = (tab: PendingTab) => tab.items.reduce((sum, item) => sum + (item.active ? Math.round(item.unitPrice * item.quantity * 100) : 0), 0);
  const totalCents = pending.reduce((sum, entry) => sum + subtotal(entry.tab), 0);
  const stage = (tab: PendingTab) => {
    if (tab.items.some(item => item.active && item.quantity > item.sentQuantity)) return "Itens por enviar";
    if (tab.orders.some(order => !["READY", "DELIVERED", "CANCELLED"].includes(order.status))) return "Aguardando cozinha";
    return "Pronta para cobrar";
  };

  return <section className="panel floor-pending-payments" aria-labelledby="floor-pending-title">
    <div className="floor-pending-heading"><div><h2 id="floor-pending-title">Pendentes de pagamento</h2><p>Comandas abertas com itens lançados</p></div><strong>{pending.length} {pending.length === 1 ? "comanda" : "comandas"} · {money(totalCents / 100)} em itens</strong></div>
    {pending.length === 0 ? <p className="floor-pending-empty">Nenhuma comanda com itens aguardando pagamento.</p> : <div className="floor-pending-list">
      {pending.map(({ table, tab }) => <button key={tab.id} className="floor-pending-row" onClick={() => onOpen(table.id, tab.id)} aria-label={`Abrir mesa ${table.number}${tab.name ? `, ${tab.name}` : ""}, ${money(subtotal(tab) / 100)} em itens`}>
        <span className="floor-pending-table">Mesa {String(table.number).padStart(2, "0")}</span>
        <span className="floor-pending-name">{tab.name || "Comanda da mesa"}<small>{stage(tab)}</small></span>
        <strong>{money(subtotal(tab) / 100)}</strong><span className="floor-pending-action">Abrir comanda</span>
      </button>)}
    </div>}
    <p className="floor-pending-note">Valores dos itens, antes da taxa de serviço e de eventuais descontos.</p>
  </section>;
}
