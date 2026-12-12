"use client";

import { useEffect, useRef, useState } from "react";
import { CircleCheck, LoaderCircle, MapPin, Store, Truck } from "lucide-react";
import type { CartLine } from "@/lib/storefront/cart";
import { addressIsComplete, deliveryFeeLabel, type DeliveryQuote } from "@/lib/storefront/delivery";
import { formatAddressLines, formatCents, type DeliveryAddress } from "@/lib/storefront/model";
import { Dialog, cx } from "./primitives";
import styles from "./storefront.module.css";

export type OpenPublicOrder = { id: string; customerName: string; createdAt: string };
export type CheckoutForm = { name: string; phone: string; fulfillment: "delivery" | "pickup" | "dine_in"; notes: string; paymentMethod: string | null; accountInviteOptIn: boolean; addToOrderId?: string };
export type CheckoutResult = { kind: "live"; orderId: string; feeToConfirm: boolean; addedToOrder?: boolean; canAddLater?: boolean } | { kind: "demo" };

type Totals = { subtotalCents: number; discountCents: number; deliveryFeeCents: number | null; totalCents: number; totalIsFinal: boolean };

const phoneDigits = (value: string) => value.replace(/\D/g, "");

function formatPhone(value: string) {
  const digits = phoneDigits(value).slice(0, 11);
  if (digits.length <= 2) return digits;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
}

