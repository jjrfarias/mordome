"use client";

import { useCallback, useEffect, useState } from "react";

type Question = { id: string; phone: string; question: string; createdAt: string };
type Knowledge = { id: string; question: string; answer: string; updatedAt: string };

export function WhatsAppKnowledge({ establishmentId }: { establishmentId: string }) {
  const [questions, setQuestions] = useState<Question[]>([]);
  const [knowledge, setKnowledge] = useState<Knowledge[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const load = useCallback(async () => {
    const response = await fetch("/api/admin/whatsapp/knowledge", { cache: "no-store" });
    if (!response.ok) throw Error("Não foi possível carregar as dúvidas.");
    const data = await response.json();
    setQuestions(data.questions); setKnowledge(data.knowledge);
  }, []);
  useEffect(() => { queueMicrotask(() => void load().catch(() => setError("Não foi possível carregar as dúvidas."))); const timer = setInterval(() => void load().catch(() => {}), 15000); return () => clearInterval(timer); }, [establishmentId, load]);
  async function act(body: { action: string; questionId?: string; knowledgeId?: string; answer?: string }) {
    setBusy(body.questionId ?? body.knowledgeId ?? ""); setError("");
    try {
      const response = await fetch("/api/admin/whatsapp/knowledge", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) throw Error(data.error ?? "Não foi possível salvar.");
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível salvar."); }
    finally { setBusy(""); }
  }
  return <section className="panel settings-shell whatsapp-knowledge">
    <div className="settings-shell-header"><div><span className="section-kicker">Atendimento pelo WhatsApp</span><h2>Respostas confirmadas</h2><p>Quando uma dúvida não tem resposta segura, ela aparece aqui. Ao aprovar, a resposta é enviada ao cliente e passa a ser usada em perguntas semelhantes.</p></div></div>
    <details className="whatsapp-approved-details">
      <summary>Dúvidas aguardando atendente ({questions.length})</summary>
      <div className="whatsapp-approved-content whatsapp-approved-list">
        {!questions.length && <p>Nenhuma dúvida pendente.</p>}
        {questions.map(item => <div className="whatsapp-knowledge-item" key={item.id}>
      <p><b>{item.question}</b></p><small>Cliente: {item.phone} · {new Date(item.createdAt).toLocaleString("pt-BR")}</small>
      <label className="field"><span>Resposta para o cliente</span><textarea maxLength={500} rows={3} value={drafts[item.id] ?? ""} onChange={event => setDrafts(current => ({ ...current, [item.id]: event.target.value }))} placeholder="Escreva apenas informações confirmadas pela loja." /></label>
      <div className="whatsapp-connection-actions"><button className="primary" disabled={!!busy || (drafts[item.id] ?? "").trim().length < 2} onClick={() => void act({ action: "approve", questionId: item.id, answer: drafts[item.id] })}>Responder e aprovar</button><button className="secondary" disabled={!!busy} onClick={() => void act({ action: "dismiss", questionId: item.id })}>Descartar</button></div>
        </div>)}
      </div>
    </details>
    <details className="whatsapp-approved-details">
      <summary>Respostas aprovadas ({knowledge.length})</summary>
      <div className="whatsapp-approved-content">
        <p>Consulte ou desative respostas já aprovadas.</p>
        {!!knowledge.length && <label className="field"><span>Buscar resposta</span><input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Busque pela pergunta ou resposta" /></label>}
        {!knowledge.length && <p>Nenhuma resposta aprovada.</p>}
        <div className="whatsapp-approved-list">
          {knowledge.filter(item => `${item.question} ${item.answer}`.toLocaleLowerCase("pt-BR").includes(search.trim().toLocaleLowerCase("pt-BR"))).map(item => <div className="whatsapp-knowledge-item" key={item.id}><p><b>{item.question}</b></p><p>{item.answer}</p><button className="secondary" disabled={!!busy} onClick={() => void act({ action: "deactivate", knowledgeId: item.id })}>Desativar resposta</button></div>)}
        </div>
      </div>
    </details>
    {error && <p className="auth-error" role="alert">{error}</p>}
  </section>;
}
