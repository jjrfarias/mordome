type TableOrder = { status: string };
type TableTab = { items: { quantity: number; sentQuantity: number }[]; orders: TableOrder[] };

export function tableOrderStatus(tabs: TableTab[]): "Pedido entregue" | null {
  const orders = tabs.flatMap(tab => tab.orders).filter(order => order.status !== "CANCELLED");
  if (!orders.length || orders.some(order => order.status !== "DELIVERED")) return null;
  if (tabs.some(tab => tab.items.some(item => item.quantity > item.sentQuantity))) return null;
  return "Pedido entregue";
}