export function Checkout({ customer, open, isDemo, lines, totals, pickupTotals, quote, address, pickupSupported, onlineDeliveryEnabled = true, openOrders = [], paymentMethods, establishmentName, onClose, onEditAddress, onSubmit, onFinished, onCreateAccount }: {
  customer?: { name: string; phone: string } | null;
  open: boolean;
  isDemo: boolean;
  lines: CartLine[];
  totals: Totals;
  pickupTotals: Totals;
  quote: DeliveryQuote;
  address: DeliveryAddress | null;
  pickupSupported: boolean;
  onlineDeliveryEnabled?: boolean;
  openOrders?: OpenPublicOrder[];
  paymentMethods: string[] | null;
  establishmentName: string;
  onClose: () => void;
  onEditAddress: () => void;
  onSubmit: (form: CheckoutForm) => Promise<CheckoutResult>;
  onFinished: () => void;
  onCreateAccount: () => void;
}) {
  const [form, setForm] = useState<CheckoutForm>({ name: "", phone: "", fulfillment: "delivery", notes: "", paymentMethod: null, accountInviteOptIn: false });
  const [selectedOrderId, setSelectedOrderId] = useState("");
  useEffect(() => { if (selectedOrderId && !openOrders.some(order => order.id === selectedOrderId)) queueMicrotask(() => setSelectedOrderId("")); }, [openOrders, selectedOrderId]);
  useEffect(() => { if (customer) queueMicrotask(() => setForm(current => ({ ...current, name: customer.name, phone: formatPhone(customer.phone.replace(/^55/, "")) }))); }, [customer]);
  const [submitted, setSubmitted] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<CheckoutResult | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const close = () => {
    if (sending) return;
    if (result) { setResult(null); setSubmitted(false); setForm(current => ({ ...current, notes: "" })); onFinished(); }
    setError("");
    onClose();
  };

  const fulfillment = !onlineDeliveryEnabled && form.fulfillment === "delivery" ? "pickup" : form.fulfillment;
  const delivery = fulfillment === "delivery";
  const shownTotals = delivery ? totals : pickupTotals;
  const problems = {
    name: form.name.trim().length < 2,
    phone: phoneDigits(form.phone).length < 10,
    address: delivery && !addressIsComplete(address),
    area: delivery && (quote.status === "uncovered" || quote.status === "pending"),
    payment: !selectedOrderId && paymentMethods !== null && !form.paymentMethod,
  };
  const valid = lines.length > 0 && !Object.values(problems).some(Boolean);
  const missing = [problems.name && "nome", problems.phone && "WhatsApp com DDD", problems.address && "endereço", problems.area && "região de entrega", problems.payment && "forma de pagamento"].filter(Boolean);
  const show = (key: keyof typeof problems) => submitted && problems[key];
  const addressLines = address ? formatAddressLines(address) : null;
  const feeLabel = deliveryFeeLabel(quote);

  const submit = async () => {
    setSubmitted(true);
    setError("");
    if (!valid) {
      requestAnimationFrame(() => {
        const first = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-checkout-invalid="true"]');
        first?.scrollIntoView({ block: "center", behavior: "smooth" });
        first?.focus({ preventScroll: true });
      });
      return;
    }
    if (sending) return;
    setSending(true);
    try {
      setResult(await onSubmit({ ...form, fulfillment: selectedOrderId ? "dine_in" : fulfillment, addToOrderId: selectedOrderId || undefined, name: form.name.trim(), notes: form.notes.trim() }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível enviar o pedido.");
    } finally {
      setSending(false);
    }
  };

  if (result) return <Dialog open={open} onClose={close} title={result.kind === "demo" ? "Demonstração concluída" : "Pedido recebido!"} size="sm" footer={<button type="button" className={styles.primaryButton} onClick={close}>Voltar ao cardápio</button>}>
    <div className={styles.success}>
      <CircleCheck aria-hidden />
      {result.kind === "demo"
        ? <p>Este foi um pedido de demonstração. <b>Nenhum pedido foi enviado ao estabelecimento e nada foi cobrado.</b></p>
        : <p>{result.addedToOrder ? "Os novos itens foram enviados para a cozinha na comanda" : `${establishmentName} recebeu seu pedido`} <b>nº {result.orderId.slice(-6).toUpperCase()}</b>. {result.addedToOrder ? "O pagamento permanece na comanda aberta." : `A equipe vai confirmar o pedido${result.feeToConfirm ? " e a taxa de entrega" : ""} pelo telefone informado.`}</p>}
      {result.kind === "live" && result.canAddLater && <p>Enquanto a comanda estiver aberta e sem pagamento, você pode escolher esta comanda ao enviar novos itens neste aparelho.</p>}
      {!isDemo && !customer && <section className={styles.successAccountPrompt}>
        <b>Acompanhe seus próximos pedidos por uma conta</b>
        <p>Crie sua conta agora para entrar mais rápido e participar dos futuros programas desta loja.</p>
        <button type="button" className={styles.secondaryButton} onClick={onCreateAccount}>Criar minha conta</button>
      </section>}
    </div>
  </Dialog>;

  return <Dialog open={open} onClose={close} title="Finalizar pedido" description={isDemo ? "Ambiente de demonstração — nenhum pedido real é enviado." : establishmentName} size="lg" variant="sheet"
    footer={<>
      <div className={styles.checkoutTotal}><small>{selectedOrderId ? "Novos itens" : shownTotals.totalIsFinal ? "Total" : "Total sem entrega"}</small><b>{formatCents(shownTotals.totalCents)}</b></div>
      <div className={styles.checkoutSubmit}>
        {submitted && !valid && <p className={styles.checkoutValidation} role="alert">Para enviar, confira: {missing.join(", ")}.</p>}
        {error && <p className={styles.checkoutValidation} role="alert">{error}</p>}
        <button type="button" className={styles.primaryButton} onClick={() => void submit()} disabled={sending || lines.length === 0} aria-busy={sending}>
          {sending ? <><LoaderCircle aria-hidden className={styles.spin} />Enviando…</> : isDemo ? "Concluir demonstração" : "Enviar pedido"}
        </button>
      </div>
    </>}>
    <form ref={formRef} className={styles.checkout} noValidate onSubmit={event => { event.preventDefault(); void submit(); }}>
      <section className={styles.checkoutStep} aria-labelledby="checkout-identificacao">
        <h3 id="checkout-identificacao"><span aria-hidden>1</span>Identificação</h3>
        <div className={styles.formGrid}>
          <label className={styles.field}><span>Nome</span>
            <input value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} readOnly={Boolean(selectedOrderId)} autoComplete="name" maxLength={100} aria-invalid={show("name")} required />
            {show("name") && <small className={styles.fieldError}>Informe seu nome.</small>}
          </label>
          <label className={styles.field}><span>Telefone (WhatsApp)</span>
            <input value={form.phone} onChange={event => setForm({ ...form, phone: formatPhone(event.target.value) })} type="tel" inputMode="tel" autoComplete="tel-national" placeholder="(00) 00000-0000" aria-invalid={show("phone")} required />
            {show("phone") && <small className={styles.fieldError}>Informe um telefone com DDD.</small>}
          </label>
        </div>
        <p className={styles.formNote}>Usamos nome e telefone somente para preparar, entregar e confirmar este pedido.</p>
        {!selectedOrderId && !customer && !isDemo && <label className={styles.checkoutInvite}>
          <input type="checkbox" checked={form.accountInviteOptIn} onChange={event => setForm({ ...form, accountInviteOptIn: event.target.checked })} />
          <span>Quero receber no WhatsApp um convite para criar conta e participar de futuros programas desta loja.</span>
        </label>}
      </section>

      <section className={styles.checkoutStep} aria-labelledby="checkout-entrega">
        <h3 id="checkout-entrega"><span aria-hidden>2</span>{pickupSupported ? "Como deseja receber?" : "Entrega"}</h3>
        {openOrders.length > 0 && <label className={styles.field}><span>Comanda aberta neste aparelho</span><select value={selectedOrderId} onChange={event => { const id = event.target.value; setSelectedOrderId(id); const order = openOrders.find(item => item.id === id); if (order) setForm(current => ({ ...current, name: order.customerName, fulfillment: "dine_in" })); }}><option value="">Criar novo pedido</option>{openOrders.map(order => <option key={order.id} value={order.id}>{order.customerName} · Comanda {order.id.slice(-6).toUpperCase()}</option>)}</select></label>}
        {selectedOrderId && <p className={styles.formNote}>Informe o mesmo telefone do pedido original. Os novos itens serão somados à comanda; o pagamento continua na loja.</p>}
        {!onlineDeliveryEnabled && <p className={styles.formNote}>Entregas pausadas. Estamos aceitando retirada e consumo no local.</p>}
        {!selectedOrderId && pickupSupported && <div className={styles.segmented} role="radiogroup" aria-label="Como receber">
          {onlineDeliveryEnabled && <label className={cx(delivery && styles.segmentedActive)}><input type="radio" name="recebimento" checked={delivery} onChange={() => setForm({ ...form, fulfillment: "delivery" })} /><Truck aria-hidden />Entrega</label>}
          <label className={cx(fulfillment === "pickup" && styles.segmentedActive)}><input type="radio" name="recebimento" checked={fulfillment === "pickup"} onChange={() => setForm({ ...form, fulfillment: "pickup" })} /><Store aria-hidden />Retirar no local</label>
          <label className={cx(fulfillment === "dine_in" && styles.segmentedActive)}><input type="radio" name="recebimento" checked={fulfillment === "dine_in"} onChange={() => setForm({ ...form, fulfillment: "dine_in" })} /><Store aria-hidden />Consumir na loja</label>
        </div>}
        {selectedOrderId ? null : delivery ? <div className={cx(styles.addressCard, styles.addressCardAction, (show("address") || show("area")) && styles.addressCardError)}>
          <MapPin aria-hidden />
          <span>{addressLines ? <><b>{addressLines.first}</b><small>{addressLines.second}</small></> : <b>Nenhum endereço informado</b>}
            <small>Taxa de entrega: {feeLabel ?? formatCents(quote.status === "known" ? quote.feeCents : 0)}</small></span>
          <button type="button" className={styles.linkButton} onClick={onEditAddress}>{address ? "Trocar" : "Informar"}</button>
        </div> : <p className={styles.formNote}>{fulfillment === "dine_in" ? `Pedido para consumir em ${establishmentName}. Sem taxa de entrega.` : `Retire no balcão de ${establishmentName}. Sem taxa de entrega.`}</p>}
        {show("address") && <p className={styles.fieldError} role="alert">Informe o endereço de entrega.</p>}
        {!problems.address && show("area") && <p className={styles.fieldError} role="alert">{quote.status === "uncovered" ? "Ainda não entregamos neste endereço." : "Escolha a região de entrega no endereço."}</p>}
        <label className={styles.field}><span>Observações <small>(opcional)</small></span>
          <textarea value={form.notes} onChange={event => setForm({ ...form, notes: event.target.value })} maxLength={300} rows={2} placeholder="Ex.: sem cebola, interfone quebrado" />
        </label>
      </section>

      <section className={styles.checkoutStep} aria-labelledby="checkout-pagamento">
        <h3 id="checkout-pagamento"><span aria-hidden>3</span>Pagamento</h3>
        {selectedOrderId ? <p className={styles.formNote}>Os novos itens serão cobrados junto com a comanda aberta, no estabelecimento.</p> : paymentMethods ? <>
          <div className={styles.paymentOptions} role="radiogroup" aria-label="Forma de pagamento" data-checkout-invalid={show("payment") || undefined} tabIndex={show("payment") ? -1 : undefined}>
            {paymentMethods.map(method => <label key={method} className={cx(styles.choice, styles.choiceBox, form.paymentMethod === method && styles.choiceBoxActive)}>
              <input type="radio" name="pagamento" checked={form.paymentMethod === method} onChange={() => setForm({ ...form, paymentMethod: method })} />{method}
            </label>)}
          </div>
          {show("payment") && <p className={styles.fieldError} role="alert">Escolha a forma de pagamento.</p>}
          {isDemo && <p className={styles.formNote}>Demonstração: nenhum dado de cartão é solicitado ou armazenado.</p>}
        </> : <p className={styles.formNote}>O pagamento é combinado com o estabelecimento na confirmação do pedido. Nenhum pagamento é feito por esta página.</p>}
      </section>

      <section className={styles.checkoutStep} aria-labelledby="checkout-revisao">
        <h3 id="checkout-revisao"><span aria-hidden>4</span>Revisão</h3>
        <ul className={styles.reviewList}>
          {lines.map(line => <li key={line.lineId}><span>{line.quantity}x {line.name}{line.optionLabels.length > 0 && <small>{line.optionLabels.join(", ")}</small>}</span><b>{formatCents(line.unitPriceCents * line.quantity)}</b></li>)}
        </ul>
        <dl className={styles.totals}>
          <div><dt>Subtotal</dt><dd>{formatCents(shownTotals.subtotalCents)}</dd></div>
          {shownTotals.discountCents > 0 && <div className={styles.discountRow}><dt>Desconto</dt><dd>− {formatCents(shownTotals.discountCents)}</dd></div>}
          {delivery && <div><dt>Taxa de entrega</dt><dd className={cx(feeLabel !== null && styles.pendingValue)}>{feeLabel ?? formatCents(shownTotals.deliveryFeeCents ?? 0)}</dd></div>}
          <div className={styles.totalRow}><dt>{selectedOrderId ? "Novos itens" : shownTotals.totalIsFinal ? "Total" : "Total sem entrega"}</dt><dd>{formatCents(shownTotals.totalCents)}</dd></div>
        </dl>
        {!isDemo && <p className={styles.formNote}>Preços e taxa são conferidos pelo estabelecimento ao registrar o pedido.</p>}
      </section>
    </form>
  </Dialog>;
}
