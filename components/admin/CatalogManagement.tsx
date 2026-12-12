import { useCallback, useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Check, ChevronDown, ImagePlus, ListOrdered, MapPin, PackagePlus, Plus, Save, Search, Trash2, UtensilsCrossed, X } from "lucide-react";
import { moveItem } from "@/lib/category-order";
import { compareAtPriceError } from "@/lib/catalog-validation";
import { compressImageFile } from "@/lib/image-compression";

type Channel = "POS" | "FLOOR" | "ONLINE" | "DELIVERY";
type CatalogProduct = { id: string; name: string; categoryId?: string | null; category: string; description: string | null; price: number; compareAtPrice: number | null; vegetarian: boolean; channels: Channel[]; active: boolean; imageUrl: string | null; isCombo: boolean };
type CategoryItem = { id: string; name: string; productCount: number };

const parseMoney = (value: string) => Number(value.replace(/\./g, "").replace(",", "."));
const formatMoney = (value: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
type IngredientOption = { id: string; name: string; priceDelta: number; active: boolean };
type CatalogAdditional = IngredientOption & { productId: string; productName: string; groupId: string };
type IngredientGroup = { id: string; productId: string; name: string; minSelections: number; maxSelections: number; active: boolean; options: IngredientOption[] };
type ComboOption = { id: string; productId: string; productName: string; priceDelta: number; active: boolean };
type ComboGroup = { id: string; productId: string; name: string; minSelections: number; maxSelections: number; active: boolean; options: ComboOption[] };

const channels: { id: Channel; label: string }[] = [
  { id: "POS", label: "PDV" },
  { id: "FLOOR", label: "Salão" },
  { id: "ONLINE", label: "Online" },
  { id: "DELIVERY", label: "Delivery" },
];

export function CatalogManagement({ establishmentId, establishmentName }: { establishmentId: string; establishmentName: string }) {
  const [products, setProducts] = useState<CatalogProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [newCategory, setNewCategory] = useState("");
  const [categorySaving, setCategorySaving] = useState(false);
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [selectedChannels, setSelectedChannels] = useState<Channel[]>(["POS", "FLOOR"]);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [isCombo, setIsCombo] = useState(false);
  const [vegetarian, setVegetarian] = useState(false);
  const [compareAt, setCompareAt] = useState("");
  const [productQuery, setProductQuery] = useState("");
  const [productCategory, setProductCategory] = useState("");
  const [productChannel, setProductChannel] = useState<Channel | "">("");
  const [catalogView, setCatalogView] = useState<"products" | "additionals">("products");

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const [response, categoryResponse] = await Promise.all([fetch("/api/admin/catalog", { cache: "no-store" }), fetch("/api/admin/categories", { cache: "no-store" })]);
      const categoryData = await categoryResponse.json().catch(() => ({}));
      if (!categoryResponse.ok) throw new Error(categoryData.error ?? "Não foi possível carregar as categorias.");
      setCategories(categoryData.categories);
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "Não foi possível carregar o cardápio.");
      setProducts(data.products);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível carregar o cardápio.");
    } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    void establishmentId;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [establishmentId, load]);

  const toggleChannel = (channel: Channel) => setSelectedChannels(current => current.includes(channel) ? current.filter(item => item !== channel) : [...current, channel]);
  const numericPrice = parseMoney(price);
  const numericCompareAt = compareAt.trim() ? parseMoney(compareAt) : null;
  const compareError = Number.isFinite(numericPrice) ? compareAtPriceError(numericPrice, numericCompareAt) : null;
  const canCreate = !compareError && name.trim().length >= 2 && categories.some(item => item.id === category) && Number.isFinite(numericPrice) && numericPrice >= 0 && selectedChannels.length > 0;
  const normalizedQuery = productQuery.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");
  const visibleProducts = products.filter(product =>
    (!productCategory || product.category === productCategory) &&
    (!productChannel || product.channels.includes(productChannel)) &&
    (!normalizedQuery || [product.name, product.category, product.description ?? ""].some(value => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR").includes(normalizedQuery)))
  );

  const create = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canCreate || saving) return;
    setSaving(true); setError("");
    try {
      const response = await fetch("/api/admin/catalog", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: name.trim(), categoryId: category, description: description.trim() || undefined, price: numericPrice, channels: selectedChannels, imageUrl: imageUrl ?? undefined, isCombo, vegetarian, compareAtPrice: numericCompareAt }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "Não foi possível cadastrar o produto.");
      setName(""); setCategory(""); setDescription(""); setPrice(""); setSelectedChannels(["POS", "FLOOR"]); setImageUrl(null); setIsCombo(false); setVegetarian(false); setCompareAt("");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível cadastrar o produto.");
    } finally { setSaving(false); }
  };

  const createCategory = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (categorySaving || newCategory.trim().length < 2) return;
    setCategorySaving(true); setError("");
    try {
      const response = await fetch("/api/admin/categories", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: newCategory.trim() }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "Não foi possível cadastrar a categoria.");
      setCategories(current => [...current, data.category]); setCategory(data.category.id); setNewCategory("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Falha ao cadastrar categoria."); }
    finally { setCategorySaving(false); }
  };
  return <div className="catalog-admin">
    <section className="panel settings-shell catalog-intro">
      <div className="settings-shell-header">
        <div><span className="section-kicker">Oferta por unidade</span><h2>Cardápio</h2><span className="active-unit-label"><MapPin />{establishmentName}</span></div>
        <div className="settings-summary" aria-label={`${products.length} produtos cadastrados`}><span><i /> Nesta unidade</span><strong>{products.length}</strong></div>
      </div>
      <details className="catalog-create-details"><summary>Cadastrar produto ou categoria</summary>
      <form className="catalog-create-form" onSubmit={createCategory}>
        <label className="field"><span>Nova categoria</span><input value={newCategory} onChange={event => setNewCategory(event.target.value)} minLength={2} maxLength={80} placeholder="Ex.: Pastéis especiais" /></label>
        <button type="submit" className="secondary" disabled={categorySaving || newCategory.trim().length < 2}><Plus />{categorySaving ? "Cadastrando…" : "Cadastrar categoria"}</button>
      </form>
      <form className="catalog-create-form" onSubmit={create}>
        <label className="field"><span>Produto</span><input value={name} onChange={event => setName(event.target.value)} placeholder="Ex.: Cachorro-quente simples" /></label>
        <label className="field"><span>Categoria</span><select aria-label="Categoria" value={category} onChange={event => setCategory(event.target.value)} required><option value="">Selecione uma categoria</option>{categories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label className="field catalog-description-field"><span>Descrição <small>(opcional)</small></span><textarea value={description} onChange={event => setDescription(event.target.value)} maxLength={500} placeholder="Ex.: Pão brioche, carnes, cheddar e bacon." rows={2} /></label>
        <label className="field"><span>Preço</span><div className="money-input"><span>R$</span><input inputMode="decimal" value={price} onChange={event => setPrice(event.target.value)} placeholder="0,00" /></div></label>
        <label className="field"><span>Preço anterior <small>(opcional, “de”)</small></span><div className="money-input"><span>R$</span><input inputMode="decimal" value={compareAt} onChange={event => setCompareAt(event.target.value)} placeholder="0,00" aria-invalid={Boolean(compareError)} /></div>{compareError && <small className="field-error">{compareError}</small>}</label>
        <fieldset className="channel-field"><legend>Canais de venda</legend><div className="channel-options">{channels.map(channel => <button type="button" key={channel.id} className={selectedChannels.includes(channel.id) ? "active" : ""} onClick={() => toggleChannel(channel.id)}>{selectedChannels.includes(channel.id) && <Check />}{channel.label}</button>)}</div></fieldset>
        <label className="check-line catalog-combo-toggle"><input type="checkbox" checked={isCombo} onChange={event => setIsCombo(event.target.checked)} /><span><strong>Produto combo</strong><small>Permite escolher itens do cardápio na montagem.</small></span></label>
        <label className="check-line catalog-combo-toggle"><input type="checkbox" checked={vegetarian} onChange={event => setVegetarian(event.target.checked)} /><span><strong>Vegetariano</strong><small>Aparece no filtro “Vegetariano” do pedido online.</small></span></label>
        <ProductImageField imageUrl={imageUrl} onChange={setImageUrl} />
        <button className="primary catalog-add" disabled={!canCreate || saving}><PackagePlus />{saving ? "Incluindo…" : "Incluir produto"}</button>
      </form>
      </details>
    </section>

    {error && <div className="auth-error" role="alert">{error}</div>}
    {loading ? <div className="empty"><span>Carregando cardápio…</span></div> : null}
    {!loading && products.length === 0 ? <div className="big-empty"><PackagePlus /><h2>Cardápio vazio</h2><p>Cadastre o primeiro produto vendido nesta operação.</p></div> : null}
    {!loading && products.length > 0 ? <div className="catalog-view-tabs" role="tablist" aria-label="Seções do cardápio"><button type="button" role="tab" aria-selected={catalogView === "products"} className={catalogView === "products" ? "active" : ""} onClick={() => setCatalogView("products")}>Produtos</button><button type="button" role="tab" aria-selected={catalogView === "additionals"} className={catalogView === "additionals" ? "active" : ""} onClick={() => setCatalogView("additionals")}>Adicionais</button></div> : null}
    {!loading && products.length > 0 && catalogView === "products" ? <>
      <section className="catalog-section-heading"><div><span className="section-kicker">Itens cadastrados</span><h2>Produtos do cardápio</h2></div><span>{products.length} produtos</span></section>
      <section className="catalog-list-filters" aria-label="Pesquisar e filtrar produtos">
        <label className="field catalog-list-search"><span>Pesquisar produtos</span><div className="catalog-search-input"><Search size={18} /><input type="search" value={productQuery} onChange={event => setProductQuery(event.target.value)} placeholder="Nome, descrição ou categoria" /></div></label>
        <label className="field"><span>Categoria</span><select value={productCategory} onChange={event => setProductCategory(event.target.value)}><option value="">Todas as categorias</option>{[...new Set(products.map(product => product.category))].sort((a, b) => a.localeCompare(b, "pt-BR")).map(item => <option key={item} value={item}>{item}</option>)}</select></label>
        <label className="field"><span>Canal</span><select value={productChannel} onChange={event => setProductChannel(event.target.value as Channel | "")}><option value="">Todos os canais</option>{channels.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
        <span className="catalog-filter-count" role="status">{visibleProducts.length} de {products.length} produtos</span>
      </section>
      {visibleProducts.length ? <section className="catalog-list">{visibleProducts.map(product => <CatalogRow key={product.id} product={product} categories={categories} onSaved={load} />)}</section> : <div className="big-empty"><Search /><h2>Nenhum produto encontrado</h2><p>Altere a pesquisa ou os filtros para ver outros produtos.</p><button type="button" className="secondary" onClick={() => { setProductQuery(""); setProductCategory(""); setProductChannel(""); }}>Limpar filtros</button></div>}
    </> : null}
    {!loading && products.length > 0 && catalogView === "additionals" ? <AdditionalCatalog products={products} /> : null}
    {!loading && products.length > 0 && catalogView === "products" ? <CategoryOrderPanel key={categories.map(item => item.id).join("|")} /> : null}
  </div>;
}

function AdditionalCatalog({ products }: { products: CatalogProduct[] }) {
  const [options, setOptions] = useState<CatalogAdditional[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editPrice, setEditPrice] = useState("");
  const [name, setName] = useState("");
  const [price, setPrice] = useState("0,00");
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const loadOptions = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/catalog/additionals", { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "Não foi possível carregar os adicionais.");
      setOptions(data.options);
    } catch (cause) { setMessage(cause instanceof Error ? cause.message : "Não foi possível carregar os adicionais."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadOptions();
  }, [loadOptions]);
  const grouped = new Map<string, CatalogAdditional[]>();
  for (const option of options) {
    const key = `${option.name.trim().toLocaleLowerCase("pt-BR")}\u0000${option.priceDelta}`;
    grouped.set(key, [...(grouped.get(key) ?? []), option]);
  }
  const eligible = products.filter(product => product.active && !product.isCombo);
  const amount = parseMoney(price);
  const valid = name.trim().length > 0 && Number.isFinite(amount) && amount >= 0 && selected.length > 0;
  const save = async () => {
    if (!valid || busy) return;
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/admin/catalog/additionals", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: name.trim(), priceDelta: amount, productIds: selected }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "Não foi possível cadastrar o adicional.");
      setMessage(`Adicional cadastrado em ${data.count} produto(s).`);
      setName(""); setPrice("0,00"); setSelected([]);
      await loadOptions();
    } catch (cause) { setMessage(cause instanceof Error ? cause.message : "Não foi possível cadastrar o adicional."); }
    finally { setBusy(false); }
  };
  const saveExisting = async (items: CatalogAdditional[]) => {
    const amount = parseMoney(editPrice);
    if (!editName.trim() || !Number.isFinite(amount) || amount < 0 || busy) return;
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/admin/catalog/additionals", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ optionIds: items.map(item => item.id), name: editName.trim(), priceDelta: amount }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "Não foi possível editar o adicional.");
      setEditingKey(null);
      await loadOptions();
      setMessage(`Adicional atualizado em ${data.count} produto(s).`);
    } catch (cause) { setMessage(cause instanceof Error ? cause.message : "Não foi possível editar o adicional."); }
    finally { setBusy(false); }
  };
  return <section className="panel settings-shell ingredient-groups-panel">
    <div className="settings-shell-header"><div><span className="section-kicker">Personalização dos produtos</span><h2>Adicionais</h2><p>Edite nome e preço dos adicionais já criados em todos os produtos onde aparecem.</p></div></div>
    <div className="catalog-additional-list">
      {loading ? <p>Carregando adicionais…</p> : grouped.size === 0 ? <p>Nenhum adicional cadastrado.</p> : [...grouped].sort((a, b) => a[1][0].name.localeCompare(b[1][0].name, "pt-BR")).map(([key, items]) => <div className="catalog-additional-row" key={key}>
        {editingKey === key ? <><label className="field"><span>Nome</span><input value={editName} maxLength={60} onChange={event => setEditName(event.target.value)} /></label><label className="field"><span>Preço</span><div className="money-input compact"><span>R$</span><input inputMode="decimal" value={editPrice} onChange={event => setEditPrice(event.target.value)} /></div></label></> : <div className="catalog-additional-name"><strong>{items[0].name}</strong><span>{formatMoney(items[0].priceDelta)}</span></div>}
        <span className="catalog-additional-products">{items.length} produto(s): {items.map(item => item.productName).join(", ")}</span>
        <div className="catalog-additional-actions">{editingKey === key ? <><button type="button" className="secondary" onClick={() => setEditingKey(null)}>Cancelar</button><button type="button" className="primary" disabled={busy || !editName.trim() || !Number.isFinite(parseMoney(editPrice)) || parseMoney(editPrice) < 0} onClick={() => void saveExisting(items)}>Salvar</button></> : <button type="button" className="secondary" onClick={() => { setEditingKey(key); setEditName(items[0].name); setEditPrice(items[0].priceDelta.toFixed(2).replace(".", ",")); }}>Editar adicional</button>}</div>
      </div>)}
    </div>
    <details className="catalog-additional-create"><summary>Cadastrar novo adicional</summary>
    <p>Cadastre uma vez e escolha os produtos em que ele poderá ser selecionado.</p>
    <div className="ingredient-group-create">
      <label className="field"><span>Nome do adicional</span><input value={name} maxLength={60} onChange={event => setName(event.target.value)} placeholder="Ex.: Catupiry extra" /></label>
      <label className="field"><span>Preço em cada produto</span><div className="money-input compact"><span>R$</span><input inputMode="decimal" value={price} onChange={event => setPrice(event.target.value)} /></div></label>
    </div>
    <fieldset className="channel-field"><legend>Produtos que oferecem este adicional</legend>
      <div className="channel-options"><button type="button" className={selected.length === eligible.length ? "active" : ""} onClick={() => setSelected(selected.length === eligible.length ? [] : eligible.map(product => product.id))}>Selecionar todos</button></div>
      <div className="ingredient-product-picker">{eligible.map(product => <label className="check-line" key={product.id}><input type="checkbox" checked={selected.includes(product.id)} onChange={() => setSelected(current => current.includes(product.id) ? current.filter(id => id !== product.id) : [...current, product.id])} /><span>{product.name} <small>· {product.category}</small></span></label>)}</div>
    </fieldset>
    <button type="button" className="primary" disabled={!valid || busy} onClick={() => void save()}><Plus />{busy ? "Cadastrando…" : "Cadastrar adicional nos produtos selecionados"}</button>
    </details>
    {message && <p role="status">{message}</p>}
  </section>;
}

