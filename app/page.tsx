"use client";

import Link from "next/link";

import { useEffect, useState, type CSSProperties } from "react";
import { BarChart3, Bell, Bike, Check, ChefHat, ChevronDown, CircleDollarSign, FileBarChart, FileClock, LayoutDashboard, LayoutGrid, LogOut, Minus, Navigation, Plus, Printer, Receipt, Search, Settings, ShieldCheck, ShoppingBag, Sparkles, UtensilsCrossed, X } from "lucide-react";
import { money, OrderItem, products, SelectedIngredientOption } from "@/lib/domain";
import { IngredientPicker, productHasIngredientChoices } from "@/components/operations/IngredientPicker";
import { Brand, MetricCard, NavItem } from "@/components/ui";
import { FinanceManagement } from "@/components/admin/FinanceManagement";
import { SettingsWorkspace } from "@/components/admin/SettingsWorkspace";
import { ReportsWorkspace } from "@/components/admin/ReportsWorkspace";
import { REPORTS_REGISTRY } from "@/lib/reports/registry";
import { DashboardsWorkspace } from "@/components/admin/DashboardsWorkspace";
import { DASHBOARDS_REGISTRY } from "@/lib/dashboards/registry";
import { DeliveryManagement } from "@/components/operations/DeliveryManagement";
import { FloorPendingPayments, type PendingFloorPayment } from "@/components/operations/FloorPendingPayments";
import { CourierApp } from "@/components/operations/CourierApp";
import { CashManagement } from "@/components/operations/CashManagement";
import { AuditHistory } from "@/components/admin/AuditHistory";
import { SalesHistory } from "@/components/admin/SalesHistory";
import { FloorManagement } from "@/components/operations/FloorManagement";
import { PaymentComposer, serializeCheckout, type SaleCheckout } from "@/components/operations/PaymentComposer";
import { ReasonSelect } from "@/components/operations/ReasonSelect";
import { useContext } from "react";
import { ComputerPrint, PrinterChoice, useComputerPrint } from "@/components/operations/PrinterChoice";
import { printDanfe, printKitchenOrder, printReceipt } from "@/lib/integrations/print-client";
import type { FiscalPrintInfo } from "@/lib/fiscal/print-info";

type View = "pdv" | "salão" | "cozinha" | "delivery" | "entregas" | "caixa" | "vendas" | "resumo" | "historico" | "relatorios" | "dashboards" | "finance" | "config";
type AuthSession = { user: { name: string; username: string }; organization: { name: string; branding: { logoUrl: string | null; primary: string; accent: string } }; establishment: { id: string; name: string }; establishments: { id: string; name: string }[]; permissionKeys: string[]; canManageEstablishments: boolean; canManageCatalog: boolean; canManageStock: boolean; canManageRecipes: boolean; canSellPos: boolean; canCancelSales: boolean; canRefundSales: boolean; canApplyDiscount: boolean; canOverrideDiscount: boolean; canOperateFloor: boolean; canManageFloor: boolean; canOperateDelivery: boolean; canDeliverOrders: boolean; canCancelSentItems: boolean; canOpenCash: boolean; canMoveCash: boolean; canCloseCash: boolean; canViewCashHistory: boolean; canViewAudit: boolean; canViewFinanceSummary: boolean; canManageFinance: boolean; canManageFinanceEntries: boolean; canViewFinanceCashflow: boolean; canManageSettlements: boolean; canViewUsers: boolean; canCreateUsers: boolean; canDisableUsers: boolean; canResetUserPassword: boolean; canManageRoles: boolean; canManageIntegrations: boolean; canReprint: boolean; canManageCustomers: boolean; canManageFiscal: boolean; printerDriver: string; printTemplate: { headerText: string | null; footerText: string | null; showDocument: boolean; paperWidth: number; establishmentDocument: string | null } };

