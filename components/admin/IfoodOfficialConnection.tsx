"use client";

import { useEffect, useState } from "react";

type Merchant = { id: string; name: string };
type Link = { merchantId: string; active: boolean; confirmationMode: "MANUAL" | "AUTOMATIC" } | null;
type MerchantStatus = { operation: string; available: boolean; state: string; title?: string };

export function IfoodOfficialConnection({ establishmentId }: { establishmentId: string }) {
  const [merchants, setMerchants] = useState<Merchant[]>([]);
  const [link, setLink] = useState<Link>(null);
  const [configured, setConfigured] = useState(false);
  const [merchantStatus, setMerchantStatus] = useState<MerchantStatus[] | null>(null);
  const [selected, setSelected] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingMode, setSavingMode] = useState(false);
  const [savingActivation, setSavingActivation] = useState(false);
  const [error, setError] = useState("");
  const [testOrderId, setTestOrderId] = useState("");
  const [preview, setPreview] = useState<{ displayId: string; items: { name: string; quantity: number; details: string }[]; orderAmountCents: number; benefitsCents: number; deliveryFeeCents: number } | null>(null);
  const [testing, setTesting] = useState(false);
  const [pending, setPending] = useState<{ eventId: string; orderId: string; displayId: string; receivedAt: string; customerName: string; items: string[]; totalCents: number; pendingCents: number }[]>([]);
  const [confirming, setConfirming] = useState("");

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => { void (async () => {
      try {
        const response = await fetch("/api/admin/ifood-official", { cache: "no-store" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? "Não foi possível consultar o iFood.");
        if (cancelled) return;
        setMerchants(data.merchants ?? []);
        setLink(data.link ?? null);
        setConfigured(Boolean(data.configured));
        setMerchantStatus(data.status ?? null);
        setSelected(data.link?.merchantId ?? data.merchants?.[0]?.id ?? "");
        setError(data.error ?? "");
      } catch (cause) { if (!cancelled) setError(cause instanceof Error ? cause.message : "Não foi possível consultar o iFood."); }
      finally { if (!cancelled) setLoading(false); }
    })(); });
    return () => { cancelled = true; };
  }, [establishmentId]);

  useEffect(() => {
    if (!link?.active || link.confirmationMode !== "MANUAL") return;
    let cancelled = false;
    const refresh = async () => {
      try {
        const response = await fetch("/api/admin/ifood-official/pending", { cache: "no-store" });
        const data = await response.json();
        if (response.ok && !cancelled) setPending(data.orders ?? []);
      } catch { /* The next refresh can recover from a transient failure. */ }
    };
    void refresh();
    const interval = setInterval(() => void refresh(), 15_000);
    return () => { cancelled = true; clearInterval(interval); };
  }, [link?.active, link?.confirmationMode]);

  const confirmPending = async (eventId: string) => {
    setConfirming(eventId); setError("");
    try {
      const response = await fetch("/api/admin/ifood-official/pending", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ eventId }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "Não foi possível confirmar o pedido.");
      setPending(current => current.filter(order => order.eventId !== eventId));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível confirmar o pedido."); }
    finally { setConfirming(""); }
  };

  const save = async () => {
    setSaving(true); setError("");
    try {
      const response = await fetch("/api/admin/ifood-official", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ merchantId: selected }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "Não foi possível vincular a loja.");
      setLink(data.link);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível vincular a loja."); }
    finally { setSaving(false); }
  };

  const previewOrder = async () => {
    setTesting(true); setError(""); setPreview(null);
    try {
      const response = await fetch("/api/admin/ifood-official/preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ orderId: testOrderId.trim() }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "Não foi possível conferir o pedido.");
      setPreview(data.order);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível conferir o pedido."); }
    finally { setTesting(false); }
  };

  const changeMode = async (confirmationMode: "MANUAL" | "AUTOMATIC") => {
    setSavingMode(true); setError("");
    try {
      const response = await fetch("/api/admin/ifood-official", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ confirmationMode }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "Não foi possível salvar a preferência.");
      setLink(data.link);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível salvar a preferência."); }
    finally { setSavingMode(false); }
  };

  const changeActivation = async (active: boolean) => {
    setSavingActivation(true); setError("");
    try {
      const response = await fetch("/api/admin/ifood-official", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ active }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "Não foi possível alterar o processamento.");
      setLink(data.link);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível alterar o processamento."); }
    finally { setSavingActivation(false); }
  };

  return <section className="panel settings-shell">
    <div className="settings-shell-header"><div><span className="section-kicker">Marketplace</span><h2>iFood · API oficial</h2></div></div>
    {loading ? <p>Consultando lojas autorizadas…</p> : <>
      <p>{link ? `Loja vinculada: ${merchants.find(merchant => merchant.id === link.merchantId)?.name ?? link.merchantId}. Processamento ${link.active ? "ativo" : "aguardando validação"}.` : configured ? "Escolha a loja do iFood correspondente a esta unidade do Mordomê." : "Credenciais do aplicativo iFood ainda não configuradas no servidor."}</p>
      {link && merchantStatus?.map(status => <p key={status.operation}>Status no iFood ({status.operation}): {status.title ?? status.state} · {status.available ? "disponível para pedidos" : "indisponível para pedidos"}</p>)}
      {configured && merchants.length > 0 && <div className="integration-config-fields">
        <label className="field"><span>Loja do iFood</span><select value={selected} onChange={event => setSelected(event.target.value)}>{merchants.map(merchant => <option key={merchant.id} value={merchant.id}>{merchant.name}</option>)}</select></label>
        <button type="button" className="primary" disabled={saving || !selected || selected === link?.merchantId} onClick={() => void save()}>{saving ? "Verificando…" : "Verificar e vincular"}</button>
      </div>}
      {link && <div className="integration-config-fields">
        <button type="button" className="secondary" disabled={savingActivation} onClick={() => void changeActivation(!link.active)}>{savingActivation ? "Verificando…" : link.active ? "Pausar integração nesta loja" : "Ativar integração nesta loja"}</button>
        <label className="field"><span>Confirmação dos pedidos nesta loja</span><select value={link.confirmationMode ?? "MANUAL"} disabled={savingMode} onChange={event => void changeMode(event.target.value as "MANUAL" | "AUTOMATIC")}>
          <option value="MANUAL">Operador confirma cada pedido</option>
          <option value="AUTOMATIC">Confirmar automaticamente</option>
        </select></label>
        <p>{link.confirmationMode === "AUTOMATIC" ? "Quando a integração estiver ativa, o Mordomê confirmará os novos pedidos desta loja e os enviará à cozinha." : "Quando a integração estiver ativa, os novos pedidos desta loja aguardarão a confirmação de um operador antes de ir à cozinha."}</p>
        <label className="field"><span>ID de um pedido de teste do iFood</span><input value={testOrderId} onChange={event => setTestOrderId(event.target.value)} placeholder="UUID do pedido gerado no portal" /></label>
        <button type="button" className="secondary" disabled={testing || !testOrderId.trim()} onClick={() => void previewOrder()}>{testing ? "Conferindo…" : "Conferir pedido de teste"}</button>
        {preview && <div role="status"><strong>Pedido #{preview.displayId}</strong><p>{preview.items.map(item => `${item.quantity}× ${item.name}${item.details ? ` (${item.details})` : ""}`).join("; ")}</p><p>Entrega: R$ {(preview.deliveryFeeCents / 100).toFixed(2)} · Benefícios: R$ {(preview.benefitsCents / 100).toFixed(2)} · Total: R$ {(preview.orderAmountCents / 100).toFixed(2)}</p></div>}
      </div>}
      {link?.active && link.confirmationMode === "MANUAL" && <div className="integration-config-fields">
        <h3>Pedidos aguardando confirmação</h3>
        {pending.length === 0 ? <p>Nenhum pedido pendente agora.</p> : pending.map(order => <div key={order.eventId}>
          <span>Pedido #{order.displayId} · {order.customerName} · recebido {new Date(order.receivedAt).toLocaleTimeString("pt-BR")}</span>
          <p>{order.items.join("; ")}</p>
          <p>Total: R$ {(order.totalCents / 100).toFixed(2)} · pendente: R$ {(order.pendingCents / 100).toFixed(2)}</p>
          <button type="button" className="secondary" disabled={Boolean(confirming)} onClick={() => void confirmPending(order.eventId)}>{confirming === order.eventId ? "Confirmando…" : "Confirmar no iFood"}</button>
        </div>)}
      </div>}
      {error && <div className="auth-error" role="alert">{error}</div>}
      <p>Ative o processamento somente após testar pedido, pagamento e cozinha. Cada loja pode pausar a integração e escolher a confirmação manual ou automática.</p>
    </>}
  </section>;
}