function CatalogRow({ product, categories, onSaved }: { product: CatalogProduct; categories: CategoryItem[]; onSaved: () => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(product.name);
  const [categoryId, setCategoryId] = useState(product.categoryId ?? categories.find(item => item.name === product.category)?.id ?? "");
  const [saving, setSaving] = useState(false);
  const [groupsOpen, setGroupsOpen] = useState(false);
  const [price, setPrice] = useState(product.price.toFixed(2).replace(".", ","));
  const [description, setDescription] = useState(product.description ?? "");
  const [selectedChannels, setSelectedChannels] = useState<Channel[]>(product.channels);
  const [imageUrl, setImageUrl] = useState<string | null>(product.imageUrl);
  const [compareAt, setCompareAt] = useState(product.compareAtPrice !== null ? product.compareAtPrice.toFixed(2).replace(".", ",") : "");
  const [vegetarian, setVegetarian] = useState(product.vegetarian);
  const [rowError, setRowError] = useState("");
  const toggle = (channel: Channel) => setSelectedChannels(current => current.includes(channel) ? current.filter(item => item !== channel) : [...current, channel]);
  const save = async () => {
    if (name.trim().length < 2) { setRowError("Informe um nome com pelo menos 2 caracteres."); return; }
    const numericPrice = parseMoney(price);
    const numericCompareAt = compareAt.trim() ? parseMoney(compareAt) : null;
    if (!Number.isFinite(numericPrice) || numericPrice < 0) { setRowError("Informe um preço válido."); return; }
    if (selectedChannels.length === 0) { setRowError("Escolha ao menos um canal de venda."); return; }
    const compareError = compareAtPriceError(numericPrice, numericCompareAt);
    if (compareError) { setRowError(compareError); return; }
    setSaving(true); setRowError("");
    try {
      const response = await fetch("/api/admin/catalog", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ productId: product.id, name: name.trim(), categoryId: categoryId || undefined, price: numericPrice, compareAtPrice: numericCompareAt, vegetarian, description: description.trim(), channels: selectedChannels, imageUrl: imageUrl ?? undefined }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) { setRowError(data.error ?? "Não foi possível salvar o produto."); return; }
      setEditing(false); await onSaved();
    } catch { setRowError("Falha ao conectar no servidor."); } finally { setSaving(false); }
  };
  const remove = async () => {
    if (!window.confirm(`Excluir “${product.name}” do cardápio de todas as unidades? O histórico de vendas será mantido.`)) return;
    setSaving(true); setRowError("");
    try {
      const response = await fetch("/api/admin/catalog", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ productId: product.id }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) { setRowError(data.error ?? "Não foi possível excluir o produto."); return; }
      await onSaved();
    } catch { setRowError("Falha ao conectar no servidor."); } finally { setSaving(false); }
  };
  return <article className="catalog-admin-row-wrap">
    <div className="catalog-admin-row">
      <div className="catalog-product-identity">
        <span className="catalog-product-photo">{product.imageUrl ? <img src={product.imageUrl} alt="" /> : <UtensilsCrossed />}</span>
        <div><small>{product.category}{product.isCombo ? " · Combo" : ""}{product.vegetarian ? " · Vegetariano" : ""}</small><strong>{product.name}</strong></div>
      </div>
      <div className="catalog-channel-list">{channels.map(channel => <button type="button" disabled={!editing} key={channel.id} className={selectedChannels.includes(channel.id) ? "active" : ""} onClick={() => toggle(channel.id)}>{channel.label}</button>)}</div>
      <div className="catalog-row-price">{editing ? <div className="money-input compact"><span>R$</span><input inputMode="decimal" value={price} onChange={event => { setPrice(event.target.value); setRowError(""); }} /></div> : <>{product.compareAtPrice !== null && <s className="catalog-compare-price">{formatMoney(product.compareAtPrice)}</s>}<strong>{formatMoney(product.price)}</strong></>}</div>
      <div className="catalog-row-actions">
        {editing ? <><button type="button" className="secondary" onClick={() => { setEditing(false); setName(product.name); setCategoryId(product.categoryId ?? categories.find(item => item.name === product.category)?.id ?? ""); setPrice(product.price.toFixed(2).replace(".", ",")); setDescription(product.description ?? ""); setSelectedChannels(product.channels); setImageUrl(product.imageUrl); setCompareAt(product.compareAtPrice !== null ? product.compareAtPrice.toFixed(2).replace(".", ",") : ""); setVegetarian(product.vegetarian); setRowError(""); }}>Cancelar</button><button type="button" className="primary" disabled={saving || selectedChannels.length === 0} onClick={() => void save()}><Save />Salvar</button></> : <button type="button" className="secondary" onClick={() => setEditing(true)}>Editar produto</button>}
        <button type="button" className="secondary" disabled={saving} onClick={() => void remove()}><Trash2 />Excluir produto</button>
        <button type="button" className="secondary catalog-groups-toggle" onClick={() => setGroupsOpen(current => !current)}><ChevronDown style={{ transform: groupsOpen ? "rotate(180deg)" : undefined }} />{product.isCombo ? "Produtos do combo" : "Grupos de ingrediente"}</button>
      </div>
    </div>
    {rowError && <div className="auth-error" role="alert">{rowError}</div>}
    {editing && <div className="catalog-row-image-edit"><label className="field"><span>Categoria do produto</span><select aria-label="Categoria do produto" value={categoryId} onChange={event => setCategoryId(event.target.value)}><option value="" disabled>Selecione uma categoria</option>{categories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label className="field"><span>Nome do produto</span><input value={name} onChange={event => setName(event.target.value)} minLength={2} maxLength={120} /><small className="field-hint">Vale para todas as unidades.</small></label><label className="field"><span>Preço anterior <small>(opcional, “de”)</small></span><div className="money-input compact"><span>R$</span><input inputMode="decimal" value={compareAt} onChange={event => { setCompareAt(event.target.value); setRowError(""); }} placeholder="Sem promoção" /></div><small className="field-hint">Aparece riscado no pedido online. Deixe vazio para remover.</small></label><label className="check-line catalog-combo-toggle"><input type="checkbox" checked={vegetarian} onChange={event => setVegetarian(event.target.checked)} /><span><strong>Vegetariano</strong><small>Vale para todas as unidades.</small></span></label><label className="field catalog-edit-description"><span>Descrição <small>(opcional)</small></span><textarea value={description} onChange={event => setDescription(event.target.value)} maxLength={500} placeholder="Ingredientes e diferenciais do produto." rows={3} /></label><ProductImageField imageUrl={imageUrl} onChange={setImageUrl} /></div>}
    {groupsOpen && (product.isCombo ? <ComboGroupsPanel productId={product.id} /> : <IngredientGroupsPanel productId={product.id} />)}
  </article>;
}