export default function Home() {
  const [authLoading, setAuthLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [switchingUnit, setSwitchingUnit] = useState(false);
  const [unitMenuOpen, setUnitMenuOpen] = useState(false);
  const [view, setView] = useState<View>("salão");
  const printer = useComputerPrint(session?.establishment.id, view);
  const [toast, setToast] = useState("");
  const [cashOpen, setCashOpen] = useState(false);

  useEffect(() => { queueMicrotask(async () => {
    try {
      const response = await fetch("/api/auth/status", { cache: "no-store" });
      const data = await response.json();
      setNeedsSetup(data.needsSetup);
      if (data.session && !data.session.canOperateFloor) setView(data.session.canSellPos ? "pdv" : data.session.canViewFinanceSummary ? "resumo" : "config");
      setSession(data.session);
    } finally { setAuthLoading(false); }
  }); }, []);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(""), 2800); return () => clearTimeout(timer); }, [toast]);
  useEffect(() => { if (!session) return; const controller = new AbortController(); queueMicrotask(async () => { try { const response = await fetch("/api/operations/cash", { cache: "no-store", signal: controller.signal }); if (response.ok) { const data = await response.json(); setCashOpen(Boolean(data.cash)); } } catch { /* indicador será atualizado ao abrir a tela */ } }); return () => controller.abort(); }, [session]);

  if (authLoading) return <div className="login-page"><section className="login-art"><div className="art-copy"><Brand light /><h2>Preparando seu ambiente…</h2></div></section><section className="login-panel"><div className="login-box"><span className="eyebrow">MORDOMÊ</span><h1>Um instante.</h1><p>Estamos verificando seu acesso com segurança.</p></div></section></div>;
  if (!session) return <Login needsSetup={needsSetup} onAuthenticated={async () => { const response = await fetch("/api/auth/session", { cache: "no-store" }); if (response.ok) { const data = await response.json(); setSession(data.session); setNeedsSetup(false); } }} />;

  const notify = (message: string) => setToast(message);
  const refreshSession = async () => {
    const response = await fetch("/api/auth/session", { cache: "no-store" });
    if (!response.ok) return;
    const data = await response.json();
    setSession(data.session);
  };
  const switchEstablishment = async (establishmentId: string) => {
    if (establishmentId === session.establishment.id) return;
    setSwitchingUnit(true);
    try {
      const response = await fetch("/api/auth/establishment", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ establishmentId }) });
      const data = await response.json();
      if (!response.ok) { notify(data.error ?? "Não foi possível trocar de unidade"); return; }
      setSession(data.session); notify(`Unidade alterada para ${data.session.establishment.name}`);
    } catch { notify("Não foi possível conectar ao servidor"); } finally { setSwitchingUnit(false); }
  };
  const completeSale = async (items: { id: string; quantity: number; selectedOptions?: { groupId: string; optionIds: string[] }[] }[], checkout: SaleCheckout, channel: "POS" | "FLOOR" | "DELIVERY", table?: number, tabId?: string, deliveryOrderId?: string, takeaway = false, keepTableOpen = false): Promise<{ ok: boolean; fiscal: FiscalPrintInfo; automaticReceipt?: boolean }> => {
    try {
      const response = await fetch("/api/operations/sales", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "COMPLETE", channel, items: items.map(item => ({ productId: item.id, quantity: item.quantity, selectedOptions: item.selectedOptions })), ...checkout, computerPrint: printer.enabled, table, tabId, deliveryOrderId, takeaway, keepTableOpen, idempotencyKey: crypto.randomUUID() }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) { notify(data.error ?? "Não foi possível concluir a venda"); return { ok: false, fiscal: null }; }
      // PDV envia para a cozinha (ADR 0044): a rota já monta os tíquetes agrupados por fila —
      // aqui só dispara a impressão de cada um, mesmo critério do Salão ao enviar um pedido.
      const kitchenTicket = data.kitchenTicket as { orderId: string; sentAt: string; takeaway?: boolean; tickets: { stationName: string; printerDriver: string; items: { name: string; quantity: number }[] }[] } | null | undefined;
      if (kitchenTicket) for (const ticket of kitchenTicket.tickets) if (ticket.printerDriver === "browser_print") printKitchenOrder({ establishmentName: session.establishment.name, stationName: ticket.stationName, label: kitchenTicket.takeaway ? "Balcão · PRA LEVAR" : "Balcão", orderId: kitchenTicket.orderId, sentAt: kitchenTicket.sentAt, items: ticket.items }, printer.destination);
      return { ok: true, fiscal: (data.fiscal as FiscalPrintInfo) ?? null, automaticReceipt: data.automaticReceipt === true };
    } catch { notify("Não foi possível conectar ao servidor"); return { ok: false, fiscal: null }; }
  };

  return <div className="app-shell" style={{ "--green": session.organization.branding.primary, "--green-2": session.organization.branding.primary, "--orange": session.organization.branding.accent, "--gold": session.organization.branding.accent } as CSSProperties}>
    <aside className="sidebar">
      <div className="tenant-brand-lockup"><Brand compact />{session.organization.branding.logoUrl && <><span className="tenant-brand-divider"/><img src={session.organization.branding.logoUrl} alt={`Logo de ${session.organization.name}`} className="tenant-brand-logo"/></>}</div>
      <nav>
        <span className="nav-label">Operação</span>
        {session.canSellPos && <NavItem active={view === "pdv"} icon={<ShoppingBag />} label="PDV rápido" onClick={() => { setView("pdv"); }} />}
        {session.canOperateFloor && <NavItem active={view === "salão"} icon={<LayoutGrid />} label="Salão" onClick={() => { setView("salão"); }} />}
        {session.canOperateFloor && <NavItem active={view === "cozinha"} icon={<ChefHat />} label="Cozinha" onClick={() => { setView("cozinha"); }} />}
        {session.canOperateDelivery && <NavItem active={view === "delivery"} icon={<Bike />} label="Delivery" onClick={() => { setView("delivery"); }} />}
        {session.canDeliverOrders && <NavItem active={view === "entregas"} icon={<Navigation />} label="Minhas entregas" onClick={() => { setView("entregas"); }} />}
        {(session.canOpenCash || session.canMoveCash || session.canCloseCash || session.canViewCashHistory) && <NavItem active={view === "caixa"} icon={<CircleDollarSign />} label="Caixa" onClick={() => { setView("caixa"); }} />}
        {(session.canCancelSales || session.canRefundSales) && <NavItem active={view === "vendas"} icon={<Receipt />} label="Vendas" onClick={() => { setView("vendas"); }} />}
        {(session.canViewFinanceSummary || session.canViewAudit) && <span className="nav-label nav-label-spaced">Análise</span>}
        {(session.canViewFinanceCashflow || session.canManageFinanceEntries || session.canManageFinance || session.canManageSettlements) && <NavItem active={view === "finance"} icon={<CircleDollarSign />} label="Financeiro" onClick={() => setView("finance")} />}
        {session.canViewFinanceSummary && <NavItem active={view === "resumo"} icon={<BarChart3 />} label="Resumo" onClick={() => { setView("resumo"); }} />}
        {session.canViewAudit && <NavItem active={view === "historico"} icon={<FileClock />} label="Histórico" onClick={() => { setView("historico"); }} />}
        {REPORTS_REGISTRY.some(report => session.permissionKeys.includes(report.permissionKey)) && <NavItem active={view === "relatorios"} icon={<FileBarChart />} label="Relatórios" onClick={() => { setView("relatorios"); }} />}
        {DASHBOARDS_REGISTRY.some(dashboard => session.permissionKeys.includes(dashboard.permissionKey)) && <NavItem active={view === "dashboards"} icon={<LayoutDashboard />} label="Dashboards" onClick={() => { setView("dashboards"); }} />}
        {(session.canManageEstablishments || session.canManageCatalog || session.canManageStock || session.canManageRecipes || session.canManageFloor || session.canViewUsers || session.canManageRoles || session.canManageIntegrations || session.canManageCustomers || session.canManageFiscal) && <><span className="nav-label nav-label-spaced">Administração</span><NavItem active={view === "config"} icon={<Settings />} label="Configurações" onClick={() => { setView("config"); }} /></>}
      </nav>
      <div className="sidebar-footer">
        <div className="unit-switcher-card">
          <div className="unit-switcher-heading"><span>Unidade ativa</span><i /></div>
          <div className="unit-dropdown" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setUnitMenuOpen(false); }} onKeyDown={event => { if (event.key === "Escape") setUnitMenuOpen(false); }}>
            <button type="button" className="unit-dropdown-trigger" aria-haspopup="listbox" aria-expanded={unitMenuOpen} disabled={switchingUnit} onClick={() => setUnitMenuOpen(open => !open)}>
              <b>{session.establishment.name}</b><ChevronDown />
            </button>
            {unitMenuOpen && <div className="unit-dropdown-menu" role="listbox" aria-label="Trocar unidade">
              {session.establishments.map(establishment => <button type="button" role="option" aria-selected={establishment.id === session.establishment.id} className={establishment.id === session.establishment.id ? "active" : ""} key={establishment.id} onClick={() => { setUnitMenuOpen(false); void switchEstablishment(establishment.id); }}><span>{establishment.name}</span>{establishment.id === session.establishment.id && <Check />}</button>)}
            </div>}
          </div>
          <small>{switchingUnit ? "Trocando unidade…" : session.establishments.length > 1 ? `${session.establishments.length} unidades disponíveis` : "Unidade principal"}</small>
        </div>
        <div className="user-card"><div className="avatar">{session.user.name.split(" ").slice(0, 2).map(part => part[0]).join("").toUpperCase()}</div><div><b>{session.user.name}</b><span>@{session.user.username}</span></div><button aria-label="Sair" onClick={async () => { await fetch("/api/auth/logout", { method: "POST" }); setSession(null); }}><LogOut /></button></div>
      </div>
    </aside>
    <main>
      <header><div><span className="header-date">{new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "short" })}</span><h1>{view === "pdv" ? "PDV rápido" : view === "salão" ? "Gestão do salão" : view === "cozinha" ? "Cozinha" : view === "delivery" ? "Delivery" : view === "entregas" ? "Minhas entregas" : view === "caixa" ? "Caixa" : view === "vendas" ? "Vendas" : view === "historico" ? "Histórico" : view === "relatorios" ? "Relatórios" : view === "dashboards" ? "Dashboards" : view === "finance" ? "Financeiro" : view === "config" ? "Configurações" : "Resumo do dia"}</h1></div><div className="header-actions"><Link href="/minha-conta" className="account-access" aria-label="Minha conta e segurança" title="Minha conta e segurança"><ShieldCheck size={18} /><span>Minha conta</span></Link><span className="sync-state"><i /> Sincronizado agora</span><button className="icon-button" aria-label="Notificações"><Bell /></button><button className={`open-pill ${cashOpen ? "" : "closed"}`} onClick={() => setView("caixa")}><span /> {cashOpen ? "Caixa aberto" : "Caixa fechado"}</button></div></header>
      <ComputerPrint.Provider value={printer.destination}>
      {["pdv", "salão", "cozinha", "delivery", "resumo"].includes(view) && <PrinterChoice {...printer} />}
      {view === "pdv" && <Pos establishmentId={session.establishment.id} onFinish={async (items, checkout, takeaway) => {
        const saleItems = items.map(item => ({ id: item.id, quantity: item.quantity, selectedOptions: item.optionSelections }));
        const { ok, fiscal, automaticReceipt } = await completeSale(saleItems, checkout, "POS", undefined, undefined, undefined, takeaway);
        if (!ok) return false;
        if ((printer.enabled || session.printerDriver === "browser_print") && (!automaticReceipt || (fiscal?.printDanfe && fiscal.status === "AUTHORIZED"))) {
          const receiptItems = items.map(item => ({ name: item.selectedOptions?.length ? `${item.name} — ${item.selectedOptions.map(option => option.optionName).join(", ")}` : item.name, quantity: item.quantity, unitPrice: item.price }));
          const total = items.reduce((sum, item) => sum + item.price * item.quantity, 0) - checkout.discount;
          const payment = checkout.payments.map(p => p.method).join(" + ");
          // DANFE-NFC-e no lugar do recibo comum (ADR 0049, adendo) — só quando a unidade ativou
          // essa opção E a nota saiu autorizada; qualquer outro caso (módulo desligado, erro,
          // rejeição) imprime o recibo de sempre, sem exceção.
          if (fiscal?.printDanfe && fiscal.status === "AUTHORIZED" && fiscal.accessKey && fiscal.number && fiscal.series) {
            printDanfe({ establishmentName: session.establishment.name, items: receiptItems, total, payment, accessKey: fiscal.accessKey, number: fiscal.number, series: fiscal.series, qrCodeUrl: fiscal.qrCodeUrl, environment: fiscal.environment as "HOMOLOGACAO" | "PRODUCAO" }, printer.destination);
          } else {
            printReceipt({ establishmentName: session.establishment.name, items: receiptItems, total, payment, channel: "POS" }, session.printTemplate, printer.destination);
          }
        }
        notify("Venda realizada e estoque atualizado");
        return true;
      }} />}
      {view === "salão" && <FloorManagement establishmentId={session.establishment.id} establishmentName={session.establishment.name} printerDriver={session.printerDriver} printTemplate={session.printTemplate} mode="salon" canCancelSentItems={session.canCancelSentItems} canReprint={session.canReprint} onToast={notify} onFinishSale={(items, payment, table, tabId, keepTableOpen) => completeSale(items, payment, "FLOOR", table, tabId, undefined, false, keepTableOpen)} />}
      {view === "cozinha" && <FloorManagement establishmentId={session.establishment.id} establishmentName={session.establishment.name} printerDriver={session.printerDriver} printTemplate={session.printTemplate} mode="kitchen" canCancelSentItems={session.canCancelSentItems} canReprint={session.canReprint} onToast={notify} onFinishSale={(items, payment, table, tabId, keepTableOpen) => completeSale(items, payment, "FLOOR", table, tabId, undefined, false, keepTableOpen)} />}
      {view === "delivery" && <DeliveryManagement establishmentId={session.establishment.id} establishmentName={session.establishment.name} onToast={notify} onFinishSale={(items, checkout, deliveryOrderId) => completeSale(items, checkout, "DELIVERY", undefined, undefined, deliveryOrderId)} />}
      {view === "entregas" && <CourierApp />}
      {view === "caixa" && <CashManagement establishmentId={session.establishment.id} establishmentName={session.establishment.name} canOpen={session.canOpenCash} canMove={session.canMoveCash} canClose={session.canCloseCash} onCashChanged={setCashOpen} />}
      {view === "resumo" && session.canViewFinanceSummary && <Summary establishmentId={session.establishment.id} establishmentName={session.establishment.name} printerDriver={printer.enabled ? "browser_print" : session.printerDriver} printTemplate={session.printTemplate} canReprint={session.canReprint} canCancelSales={session.canCancelSales} canRefundSales={session.canRefundSales} onToast={notify} />}
      {view === "vendas" && (session.canCancelSales || session.canRefundSales) && <SalesHistory canCancelSales={session.canCancelSales} canRefundSales={session.canRefundSales} />}
      {view === "historico" && session.canViewAudit && <AuditHistory establishments={session.establishments} />}
      {view === "relatorios" && <ReportsWorkspace permissionKeys={session.permissionKeys} />}
      {view === "dashboards" && <DashboardsWorkspace permissionKeys={session.permissionKeys} />}
      {view === "finance" && <FinanceManagement activeEstablishmentId={session.establishment.id} canManageFinance={session.canManageFinance} canManageFinanceEntries={session.canManageFinanceEntries} canViewFinanceCashflow={session.canViewFinanceCashflow} canManageSettlements={session.canManageSettlements} />}
      {view === "config" && (session.canManageEstablishments || session.canManageCatalog || session.canManageStock || session.canManageRecipes || session.canManageFloor || session.canViewUsers || session.canManageRoles || session.canManageIntegrations || session.canManageCustomers || session.canManageFiscal) && <SettingsWorkspace activeEstablishmentId={session.establishment.id} activeEstablishmentName={session.establishment.name} canManageEstablishments={session.canManageEstablishments} canManageCatalog={session.canManageCatalog} canManageStock={session.canManageStock} canManageRecipes={session.canManageRecipes} canViewUsers={session.canViewUsers} canCreateUsers={session.canCreateUsers} canDisableUsers={session.canDisableUsers} canResetUserPassword={session.canResetUserPassword} canManageRoles={session.canManageRoles} canManageIntegrations={session.canManageIntegrations} canManageFloor={session.canManageFloor} canManageCustomers={session.canManageCustomers} canManageFiscal={session.canManageFiscal} onChanged={refreshSession} />}
      </ComputerPrint.Provider>
    </main>
    <MobileNav canAccessCash={session.canOpenCash || session.canMoveCash || session.canCloseCash || session.canViewCashHistory} canViewFinance={session.canViewFinanceCashflow || session.canManageFinanceEntries || session.canManageFinance || session.canManageSettlements} view={view} setView={setView} canSellPos={session.canSellPos} canOperateFloor={session.canOperateFloor} canOperateDelivery={session.canOperateDelivery} canDeliverOrders={session.canDeliverOrders} canViewFinanceSummary={session.canViewFinanceSummary} canManageEstablishments={session.canManageEstablishments || session.canManageCatalog || session.canManageStock || session.canManageRecipes || session.canManageFloor || session.canViewUsers || session.canManageRoles || session.canManageIntegrations || session.canManageCustomers || session.canManageFiscal} />
    {toast && <div className="toast"><Sparkles />{toast}</div>}
  </div>;
}

