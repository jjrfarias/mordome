"use client";

import { createContext, useState, useSyncExternalStore } from "react";
import { printKitchenOrder } from "@/lib/integrations/print-client";
import { connectorRequest } from "@/lib/integrations/windows-print";

export const ComputerPrint = createContext("");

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
  const destination = useSyncExternalStore(subscribe, () => {
    try {
      const value = localStorage.getItem(key);
      return value === "browser" || value?.startsWith("queue:") ? value : "";
    } catch { return ""; }
  }, () => "");
  function change(value: string) {
    try {
      localStorage.setItem(key, value);
      window.dispatchEvent(new Event("printer-change"));
    } catch { window.alert("Permita o armazenamento neste navegador para salvar a opção."); }
  }
  return { destination, enabled: !!destination, change };
}

export function PrinterChoice({ destination, enabled, change }: ReturnType<typeof useComputerPrint>) {
  const [names, setNames] = useState<string[]>([]);
  const [status, setStatus] = useState("");
  async function list() {
    setStatus("Buscando…");
    try {
      const result = await connectorRequest("printers");
      setNames(result.printers);
      setStatus(result.printers.length ? "Selecione uma impressora para salvar nesta tela." : "Nenhuma impressora disponível no Windows.");
    } catch {
      setStatus("Abra o conector no PC e permita o acesso à rede local no navegador. Depois, busque novamente.");
    }
  }
  const saved = destination.slice(6);
  return <div style={{display:"flex", flexWrap:"wrap", alignItems:"center", gap:12, padding:"12px 4%", fontSize:13, background:"white"}}>
    <label style={{maxWidth:"100%"}}>Impressora desta tela{" "}
      <select value={destination} onChange={event => { change(event.target.value); setStatus(""); }}>
        <option value="">Padrão da unidade</option>
        <option value="browser">Escolher a cada impressão</option>
        {destination.startsWith("queue:") && !names.includes(saved) && <option value={destination}>{saved} (salva)</option>}
        {names.map(name => <option key={name} value={"queue:" + name}>{name}</option>)}
      </select>
    </label>
    <button type="button" className="secondary" onClick={list} disabled={status === "Buscando…"}>Buscar impressoras</button>
    {enabled && <button className="secondary" type="button" onClick={() => printKitchenOrder({
      establishmentName:"Mordomê", stationName:"Teste", label:"TESTE DE IMPRESSÃO",
      orderId:"TESTE", sentAt:new Date().toISOString(), items:[{name:"Sem valor comercial", quantity:1}]
    }, destination)}>Imprimir teste</button>}
    {destination.startsWith("queue:") && <small>Impressão direta salva neste navegador</small>}
    <details><summary style={{cursor:"pointer"}}>Configurar impressão direta</summary>
      <a href="/print-agent/Mordome-Impressoras.zip" download>Baixar conector para Windows 64 bits</a>
      <p>Extraia o ZIP e execute MordomeImpressoras.exe ao entrar no Windows. Mantenha o conector aberto. Busque as impressoras e escolha uma em cada tela. A impressora de rede precisa estar instalada no Windows.</p>
    </details>
    <span role="status">{status}</span>
  </div>;
}
