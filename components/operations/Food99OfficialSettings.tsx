"use client";

import { useEffect, useState } from "react";

type StoreLink = { appShopId: string; providerStoreId: string | null; confirmationMode: "MANUAL" | "AUTOMATIC"; active: boolean };

export function Food99OfficialSettings({ onClose, onToast }: { onClose: () => void; onToast: (message: string) => void }) {
  const [link, setLink] = useState<StoreLink | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    void fetch("/api/integrations/99food-official/store", { cache: "no-store" }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Não foi possível consultar a 99Food.");
      if (live) { setLink(data.link); setCanManage(Boolean(data.canManage)); }
    }).catch(cause => { if (live) setError(cause instanceof Error ? cause.message : "Falha ao consultar a 99Food."); }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, []);

  async function changeMode(confirmationMode: StoreLink["confirmationMode"]) {
    if (!link || !canManage || saving) return;
    setSaving(true); setError("");
    try {
      const response = await fetch("/api/integrations/99food-official/store", {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmationMode }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Não foi possível salvar o modo de confirmação.");
      setLink({ ...link, confirmationMode });
      onToast("Modo de confirmação da 99Food salvo para esta loja.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Falha ao salvar."); }
    finally { setSaving(false); }
  }

  return <section className="panel" aria-label="Integração oficial 99Food">
    <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}><h2>99Food · API oficial</h2><button className="secondary" onClick={onClose}>Fechar</button></div>
    {error && <div className="auth-error">{error}</div>}
    {loading ? <p>Consultando vínculo…</p> : !link ? <p>Esta unidade ainda não foi vinculada ao aplicativo oficial da 99Food.</p> : <>
      <p>Loja 99Food: {link.providerStoreId ?? link.appShopId} · {link.active ? "Integração ativa" : "Aguardando ativação"}</p>
      <label className="field"><span>Confirmação de pedidos desta unidade</span><select value={link.confirmationMode} disabled={!canManage || saving} onChange={event => void changeMode(event.target.value as StoreLink["confirmationMode"])}>
        <option value="MANUAL">Com confirmação da equipe</option><option value="AUTOMATIC">Automática</option>
      </select></label>
      <p>No modo manual, a equipe libera a comanda para a cozinha; se a aceitação automática estiver ligada no Gestor da 99Food, o pedido já estará aceito lá. No modo automático, o Mordomê confirma pedidos novos e envia os aceitos à cozinha.</p>
    </>}
  </section>;
}