function Login({ needsSetup, onAuthenticated }: { needsSetup: boolean; onAuthenticated: () => Promise<void> }) {
  const [loading, setLoading] = useState(false); const [error, setError] = useState("");
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setLoading(true); setError("");
    const form = new FormData(event.currentTarget); const payload = Object.fromEntries(form.entries());
    if (needsSetup && payload.password !== payload.confirmPassword) { setError("As senhas não coincidem."); setLoading(false); return; }
    delete payload.confirmPassword;
    try {
      const response = await fetch(needsSetup ? "/api/auth/setup" : "/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const data = await response.json(); if (!response.ok) { setError(data.error ?? "Não foi possível entrar."); return; }
      await onAuthenticated();
    } catch { setError("Não foi possível conectar ao servidor."); } finally { setLoading(false); }
  };
  return <div className="login-page">
    <section className="login-art">
      <div className="art-orb orb-one"/><div className="art-orb orb-two"/>
      <div className="art-copy"><Brand light />
        <h2>{needsSetup ? <>Sua operação começa<br/>bem organizada.</> : <>Seu restaurante fluindo.<br/>Do salão ao caixa.</>}</h2>
        <p>{needsSetup ? "Crie o acesso do proprietário e prepare o primeiro estabelecimento." : "Menos complicação na rotina. Mais tempo para cuidar do que importa."}</p>
      </div>
      <div className="art-card"><ChefHat/><div><b>{needsSetup ? "Configuração inicial" : "Operação em movimento"}</b><span>{needsSetup ? "Leva menos de um minuto" : "Tudo sob controle"}</span></div></div>
    </section>
    <section className="login-panel"><div className="login-box">
      <div className="mobile-brand"><Brand /></div>
      <span className="eyebrow">{needsSetup ? "PRIMEIRO ACESSO" : "BEM-VINDO DE VOLTA"}</span>
      <h1>{needsSetup ? "Vamos começar." : "Tudo sob controle."}</h1>
      <p>{needsSetup ? "Defina o proprietário, o negócio e suas credenciais." : "Entre com seu usuário e senha."}</p>
      <form onSubmit={submit}>{needsSetup && <><label>Seu nome<input name="ownerName" autoComplete="name" required minLength={2}/></label><label>Nome da empresa<input name="organizationName" required minLength={2}/></label><label>Nome do estabelecimento<input name="establishmentName" required minLength={2}/></label></>}<label>Usuário<input name="username" autoComplete="username" required minLength={3} maxLength={40} pattern="[A-Za-z0-9._\-]+" autoFocus={!needsSetup}/></label><label>Senha<input name="password" type="password" autoComplete={needsSetup ? "new-password" : "current-password"} required minLength={needsSetup ? 8 : 1}/></label>{needsSetup && <label>Confirmar senha<input name="confirmPassword" type="password" autoComplete="new-password" required minLength={8}/></label>}{error && <div className="auth-error" role="alert">{error}</div>}<button className="primary wide" disabled={loading}>{loading ? "Aguarde…" : needsSetup ? "Criar acesso e continuar" : "Entrar no Mordomê"}</button></form>
      {!needsSetup && <p style={{ marginTop: 20 }}><Link href="/recuperar-senha">Esqueci minha senha</Link></p>}
      {needsSetup && <div className="demo-note"><Sparkles/><span><b>Acesso do proprietário</b>Você poderá criar outros usuários e permissões depois.</span></div>}
      <p style={{ marginTop: 20, fontSize: 13 }}><Link href="/privacidade">Privacidade</Link> · <Link href="/exclusao-de-dados">Exclusão de dados</Link></p><small>© 2026 Mordomê <i>by JCS</i></small>
    </div></section>
  </div>;
}