// Ordem das categorias no cardápio e no pedido online (ADR 0058). Vale para a organização inteira.
function CategoryOrderPanel() {
  const [open, setOpen] = useState(false);
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [saved, setSaved] = useState<string[]>([]);
  const [status, setStatus] = useState<{ state: "idle" | "loading" | "saving" | "saved"; error?: string }>({ state: "idle" });

  const load = useCallback(async () => {
    setStatus({ state: "loading" });
    try {
      const response = await fetch("/api/admin/categories", { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "Não foi possível carregar as categorias.");
      setCategories(data.categories); setSaved(data.categories.map((category: CategoryItem) => category.id)); setStatus({ state: "idle" });
    } catch (cause) { setStatus({ state: "idle", error: cause instanceof Error ? cause.message : "Não foi possível carregar as categorias." }); }
  }, []);

  const toggleOpen = () => { const next = !open; setOpen(next); if (next) void load(); };
  const dirty = categories.map(category => category.id).join("|") !== saved.join("|");
  const move = (index: number, delta: -1 | 1) => { setCategories(current => moveItem(current, index, delta)); setStatus({ state: "idle" }); };

  const save = async () => {
    setStatus({ state: "saving" });
    try {
      const response = await fetch("/api/admin/categories", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ order: categories.map(category => category.id) }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "Não foi possível salvar a ordem.");
      setCategories(data.categories); setSaved(data.categories.map((category: CategoryItem) => category.id)); setStatus({ state: "saved" });
    } catch (cause) { setStatus({ state: "idle", error: cause instanceof Error ? cause.message : "Não foi possível salvar a ordem." }); }
  };

  return <section className="panel category-order-panel">
    <button type="button" className="secondary category-order-toggle" onClick={toggleOpen} aria-expanded={open}><ListOrdered />Ordem das categorias no cardápio<ChevronDown style={{ transform: open ? "rotate(180deg)" : undefined }} /></button>
    {open && <div className="category-order-body">
      <p className="category-order-hint">Define a sequência das categorias no pedido online e no cardápio público, para todas as unidades.</p>
      {status.error && <div className="auth-error" role="alert">{status.error}</div>}
      {status.state === "loading" ? <div className="empty small"><span>Carregando categorias…</span></div> : <ol className="category-order-list">
        {categories.map((category, index) => <li key={category.id}>
          <span className="category-order-position">{index + 1}</span>
          <span className="category-order-name"><strong>{category.name}</strong><small>{category.productCount} {category.productCount === 1 ? "produto" : "produtos"}</small></span>
          <button type="button" className="icon-button" aria-label={`Subir ${category.name}`} disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp /></button>
          <button type="button" className="icon-button" aria-label={`Descer ${category.name}`} disabled={index === categories.length - 1} onClick={() => move(index, 1)}><ArrowDown /></button>
        </li>)}
      </ol>}
      <div className="settings-actions">
        <button type="button" className="primary" disabled={!dirty || status.state === "saving"} onClick={() => void save()}><Save />{status.state === "saving" ? "Salvando…" : "Salvar ordem"}</button>
        {status.state === "saved" && !dirty && <span className="category-order-saved" role="status"><Check />Ordem salva</span>}
      </div>
    </div>}
  </section>;
}

