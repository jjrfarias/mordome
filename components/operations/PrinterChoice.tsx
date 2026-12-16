"use client";

import { createContext, useSyncExternalStore } from "react";
import { printKitchenOrder } from "@/lib/integrations/print-client";

export const ComputerPrint = createContext(false);

function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener("printer-change", refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener("printer-change", refresh);
  };
}

export function useComputerPrint(unit: string | undefined, screen: string) {
  const key = `mordome:printer:${unit}:${screen}`;
  const enabled = useSyncExternalStore(subscribe, () => {
    try { return localStorage.getItem(key) === "browser"; }
    catch { return false; }
  }, () => false);
  function change(value: string) {
    try {
      localStorage.setItem(key, value);
      window.dispatchEvent(new Event("printer-change"));
    } catch { window.alert("Permita o armazenamento neste navegador para salvar a opção."); }
  }
  return { enabled, change };
}

export function PrinterChoice({ enabled, change }: ReturnType<typeof useComputerPrint>) {
  return <div style={{display:"flex", flexWrap:"wrap", alignItems:"center", gap:12, padding:"12px 4%", fontSize:13, background:"white"}}>
    <label>Impressora desta tela{" "}
      <select value={enabled ? "browser" : "default"} onChange={event => change(event.target.value)}>
        <option value="default">Padrão da unidade</option>
        <option value="browser">Escolher no computador ou na rede</option>
      </select>
    </label>
    {enabled && <><button className="secondary" type="button" onClick={() => printKitchenOrder({
      establishmentName:"Mordomê", stationName:"Teste", label:"TESTE DE IMPRESSÃO",
      orderId:"TESTE", sentAt:new Date().toISOString(), items:[{name:"Sem valor comercial", quantity:1}]
    })}>Imprimir teste</button><small>Escolha o destino na janela de cada impressão.</small></>}
  </div>;
}