function useOperationalCatalog(channel: "POS" | "FLOOR", establishmentId: string) {
  const [items, setItems] = useState<typeof products>([]); const [loading, setLoading] = useState(true); const [error, setError] = useState("");
  useEffect(() => { const controller = new AbortController(); queueMicrotask(async () => { setLoading(true); setError(""); try { const response = await fetch(`/api/operations/catalog?channel=${channel}`, { cache: "no-store", signal: controller.signal }); const data = await response.json().catch(() => ({})); if (!response.ok) throw new Error(data.error ?? "Não foi possível carregar o catálogo."); setItems(data.products.map((product: Omit<typeof products[number], "emoji">) => ({ ...product, emoji: product.category.toLocaleLowerCase("pt-BR").includes("bebida") ? "🥤" : "🌭", imageUrl: product.imageUrl })));} catch (cause) { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Não foi possível carregar o catálogo."); } finally { if (!controller.signal.aborted) setLoading(false); } }); return () => controller.abort(); }, [channel, establishmentId]);
  return { products: items, loading, error };
}

function Pos({ establishmentId, onFinish }: { establishmentId: string; onFinish: (items: OrderItem[], checkout: SaleCheckout, takeaway: boolean) => Promise<boolean> }) {
  const operational = useOperationalCatalog("POS", establishmentId);
  const [cart, setCart] = useState<OrderItem[]>([]); const [query, setQuery] = useState(""); const [payments, setPayments] = useState([{ method: "Pix", amount: "", receivedAmount: "" }]); const [discount, setDiscount] = useState(""); const [discountReason, setDiscountReason] = useState(""); const [category, setCategory] = useState("Todos"); const [finishing, setFinishing] = useState(false);
  const [pickerProduct, setPickerProduct] = useState<typeof products[number] | null>(null);
  const [takeaway, setTakeaway] = useState(false);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const total = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const addPlain = (product: typeof products[number]) => setCart(current => { const found = current.find(item => item.id === product.id && !item.selectedOptions?.length); return found ? current.map(item => item === found ? { ...item, quantity: item.quantity + 1 } : item) : [...current, { ...product, quantity: 1, cartLineId: crypto.randomUUID() }]; });
  const addWithOptions = (product: typeof products[number], unitPrice: number, selectedOptions: SelectedIngredientOption[], optionSelections: { groupId: string; optionIds: string[] }[]) => setCart(current => [...current, { ...product, price: unitPrice, quantity: 1, cartLineId: crypto.randomUUID(), selectedOptions, optionSelections }]);
  const add = (product: typeof products[number]) => {
    if (productHasIngredientChoices(product)) { setPickerProduct(product); return; }
    addPlain(product);
  };
  const change = (cartLineId: string, delta: number) => setCart(current => current.map(item => item.cartLineId === cartLineId ? { ...item, quantity: item.quantity + delta } : item).filter(item => item.quantity > 0));
  const categories = ["Todos", ...new Set(operational.products.map(product => product.category))];
  const visibleProducts = operational.products.filter(p => (category === "Todos" || p.category === category) && p.name.toLowerCase().includes(query.toLowerCase()));
  return <div className={`pos-layout ${mobileCartOpen ? "mobile-cart-open" : ""}`}>
    <section className="pos-products"><div className="pos-intro"><div><span className="section-kicker">Balcão</span><h2>Venda direta</h2><p>Produtos habilitados no PDV desta unidade.</p></div><div className="search"><Search/><input placeholder="Buscar produto..." value={query} onChange={e => setQuery(e.target.value)}/><kbd>F2</kbd></div></div><div className="pos-category-bar">{categories.map(item => <button key={item} className={category === item ? "active" : ""} onClick={() => setCategory(item)}>{item}</button>)}</div>{operational.error && <div className="auth-error">{operational.error}</div>}{operational.loading ? <div className="empty"><span>Carregando catálogo…</span></div> : visibleProducts.length === 0 ? <div className="big-empty"><ShoppingBag/><h2>Nenhum produto no PDV</h2><p>Habilite produtos no canal PDV do Cardápio.</p></div> : <div className="pos-product-grid">{visibleProducts.map(product => <button key={product.id} className="pos-product" onClick={() => add(product)}><span>{product.imageUrl ? <img src={product.imageUrl} alt="" /> : product.emoji}</span><div><small>{product.category}</small><b>{product.name}</b><strong>{money(product.price)}</strong></div><Plus/></button>)}</div>}</section>
    <button className="pos-mobile-cart-toggle" onClick={() => setMobileCartOpen(open => !open)} aria-expanded={mobileCartOpen}><span>{mobileCartOpen ? "Voltar aos produtos" : `Ver venda · ${cart.reduce((sum, item) => sum + item.quantity, 0)} itens`}</span><strong>{money(total)}</strong></button><aside className="pos-cart"><div className="pos-cart-head"><div><span>VENDA ATUAL</span><h2>{cart.reduce((sum, item) => sum + item.quantity, 0)} itens</h2></div>{cart.length > 0 && <button onClick={() => setCart([])}>Limpar</button>}</div><div className="pos-cart-items">{cart.length === 0 ? <div className="empty"><ShoppingBag/><b>Nenhum produto</b><span>Toque em um produto para começar a venda.</span></div> : cart.map(item => <div className="pos-cart-row" key={item.cartLineId}><span className="food">{item.imageUrl ? <img src={item.imageUrl} alt="" /> : item.emoji}</span><div><b>{item.name}</b>{item.selectedOptions?.length ? <small className="pos-cart-options">{item.selectedOptions.map(option => option.optionName).join(", ")}</small> : null}<small>{money(item.price * item.quantity)}</small></div><div className="stepper"><button onClick={() => change(item.cartLineId!, -1)}><Minus/></button><b>{item.quantity}</b><button onClick={() => change(item.cartLineId!, 1)}><Plus/></button></div></div>)}</div>
      <div className="pos-payment"><label className="pos-takeaway-option"><input type="checkbox" checked={takeaway} onChange={event => setTakeaway(event.target.checked)} disabled={finishing}/> Pra levar</label><PaymentComposer grossTotal={total} discount={discount} setDiscount={setDiscount} discountReason={discountReason} setDiscountReason={setDiscountReason} payments={payments} setPayments={setPayments}/><button className="primary wide" disabled={!cart.length || finishing} onClick={async () => { setFinishing(true); const completed = await onFinish(cart, serializeCheckout(payments, discount, discountReason, total), takeaway); setFinishing(false); if (completed) { setCart([]); setDiscount(""); setDiscountReason(""); setPayments([{ method: "Pix", amount: "", receivedAmount: "" }]); setTakeaway(false); } }}><CircleDollarSign/> {finishing ? "Finalizando…" : "Finalizar venda"}</button><small className="shortcut-hint">Atalho: pressione <kbd>F8</kbd> para finalizar</small></div></aside>
    {pickerProduct && <IngredientPicker product={pickerProduct} onClose={() => setPickerProduct(null)} onConfirm={(unitPrice, selectedOptions, optionSelections) => { addWithOptions(pickerProduct, unitPrice, selectedOptions, optionSelections); setPickerProduct(null); }} />}
  </div>;
}

type SummarySale = { id: string; channel: string; table: number | null; tabName?: string; payment: string; marketplace?: boolean; total: number; refunded?: number; status?: string; completedAt: string; items: { productName: string; quantity: number; unitPrice: number }[] };
type SummaryData = { revenueToday: number; salesCountToday: number; averageTicket: number; ongoingOrders: number; pendingFloorPayments: PendingFloorPayment[]; recentSales: SummarySale[]; ranking: { productName: string; quantity: number }[] };

function Summary({ establishmentId, establishmentName, printerDriver, printTemplate, canReprint, canCancelSales, canRefundSales, onToast }: { establishmentId: string; establishmentName: string; printerDriver: string; printTemplate: { headerText: string | null; footerText: string | null; showDocument: boolean; paperWidth: number; establishmentDocument: string | null }; canReprint: boolean; canCancelSales: boolean; canRefundSales: boolean; onToast: (message: string) => void }) {
  const computerPrint = useContext(ComputerPrint);
  const [data, setData] = useState<SummaryData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [cancelTarget, setCancelTarget] = useState<SummarySale | null>(null);
  const [reason, setReason] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState("");
  const [refundTarget, setRefundTarget] = useState<SummarySale | null>(null);
  const [refundAmount, setRefundAmount] = useState(""); const [refundReason, setRefundReason] = useState(""); const [refundMethod, setRefundMethod] = useState("Pix"); const [restoreStock, setRestoreStock] = useState(false); const [refunding, setRefunding] = useState(false);

  const load = async () => { setLoading(true); setError(""); try { const response = await fetch("/api/operations/summary", { cache: "no-store" }); const json = await response.json().catch(() => ({})); if (!response.ok) throw new Error(json.error ?? "Não foi possível carregar o resumo."); setData(json); } catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível carregar o resumo."); } finally { setLoading(false); } };
  useEffect(() => { queueMicrotask(() => { void load(); }); }, [establishmentId]);

  const reprintSale = async (sale: SummarySale) => {
    try {
      const response = await fetch("/api/operations/prints", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ entityType: "Sale", entityId: sale.id, reason: "Reimpressão do comprovante de venda" }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error ?? "Não foi possível registrar a reimpressão.");
      printReceipt({ establishmentName, items: sale.items.map(item => ({ name: item.productName, quantity: item.quantity, unitPrice: item.unitPrice })), total: sale.total, payment: sale.payment, channel: sale.channel === "POS" ? "POS" : "FLOOR", table: sale.table ?? undefined, tabName: sale.tabName }, printTemplate, computerPrint);
      onToast("Reimpressão registrada no histórico");
    } catch (cause) { onToast(cause instanceof Error ? cause.message : "Não foi possível reimprimir."); }
  };

  const confirmCancel = async () => {
    if (!cancelTarget || reason.trim().length < 3) return;
    setCancelling(true); setCancelError("");
    try {
      const response = await fetch("/api/operations/sales", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "CANCEL", saleId: cancelTarget.id, reason: reason.trim(), idempotencyKey: crypto.randomUUID() }) });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(json.error ?? "Não foi possível cancelar a venda.");
      setCancelTarget(null); setReason(""); onToast("Venda cancelada e estoque estornado"); await load();
    } catch (cause) { setCancelError(cause instanceof Error ? cause.message : "Não foi possível cancelar a venda."); } finally { setCancelling(false); }
  };

  const confirmRefund = async () => {
    if (!refundTarget) return; const amount = Number(refundAmount.replace(",", ".")); if (!Number.isFinite(amount) || amount <= 0 || refundReason.trim().length < 3) return;
    setRefunding(true); setCancelError("");
    try { const response = await fetch("/api/operations/sales", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "REFUND", saleId: refundTarget.id, amount, payments: [{ method: refundMethod, amount }], restoreStock, reason: refundReason.trim(), idempotencyKey: crypto.randomUUID() }) }); const json = await response.json().catch(() => ({})); if (!response.ok) throw new Error(json.error ?? "Não foi possível registrar o reembolso."); setRefundTarget(null); onToast("Reembolso registrado no caixa atual"); await load(); }
    catch (cause) { setCancelError(cause instanceof Error ? cause.message : "Não foi possível registrar o reembolso."); } finally { setRefunding(false); }
  };

  if (loading) return <div className="page-content"><div className="empty"><span>Carregando resumo…</span></div></div>;
  if (error) return <div className="page-content"><div className="auth-error">{error}</div></div>;
  if (!data) return null;

  return <div className="page-content"><div className="hero-row"><div><span className="section-kicker">Pulso do negócio</span><p>Uma visão clara do desempenho de hoje.</p></div><button className="date-button">Hoje, {new Date().toLocaleDateString("pt-BR")}</button></div><div className="metric-grid"><MetricCard label="Vendas do dia" value={money(data.revenueToday)} note={`${data.salesCountToday} vendas finalizadas`} icon={<CircleDollarSign/>}/><MetricCard label="Pedidos em andamento" value={data.ongoingOrders.toString()} note="no salão, cozinha e delivery" icon={<ChefHat/>}/><MetricCard label="Ticket médio" value={money(data.averageTicket)} note="por venda finalizada" icon={<BarChart3/>}/></div><FloorPendingPayments entries={data.pendingFloorPayments ?? []} /><div className="summary-grid"><section className="panel"><h2>Vendas recentes</h2>{data.recentSales.length === 0 ? <div className="empty small"><CircleDollarSign/><b>Nenhuma venda ainda</b><span>Finalize uma venda para vê-la aqui.</span></div> : data.recentSales.map(sale => <div className="sale-row" key={sale.id}><div className="sale-icon">{sale.channel === "POS" ? <ShoppingBag/> : <UtensilsCrossed/>}</div><div><b>{sale.channel === "POS" ? "Venda rápida" : sale.channel === "DELIVERY" ? "Delivery" : sale.table ? `Mesa ${sale.table.toString().padStart(2, "0")}${sale.tabName ? ` · ${sale.tabName}` : ""}` : "Salão"}</b><span>{new Date(sale.completedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} • {sale.payment} • {sale.channel}</span></div><strong>{money(sale.total - (sale.refunded ?? 0))}</strong>{canRefundSales && !sale.marketplace && sale.status !== "REFUNDED" && <button className="sale-cancel" title="Reembolsar venda" onClick={() => { setRefundTarget(sale); setRefundAmount((sale.total - (sale.refunded ?? 0)).toFixed(2)); setRefundReason(""); setRestoreStock(false); setCancelError(""); }}><CircleDollarSign/></button>}{canCancelSales && !sale.marketplace && !sale.refunded && <button className="sale-cancel" title="Cancelar venda" onClick={() => { setCancelTarget(sale); setReason(""); setCancelError(""); }}><X/></button>}</div>)}</section><section className="panel"><h2>Mais pedidos</h2>{data.ranking.length === 0 ? <div className="empty small"><BarChart3/><b>Sem vendas suficientes</b><span>O ranking aparece após as primeiras vendas do dia.</span></div> : data.ranking.map((item, index) => <div className="rank" key={item.productName}><em>{index + 1}</em><span className="food"><UtensilsCrossed/></span><div><b>{item.productName}</b><span>{item.quantity} vendidos</span></div></div>)}</section></div>
    {canReprint && printerDriver === "browser_print" && data.recentSales.length > 0 && <section className="panel reprint-panel"><div><span className="section-kicker">Impressão</span><h2>Reimprimir comprovante</h2><p>A solicitação fica registrada no histórico do sistema.</p></div><div className="reprint-actions">{data.recentSales.filter(sale => !sale.marketplace).slice(0, 5).map(sale => <button className="secondary" key={sale.id} onClick={() => void reprintSale(sale)}><Printer/> {sale.channel === "POS" ? "Venda rápida" : sale.channel === "DELIVERY" ? "Delivery" : sale.table ? `Mesa ${sale.table}` : "Salão"} · {new Date(sale.completedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</button>)}</div></section>}
    {refundTarget && <div className="modal-bg"><div className="modal"><button className="modal-close" onClick={() => setRefundTarget(null)}><X/></button><span className="modal-icon"><CircleDollarSign/></span><h2>Registrar reembolso</h2><p>O lançamento sairá do caixa aberto agora, mesmo que a venda pertença a um caixa anterior.</p><label>Valor<input inputMode="decimal" value={refundAmount} onChange={event => setRefundAmount(event.target.value)} /></label><label>Forma de devolução<select value={refundMethod} onChange={event => setRefundMethod(event.target.value)}><option>Pix</option><option>Cartão de crédito</option><option>Cartão de débito</option><option>Dinheiro</option></select></label><ReasonSelect category="REFUND" value={refundReason} onChange={setRefundReason} placeholder="Ex.: cliente insatisfeito" /><label className="check-line"><input type="checkbox" checked={restoreStock} onChange={event => setRestoreStock(event.target.checked)} />Repor estoque (somente no reembolso total)</label>{cancelError && <div className="auth-error">{cancelError}</div>}<button className="primary wide" disabled={refunding || refundReason.trim().length < 3} onClick={() => void confirmRefund()}>{refunding ? "Registrando…" : "Confirmar reembolso"}</button></div></div>}
    {cancelTarget && <div className="modal-bg"><div className="modal">
      <button className="modal-close" onClick={() => setCancelTarget(null)}><X/></button>
      <span className="modal-icon"><CircleDollarSign/></span>
      <h2>Cancelar venda</h2>
      <p>Confirme o cancelamento de <b>{money(cancelTarget.total)}</b>. O estoque consumido será estornado.</p>
      <ReasonSelect category="SALE_CANCEL" value={reason} onChange={setReason} autoFocus placeholder="Ex.: pedido em duplicidade" />
      {cancelError && <div className="auth-error">{cancelError}</div>}
      <button className="primary wide" disabled={cancelling || reason.trim().length < 3} onClick={confirmCancel}>{cancelling ? "Cancelando…" : "Confirmar cancelamento"}</button>
    </div></div>}
  </div>;
}
function MobileNav({ canAccessCash, canViewFinance, view, setView, canSellPos, canOperateFloor, canOperateDelivery, canDeliverOrders, canViewFinanceSummary, canManageEstablishments }: { canAccessCash: boolean; canViewFinance: boolean; view: View; setView: (v: View) => void; canSellPos: boolean; canOperateFloor: boolean; canOperateDelivery: boolean; canDeliverOrders: boolean; canViewFinanceSummary: boolean; canManageEstablishments: boolean }) { return <nav className="mobile-nav" aria-label="Navegação principal">{canAccessCash && <button className={view === "caixa" ? "active" : ""} onClick={() => setView("caixa")}><CircleDollarSign/>Caixa</button>}{canViewFinance && <button className={view === "finance" ? "active" : ""} onClick={() => setView("finance")}><CircleDollarSign/>Financeiro</button>}{canSellPos && <button className={view === "pdv" ? "active" : ""} onClick={() => setView("pdv")}><ShoppingBag/>PDV</button>}{canOperateFloor && <button className={view === "salão" ? "active" : ""} onClick={() => setView("salão")}><LayoutGrid/>Salão</button>}{canOperateFloor && <button className={view === "cozinha" ? "active" : ""} onClick={() => setView("cozinha")}><ChefHat/>Cozinha</button>}{canOperateDelivery && <button className={view === "delivery" ? "active" : ""} onClick={() => setView("delivery")}><Bike/>Delivery</button>}{canDeliverOrders && <button className={view === "entregas" ? "active" : ""} onClick={() => setView("entregas")}><Navigation/>Entregas</button>}{canViewFinanceSummary && <button className={view === "resumo" ? "active" : ""} onClick={() => setView("resumo")}><BarChart3/>Resumo</button>}{canManageEstablishments && <button className={view === "config" ? "active" : ""} onClick={() => setView("config")}><Settings/>Ajustes</button>}</nav>; }