function ProductImageField({ imageUrl, onChange }: { imageUrl: string | null; onChange: (value: string | null) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true); setError("");
    try {
      const compressed = await compressImageFile(file);
      onChange(compressed);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível processar a imagem.");
    } finally { setBusy(false); }
  };
  return <div className="product-image-field">
    <div className="product-image-preview">{imageUrl ? <img src={imageUrl} alt="" /> : <UtensilsCrossed />}</div>
    <div className="product-image-actions">
      <label className="secondary product-image-upload">
        <ImagePlus />{busy ? "Processando…" : imageUrl ? "Trocar foto" : "Adicionar foto"}
        <input type="file" accept="image/*" hidden disabled={busy} onChange={event => void handleFile(event.target.files?.[0])} />
      </label>
      {imageUrl && <button type="button" className="secondary" disabled={busy} onClick={() => onChange(null)}>Remover foto</button>}
    </div>
    {error && <span className="product-image-error">{error}</span>}
  </div>;
}

function IngredientGroupsPanel({ productId }: { productId: string }) {
  const [groups, setGroups] = useState<IngredientGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [min, setMin] = useState("0");
  const [max, setMax] = useState("1");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const response = await fetch(`/api/admin/catalog/groups?productId=${productId}`, { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "Não foi possível carregar os grupos.");
      setGroups(data.groups);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível carregar os grupos."); } finally { setLoading(false); }
  }, [productId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const act = async (body: Record<string, unknown>) => {
    setSaving(true); setError("");
    try {
      const response = await fetch("/api/admin/catalog/groups", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ productId, ...body }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "Não foi possível salvar.");
      await load();
      return true;
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível salvar."); return false; } finally { setSaving(false); }
  };

  const createGroup = async () => {
    const minSelections = Math.max(0, Number(min) || 0); const maxSelections = Math.max(1, Number(max) || 1);
    if (name.trim().length < 2 || maxSelections < minSelections) return;
    const ok = await act({ action: "CREATE_GROUP", name: name.trim(), minSelections, maxSelections });
    if (ok) { setName(""); setMin("0"); setMax("1"); }
  };

  return <div className="ingredient-groups-panel">
    {error && <div className="auth-error">{error}</div>}
    {loading ? <div className="empty small"><span>Carregando grupos…</span></div> : groups.length === 0 ? <p className="ingredient-groups-empty">Nenhum grupo de ingrediente cadastrado. Crie o primeiro, ex.: &quot;Escolha o molho&quot; ou &quot;Adicionais&quot;.</p> : groups.map(group => <IngredientGroupRow key={group.id} group={group} saving={saving} onAct={act} />)}
    <div className="ingredient-group-create">
      <label className="field"><span>Nome do grupo</span><input value={name} onChange={event => setName(event.target.value)} placeholder="Ex.: Molhos" /></label>
      <label className="field compact"><span>Mín.</span><input type="number" min={0} max={20} value={min} onChange={event => setMin(event.target.value)} /></label>
      <label className="field compact"><span>Máx.</span><input type="number" min={1} max={20} value={max} onChange={event => setMax(event.target.value)} /></label>
      <button type="button" className="primary" disabled={saving || name.trim().length < 2} onClick={() => void createGroup()}><Plus />Novo grupo</button>
    </div>
  </div>;
}

function IngredientGroupRow({ group, saving, onAct }: { group: IngredientGroup; saving: boolean; onAct: (body: Record<string, unknown>) => Promise<boolean> }) {
  const [optionName, setOptionName] = useState("");
  const [optionPrice, setOptionPrice] = useState("0,00");
  const [editingOptionId, setEditingOptionId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editPrice, setEditPrice] = useState("");
  const editAmount = parseMoney(editPrice);
  const saveOption = async (option: IngredientOption) => {
    if (!editName.trim() || !Number.isFinite(editAmount) || editAmount < 0 || saving) return;
    const ok = await onAct({ action: "UPDATE_OPTION", groupId: group.id, optionId: option.id, name: editName.trim(), priceDelta: editAmount, active: option.active });
    if (ok) setEditingOptionId(null);
  };
  const addOption = async () => {
    const priceDelta = Number(optionPrice.replace(",", "."));
    if (optionName.trim().length < 1 || !Number.isFinite(priceDelta) || priceDelta < 0) return;
    const ok = await onAct({ action: "CREATE_OPTION", groupId: group.id, name: optionName.trim(), priceDelta });
    if (ok) { setOptionName(""); setOptionPrice("0,00"); }
  };
  return <div className="ingredient-group-row">
    <div className="ingredient-group-head">
      <div><strong>{group.name}</strong><small>{group.minSelections === 0 ? "Opcional" : `Obrigatório · mínimo ${group.minSelections}`} · máximo {group.maxSelections}</small></div>
      <div className="ingredient-group-head-actions">
        <button type="button" className="secondary" disabled={saving} onClick={() => void onAct({ action: "UPDATE_GROUP", groupId: group.id, name: group.name, minSelections: group.minSelections, maxSelections: group.maxSelections, active: !group.active })}>{group.active ? "Desativar" : "Ativar"}</button>
        <button type="button" className="icon-button" aria-label="Remover grupo" disabled={saving} onClick={() => void onAct({ action: "DELETE_GROUP", groupId: group.id })}><Trash2 /></button>
      </div>
    </div>
    <div className="ingredient-option-list">
      {group.options.length === 0 && <span className="ingredient-groups-empty">Nenhuma opção ainda.</span>}
      {group.options.map(option => <div className={`ingredient-option-chip${editingOptionId === option.id ? " editing" : ""}`} key={option.id}>
        {editingOptionId === option.id ? <>
          <input aria-label="Nome do adicional" value={editName} maxLength={60} onChange={event => setEditName(event.target.value)} />
          <div className="money-input compact"><span>R$</span><input aria-label="Preço do adicional" inputMode="decimal" value={editPrice} onChange={event => setEditPrice(event.target.value)} /></div>
          <button type="button" className="secondary" disabled={saving || !editName.trim() || !Number.isFinite(editAmount) || editAmount < 0} onClick={() => void saveOption(option)}>Salvar</button>
          <button type="button" className="secondary" disabled={saving} onClick={() => setEditingOptionId(null)}>Cancelar</button>
        </> : <>
          <span>{option.name}{option.priceDelta > 0 ? ` +${formatMoney(option.priceDelta)}` : ""}</span>
          <button type="button" className="secondary" disabled={saving} onClick={() => { setEditingOptionId(option.id); setEditName(option.name); setEditPrice(option.priceDelta.toFixed(2).replace(".", ",")); }}>Editar</button>
        </>}
        <button type="button" aria-label={option.active ? "Desativar opção" : "Ativar opção"} disabled={saving} onClick={() => void onAct({ action: "UPDATE_OPTION", groupId: group.id, optionId: option.id, name: option.name, priceDelta: option.priceDelta, active: !option.active })}>{option.active ? <Check /> : <X />}</button>
        <button type="button" aria-label="Remover opção" disabled={saving} onClick={() => void onAct({ action: "DELETE_OPTION", groupId: group.id, optionId: option.id })}><Trash2 /></button>
      </div>)}
    </div>
    <div className="ingredient-option-create">
      <input value={optionName} onChange={event => setOptionName(event.target.value)} placeholder="Nome da opção (ex.: Bacon)" />
      <div className="money-input compact"><span>R$</span><input inputMode="decimal" value={optionPrice} onChange={event => setOptionPrice(event.target.value)} /></div>
      <button type="button" className="secondary" disabled={saving || optionName.trim().length < 1} onClick={() => void addOption()}><Plus />Adicionar</button>
    </div>
  </div>;
}

// Combos (ADR 0054): mesma UI de IngredientGroupsPanel/IngredientGroupRow acima, mas cada opção do
// grupo escolhe um PRODUTO existente do cardápio (não um nome livre) — o preço mostrado é o do
// produto escolhido, com um "+ extra" opcional caso o combo cobre a mais por essa escolha.
function ComboGroupsPanel({ productId }: { productId: string }) {
  const [groups, setGroups] = useState<ComboGroup[]>([]);
  const [candidates, setCandidates] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [min, setMin] = useState("1");
  const [max, setMax] = useState("1");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const response = await fetch(`/api/admin/catalog/combo-groups?productId=${productId}`, { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "Não foi possível carregar os grupos do combo.");
      setGroups(data.groups); setCandidates(data.candidates ?? []);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível carregar os grupos do combo."); } finally { setLoading(false); }
  }, [productId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const act = async (body: Record<string, unknown>) => {
    setSaving(true); setError("");
    try {
      const response = await fetch("/api/admin/catalog/combo-groups", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ productId, ...body }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "Não foi possível salvar.");
      await load();
      return true;
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível salvar."); return false; } finally { setSaving(false); }
  };

  const createGroup = async () => {
    const minSelections = Math.max(0, Number(min) || 0); const maxSelections = Math.max(1, Number(max) || 1);
    if (name.trim().length < 2 || maxSelections < minSelections) return;
    const ok = await act({ action: "CREATE_GROUP", name: name.trim(), minSelections, maxSelections });
    if (ok) { setName(""); setMin("1"); setMax("1"); }
  };

  return <div className="ingredient-groups-panel">
    {error && <div className="auth-error">{error}</div>}
    {candidates.length === 0 && !loading && <p className="ingredient-groups-empty">Cadastre outros produtos (que não sejam combo) antes de montar este combo.</p>}
    {loading ? <div className="empty small"><span>Carregando…</span></div> : groups.length === 0 ? <p className="ingredient-groups-empty">Nenhum grupo cadastrado ainda. Crie um grupo com mínimo = máximo = 1 para um combo fixo (ex.: &quot;Hot dog&quot;), ou com várias opções para o cliente escolher (ex.: &quot;Escolha o acompanhamento&quot;).</p> : groups.map(group => <ComboGroupRow key={group.id} group={group} candidates={candidates} saving={saving} onAct={act} />)}
    <div className="ingredient-group-create">
      <label className="field"><span>Nome do grupo</span><input value={name} onChange={event => setName(event.target.value)} placeholder="Ex.: Hot dog ou Escolha a bebida" /></label>
      <label className="field compact"><span>Mín.</span><input type="number" min={0} max={20} value={min} onChange={event => setMin(event.target.value)} /></label>
      <label className="field compact"><span>Máx.</span><input type="number" min={1} max={20} value={max} onChange={event => setMax(event.target.value)} /></label>
      <button type="button" className="primary" disabled={saving || name.trim().length < 2} onClick={() => void createGroup()}><Plus />Novo grupo</button>
    </div>
  </div>;
}

function ComboGroupRow({ group, candidates, saving, onAct }: { group: ComboGroup; candidates: { id: string; name: string }[]; saving: boolean; onAct: (body: Record<string, unknown>) => Promise<boolean> }) {
  const available = candidates.filter(candidate => !group.options.some(option => option.productId === candidate.id));
  const [optionProductId, setOptionProductId] = useState("");
  const [optionPrice, setOptionPrice] = useState("0,00");
  const addOption = async () => {
    const priceDelta = Number(optionPrice.replace(",", "."));
    if (!optionProductId || !Number.isFinite(priceDelta) || priceDelta < 0) return;
    const ok = await onAct({ action: "CREATE_OPTION", groupId: group.id, optionProductId, priceDelta });
    if (ok) { setOptionProductId(""); setOptionPrice("0,00"); }
  };
  return <div className="ingredient-group-row">
    <div className="ingredient-group-head">
      <div><strong>{group.name}</strong><small>{group.minSelections === group.maxSelections && group.maxSelections === 1 ? "Fixo (1 opção)" : group.minSelections === 0 ? "Opcional" : `Obrigatório · mínimo ${group.minSelections}`} · máximo {group.maxSelections}</small></div>
      <div className="ingredient-group-head-actions">
        <button type="button" className="secondary" disabled={saving} onClick={() => void onAct({ action: "UPDATE_GROUP", groupId: group.id, name: group.name, minSelections: group.minSelections, maxSelections: group.maxSelections, active: !group.active })}>{group.active ? "Desativar" : "Ativar"}</button>
        <button type="button" className="icon-button" aria-label="Remover grupo" disabled={saving} onClick={() => void onAct({ action: "DELETE_GROUP", groupId: group.id })}><Trash2 /></button>
      </div>
    </div>
    <div className="ingredient-option-list">
      {group.options.length === 0 && <span className="ingredient-groups-empty">Nenhum produto adicionado ainda.</span>}
      {group.options.map(option => <div className="ingredient-option-chip" key={option.id}>
        <span>{option.productName}{option.priceDelta > 0 ? ` +${new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(option.priceDelta)}` : ""}</span>
        <button type="button" aria-label={option.active ? "Desativar opção" : "Ativar opção"} disabled={saving} onClick={() => void onAct({ action: "UPDATE_OPTION", groupId: group.id, optionId: option.id, priceDelta: option.priceDelta, active: !option.active })}>{option.active ? <Check /> : <X />}</button>
        <button type="button" aria-label="Remover opção" disabled={saving} onClick={() => void onAct({ action: "DELETE_OPTION", groupId: group.id, optionId: option.id })}><Trash2 /></button>
      </div>)}
    </div>
    <div className="ingredient-option-create">
      <select value={optionProductId} onChange={event => setOptionProductId(event.target.value)}>
        <option value="">Selecione um produto…</option>
        {available.map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
      </select>
      <div className="money-input compact"><span>R$</span><input inputMode="decimal" value={optionPrice} onChange={event => setOptionPrice(event.target.value)} /></div>
      <button type="button" className="secondary" disabled={saving || !optionProductId} onClick={() => void addOption()}><Plus />Adicionar</button>
    </div>
  </div>;
}
