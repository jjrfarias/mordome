"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, Printer } from "lucide-react";
import type { PrintConfig } from "@/lib/mordome-print";
import { KitchenPrinterSetup } from "./IntegrationsManagement";
import { PrinterChoice, useComputerPrint } from "../operations/PrinterChoice";
import styles from "./PrintSettings.module.css";

type Device = { id: string; printers: string[] };
type Snapshot = {
  canReprint: boolean; connected: boolean; establishmentId: string;
  agent: (Device & { name: string; lastSeenAt: string | null; problem: string | null; printConfig: PrintConfig | null;
    _count: { jobs: number }; jobs: { id: string; purpose: string | null; saleId: string | null; orderId: string | null; updatedAt: string; status: string }[] }) | null;
  pending: (Device & { computer: string | null; expiresAt: string }) | null;
  stations: { id: string; name: string }[];
};
const labels: Record<string,string> = { PENDING: "Na fila", SENDING: "A confirmar", REVIEW: "Revisar", SENT: "Enviado ao Windows", SKIPPED: "Ignorado" };
const endpoint = "/api/admin/mordome-print";

export function PrintSettings({ unit, name }: { unit: string; name: string }) {
  const [state, setState] = useState<Snapshot>();
  const [code, setCode] = useState<{ id: string; code: string }>();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [screen, setScreen] = useState("salão");
  const legacy = useComputerPrint(unit, screen);
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch(endpoint, { cache: "no-store", signal });
      const data = await res.json();
      if (!res.ok || data.establishmentId !== unit) throw Error(data.error || "Confira a unidade ativa.");
      setState(data);
      setError("");
    } catch (e) { if (!signal?.aborted) setError(e instanceof Error ? e.message : "Falha na conexão."); }
  }, [unit]);
  const pairing = !!state?.pending;
  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => { if (!document.hidden) void load(controller.signal); };
    refresh();
    const timer = setInterval(refresh, pairing ? 4000 : 15000);
    return () => { clearInterval(timer); controller.abort(); };
  }, [load, pairing]);
  async function send(action: string, fields = {}) {
    setBusy(true);
    setNotice("");
    try {
      const res = await fetch(endpoint, { method:"POST", headers: { "Content-Type":"application/json" }, body: JSON.stringify({ establishmentId: unit, action, ...fields }) });
      const data = await res.json();
      if (!res.ok) throw Error(data.error);
      if (data.code) setCode(data);
      setNotice(data.message || "");
      await load();
    } catch (e) { setNotice(e instanceof Error ? e.message : "Não foi possível concluir."); }
    finally { setBusy(false); }
  }
  const agent = state?.agent;
  const pending = state?.pending;
  const live = state?.connected;
  const ready = !!agent?.printConfig;
  const pair = pending?.computer ? pending : null;
  return <section className={styles.root}>
    <header className={styles.heading}><div><small>{name}</small><h2>Mordomê Print</h2></div>
      <strong className={live ? styles.online : styles.offline}>{agent ? (live ? "Conectado" : "Sem comunicação") : "Sem central"}</strong>
    </header>
    {error && <p role="alert">{error}</p>}
    {!state && !error && <p>Consultando impressoras…</p>}
    {agent && <p>{agent.name} · {agent.lastSeenAt ? "Último contato em " + new Date(agent.lastSeenAt).toLocaleString("pt-BR") : "Aguardando primeiro contato"}</p>}
    {agent?.problem && <p role="alert">{agent.problem}</p>}
    {!!agent?._count.jobs && <p role="alert">{agent._count.jobs} envio(s) sem confirmação. Confira a saída antes de repetir.</p>}
    {state && <details open={!ready || !!pending}>
      <summary>{ready ? "Vincular outro computador" : "Configurar a central"}</summary>
      <p>1. Instale o aplicativo no computador Windows que fica ligado durante o atendimento. A central inicia com o Windows.</p>
      <a href="/print-agent/MordomePrint.msi" download><Download size={16}/> Baixar para Windows 64 bits</a>
      <p>2. Abra o Mordomê Print pelo menu Iniciar e digite o código. Ele vale por 10 minutos.</p>
      {pending && code?.id === pending.id && !pair && <strong className={styles.code}>{code.code}</strong>}
      <button className="secondary" disabled={busy} onClick={() => send("PAIR")}>{pending ? "Gerar outro código" : "Gerar código"}</button>
      <p>3. Confira o nome do PC e escolha a impressora principal.</p>
      {agent && <small>Ao salvar um novo computador, o serviço anterior perde o acesso. A fila permanece na unidade.</small>}
    </details>}
    {(pair || ready) && <Preferences key={pair?.id ?? agent!.id} agent={agent} pair={pair} stations={state!.stations} busy={busy} send={send}/>}
    {notice && <p role="status">{notice}</p>}
    {agent && <details><summary>Últimas impressões ({agent.jobs.length})</summary>
      {!agent.jobs.length && <p>Ainda não há impressões.</p>}
      {agent.jobs.map(job => <div key={job.id} className={styles.row}>
        <small>{new Date(job.updatedAt).toLocaleString("pt-BR")}</small>
        <span>{job.purpose === "TEST" ? "Teste" : job.orderId ? "Pedido " + job.orderId.slice(-6) : job.saleId ? "Comprovante " + job.saleId.slice(-6) : "Conferência"}</span>
        <strong>{labels[job.status] ?? job.status}</strong>
        {ready && state?.canReprint && job.status === "SENDING" && <details>
          <summary>Conferir envio</summary>
          <p>Confira todas as impressoras e as filas do Windows. Aguarde pelo menos dois minutos. O reenvio repete o trabalho em todos os destinos.</p>
          <div className={styles.row}>
            <button className="secondary" disabled={busy} onClick={() => send("RESOLVE",{ jobId:job.id, printed:true })}>Já imprimiu</button>
            <button className="secondary" disabled={busy} onClick={() => { if (confirm("Nenhuma via saiu e a fila está vazia? Reenviar para todos os destinos?")) void send("RESOLVE",{jobId:job.id,printed:false}); }}>Não imprimiu, reenviar</button>
          </div>
        </details>}
      </div>)}</details>}
    {state && !ready && !pair && <details><summary>Impressão anterior</summary>
      <select aria-label="Tela anterior" value={screen} onChange={e => setScreen(e.target.value)}>{["salão","cozinha","pdv","delivery","resumo"].map(s => <option key={s}>{s}</option>)}</select>
      <PrinterChoice {...legacy}/>{agent && <KitchenPrinterSetup activeEstablishmentId={unit}/>}
    </details>}
  </section>;
}
function Preferences({ agent, pair, stations, busy, send }: {
  agent: Snapshot["agent"] | undefined; pair: Snapshot["pending"]; stations: Snapshot["stations"]; busy: boolean;
  send: (action: string, fields: object) => Promise<void>;
}) {
  const names = (pair ?? agent)!.printers;
  const [config, set] = useState<PrintConfig>(() => (!pair && agent?.printConfig) || {
    primary: names.length === 1 ? names[0] : "", orders: true, receipts: true, conferences: true, routes: {},
  });
  const routes = [["floor","Salão"],["counter","PDV"],["delivery","Delivery e online"],["conference","Conferências"],["receipt","Comprovantes"],...stations.map(s => ["station:"+s.id,s.name])];
  function selector(key: string, label: string) {
    const value = key ? config.routes[key] ?? "" : config.primary;
    return <label key={key}>{label}<select value={value} onChange={e => {
      const printer = e.target.value;
      if (!key) return set({ ...config, primary: printer });
      const routes = { ...config.routes };
      if (printer) routes[key] = printer; else delete routes[key];
      set({ ...config, routes });
    }}>
      <option value="">{key ? "Usar destino padrão" : "Selecione uma impressora"}</option>
      {value && !names.includes(value) && <option value={value}>{value} (indisponível)</option>}
      {names.map(n => <option key={n}>{n}</option>)}
    </select></label>;
  }
  return <div className={styles.form}>
    {pair && <strong>Confirmar computador · {pair.computer}</strong>}
    {selector("", "Impressora principal")}
    {(["orders","conferences","receipts"] as const).map((key,i) => <label key={key} className={styles.check}>
      <input type="checkbox" checked={config[key]} onChange={e => set({ ...config, [key]: e.target.checked })}/>
      {["Pedidos automáticos","Conferências solicitadas pela equipe","Comprovantes automáticos"][i]}</label>)}
    <details><summary>Destinos avançados</summary>
      <p>A estação do produto tem prioridade sobre o canal do pedido. Os demais itens seguem para o destino do canal ou para a impressora principal.</p>
      <div className={styles.grid}>{routes.map(([key,label]) => selector(key,label))}</div>
    </details>
    <div className={styles.row}>
      <button className="primary" disabled={busy || !names.includes(config.primary)} onClick={() => send("SAVE", { config, pairingId: pair?.id, agentId: agent?.id })}>{pair ? "Confirmar vínculo e salvar" : "Salvar"}</button>
      {!pair && <button className="secondary" disabled={busy || !names.includes(config.primary)} onClick={() => send("TEST", { printer: config.primary })}><Printer size={16}/>Imprimir teste</button>}
    </div>
  </div>;
}
