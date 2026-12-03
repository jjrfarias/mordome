"use client";

import { useEffect, useState } from "react";

type Merchant = { id: string; name: string };
type Link = { merchantId: string; active: boolean } | null;

export function IfoodOfficialConnection({ establishmentId }: { establishmentId: string }) {
  const [merchants, setMerchants] = useState<Merchant[]>([]);
  const [link, setLink] = useState<Link>(null);
  const [configured, setConfigured] = useState(false);
  const [selected, setSelected] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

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
        setSelected(data.link?.merchantId ?? data.merchants?.[0]?.id ?? "");
        setError(data.error ?? "");
      } catch (cause) { if (!cancelled) setError(cause instanceof Error ? cause.message : "Não foi possível consultar o iFood."); }
      finally { if (!cancelled) setLoading(false); }
    })(); });
    return () => { cancelled = true; };
  }, [establishmentId]);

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

  return <section className="panel settings-shell">
    <div className="settings-shell-header"><div><span className="section-kicker">Marketplace</span><h2>iFood · API oficial</h2></div></div>
    {loading ? <p>Consultando lojas autorizadas…</p> : <>
      <p>{link ? `Loja vinculada: ${merchants.find(merchant => merchant.id === link.merchantId)?.name ?? link.merchantId}. Processamento ${link.active ? "ativo" : "aguardando validação"}.` : configured ? "Escolha a loja do iFood correspondente a esta unidade do Mordomê." : "Credenciais do aplicativo iFood ainda não configuradas no servidor."}</p>
      {configured && merchants.length > 0 && <div className="integration-config-fields">
        <label className="field"><span>Loja do iFood</span><select value={selected} onChange={event => setSelected(event.target.value)}>{merchants.map(merchant => <option key={merchant.id} value={merchant.id}>{merchant.name}</option>)}</select></label>
        <button type="button" className="primary" disabled={saving || !selected || selected === link?.merchantId} onClick={() => void save()}>{saving ? "Verificando…" : "Verificar e vincular"}</button>
      </div>}
      {error && <div className="auth-error" role="alert">{error}</div>}
      <p>O vínculo apenas identifica a loja. Pedidos automáticos serão liberados depois do teste completo de pedido, pagamento e cozinha.</p>
    </>}
  </section>;
}
