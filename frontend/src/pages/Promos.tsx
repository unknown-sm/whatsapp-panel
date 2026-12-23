import { useEffect, useState } from "react";
import { useBotStore } from "../store/botStore";
import api from "../services/api";
import {
  Tag, Plus, Search, Image as ImageIcon, Edit3, Trash2, Copy, Loader2, X,
  ShoppingBag, CheckCircle2, Package, Film, FileText,
} from "lucide-react";
import { Badge } from "../components/ui/Badge";

interface StorePromoProduct {
  id: number;
  name: string;
  price: number;
  stock: number;
  inStock: boolean;
  category: PromoCategory;
  imageUrl: string;
  productUrl: string;
  suggestedKeywords: string;
  suggestedMessage: string;
  suggestedAiContext: string;
}

const formatGs = (price: number) => `Gs. ${Math.round(price).toLocaleString("es-PY")}`;

type PromoCategory = "general" | "suplementos" | "hogar";
type PromoResourceType = "video" | "image" | "document";

interface PromoResource {
  id: string;
  title: string;
  type: PromoResourceType;
  url: string;
  whenToSend: string;
  caption?: string;
}

const CATEGORY_LABELS: Record<PromoCategory, string> = {
  general: "General",
  suplementos: "Suplementos",
  hogar: "Hogar",
};

interface PromoFormState {
  id?: string;
  name: string;
  category: PromoCategory;
  keywords: string;
  message: string;
  imageUrl: string;
  extraImages: string[];
  resources: PromoResource[];
  aiContext: string;
  priority: number;
  isActive: boolean;
}

const EMPTY_FORM: PromoFormState = {
  name: "",
  category: "general",
  keywords: "",
  message: "",
  imageUrl: "",
  extraImages: [],
  resources: [],
  aiContext: "",
  priority: 0,
  isActive: true,
};

export default function Promos() {
  const { bots, fetchBots } = useBotStore();
  const [selectedBotId, setSelectedBotId] = useState("");
  const [promos, setPromos] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "paused">("all");
  const [categoryFilter, setCategoryFilter] = useState<"all" | PromoCategory>("all");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<PromoFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadingExtra, setUploadingExtra] = useState(false);
  const [uploadingResource, setUploadingResource] = useState(false);
  const [extraImageInput, setExtraImageInput] = useState("");
  const [error, setError] = useState("");
  const [storeQuery, setStoreQuery] = useState("");
  const [storeResults, setStoreResults] = useState<StorePromoProduct[]>([]);
  const [storeLoading, setStoreLoading] = useState(false);
  const [storeConfigured, setStoreConfigured] = useState<boolean | null>(null);
  const [storeError, setStoreError] = useState("");
  const [showAllStoreProducts, setShowAllStoreProducts] = useState(false);
  const [importedLabel, setImportedLabel] = useState("");

  useEffect(() => {
    if (!showForm) {
      setImportedLabel("");
      setShowAllStoreProducts(false);
      setStoreError("");
      return;
    }
    const q = storeQuery.trim();
    if (!q && !showAllStoreProducts) {
      setStoreResults([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setStoreLoading(true);
      setStoreError("");
      try {
        const res = await api.get<{ configured: boolean; products: StorePromoProduct[]; error?: string }>(
          "/api/bots/store-products/search",
          { params: { q } },
        );
        if (cancelled) return;
        setStoreConfigured(res.data.configured);
        setStoreResults(res.data.products || []);
        if (res.data.error) setStoreError(res.data.error);
      } catch {
        if (!cancelled) setStoreError("No se pudo buscar en el catalogo de la tienda");
      } finally {
        if (!cancelled) setStoreLoading(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [showForm, storeQuery, showAllStoreProducts]);

  const applyStoreProduct = (prod: StorePromoProduct) => {
    setForm((prev) => ({
      ...prev,
      name: prod.name,
      category: prod.category,
      imageUrl: prod.imageUrl || prev.imageUrl,
      message: prod.suggestedMessage,
      aiContext: prod.suggestedAiContext,
      keywords: prev.keywords.trim() ? prev.keywords : prod.suggestedKeywords,
    }));
    setImportedLabel(prod.name);
  };

  useEffect(() => {
    fetchBots();
  }, []);

  useEffect(() => {
    if (!selectedBotId && bots.length > 0) {
      const def = bots.find((b) => b.isDefault) || bots[0];
      setSelectedBotId(def.id);
    }
  }, [bots, selectedBotId]);

  useEffect(() => {
    if (selectedBotId) loadPromos(selectedBotId);
    else if (bots.length === 0) setLoading(false);
  }, [selectedBotId, bots.length]);

  async function loadPromos(botId: string) {
    setLoading(true);
    try {
      const { data } = await api.get(`/api/bots/${botId}/promos`);
      setPromos(data.promos || []);
    } catch {
      setPromos([]);
    } finally {
      setLoading(false);
    }
  }

  async function handleUploadImage(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !selectedBotId) return;
    setUploading(true);
    setError("");
    try {
      const formData = new FormData();
      formData.append("file", file);
      const { data } = await api.post(`/api/bots/${selectedBotId}/promos/upload`, formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setForm((prev) => ({ ...prev, imageUrl: data.imageUrl || "" }));
    } catch (err: any) {
      setError(err.response?.data?.error || "No se pudo subir la imagen");
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  }

  async function handleUploadExtraImages(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    if (!files.length || !selectedBotId) return;
    const remaining = Math.max(0, 4 - form.extraImages.length);
    if (!remaining) {
      e.target.value = "";
      return;
    }
    setUploadingExtra(true);
    setError("");
    try {
      const uploadedUrls: string[] = [];
      for (const file of files.slice(0, remaining)) {
        const formData = new FormData();
        formData.append("file", file);
        const { data } = await api.post(`/api/bots/${selectedBotId}/promos/upload`, formData, {
          headers: { "Content-Type": "multipart/form-data" },
        });
        if (data.imageUrl) uploadedUrls.push(data.imageUrl);
      }
      if (uploadedUrls.length) {
        setForm((prev) => ({
          ...prev,
          extraImages: [...prev.extraImages, ...uploadedUrls].slice(0, 4),
        }));
      }
    } catch (err: any) {
      setError(err.response?.data?.error || "No se pudo subir una imagen de la galeria");
    } finally {
      setUploadingExtra(false);
      e.target.value = "";
    }
  }

  function handleAddExtraImageUrl() {
    const url = extraImageInput.trim();
    if (!url || form.extraImages.length >= 4 || form.extraImages.includes(url)) return;
    setForm((prev) => ({ ...prev, extraImages: [...prev.extraImages, url] }));
    setExtraImageInput("");
  }

  async function handleUploadResource(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !selectedBotId) return;
    if (form.resources.length >= 6) {
      setError("Máximo 6 recursos por promo.");
      e.target.value = "";
      return;
    }
    if (file.size > 16 * 1024 * 1024) {
      setError("El archivo supera el máximo de 16 MB permitido por WhatsApp.");
      e.target.value = "";
      return;
    }
    setUploadingResource(true);
    setError("");
    try {
      const formData = new FormData();
      formData.append("file", file);
      const { data } = await api.post(`/api/bots/${selectedBotId}/promos/upload-resource`, formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      const baseName = file.name.replace(/\.[^/.]+$/, "").replace(/[_-]+/g, " ").trim() || "Recurso";
      const slug = baseName
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 32) || "recurso";
      const uniqueId = form.resources.some((r) => r.id === slug) ? `${slug}-${Date.now().toString().slice(-3)}` : slug;
      const newRes: PromoResource = {
        id: uniqueId,
        title: baseName,
        type: data.type === "video" || data.type === "document" ? data.type : "image",
        url: data.url,
        whenToSend: "",
        caption: "",
      };
      setForm((prev) => ({ ...prev, resources: [...prev.resources, newRes].slice(0, 6) }));
    } catch (err: any) {
      setError(err.response?.data?.error || "No se pudo subir el recurso de apoyo.");
    } finally {
      setUploadingResource(false);
      e.target.value = "";
    }
  }

  async function handleSave() {
    if (!selectedBotId) return;
    if (!form.name.trim() || !form.keywords.trim() || !form.message.trim()) {
      setError("Completa nombre, al menos una palabra clave y el mensaje inicial.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const payload = {
        name: form.name.trim(),
        category: form.category,
        keywords: form.keywords.split(",").map((k) => k.trim()).filter(Boolean),
        message: form.message.trim(),
        imageUrl: form.imageUrl.trim() || null,
        extraImages: form.extraImages,
        resources: form.resources.filter((r) => r.title.trim() && r.url.trim()),
        aiContext: form.aiContext.trim() || null,
        priority: Number(form.priority) || 0,
        isActive: form.isActive,
      };
      if (form.id) {
        await api.put(`/api/bots/${selectedBotId}/promos/${form.id}`, payload);
      } else {
        await api.post(`/api/bots/${selectedBotId}/promos`, payload);
      }
      setForm(EMPTY_FORM);
      setShowForm(false);
      await loadPromos(selectedBotId);
    } catch (err: any) {
      setError(err.response?.data?.error || "Error guardando promo");
    } finally {
      setSaving(false);
    }
  }

  async function handleToggle(promo: any) {
    if (!selectedBotId) return;
    await api.put(`/api/bots/${selectedBotId}/promos/${promo.id}`, { isActive: !promo.isActive });
    await loadPromos(selectedBotId);
  }

  async function handleDelete(promoId: string) {
    if (!selectedBotId) return;
    if (!window.confirm("¿Eliminar esta promoción?")) return;
    await api.delete(`/api/bots/${selectedBotId}/promos/${promoId}`);
    if (form.id === promoId) {
      setForm(EMPTY_FORM);
      setShowForm(false);
    }
    await loadPromos(selectedBotId);
  }

  function startEdit(promo: any) {
    setForm({
      id: promo.id,
      name: promo.name,
      category: (promo.category === "suplementos" || promo.category === "hogar" ? promo.category : "general"),
      keywords: (promo.keywords || []).join(", "),
      message: promo.message,
      imageUrl: promo.imageUrl || "",
      extraImages: Array.isArray(promo.extraImages) ? promo.extraImages : [],
      resources: Array.isArray(promo.resources) ? promo.resources : [],
      aiContext: promo.aiContext || "",
      priority: Number(promo.priority) || 0,
      isActive: promo.isActive,
    });
    setExtraImageInput("");
    setError("");
    setShowForm(true);
  }

  function startDuplicate(promo: any) {
    setForm({
      name: `${promo.name} (copia)`,
      category: (promo.category === "suplementos" || promo.category === "hogar" ? promo.category : "general"),
      keywords: "",
      message: promo.message,
      imageUrl: promo.imageUrl || "",
      extraImages: Array.isArray(promo.extraImages) ? promo.extraImages : [],
      resources: Array.isArray(promo.resources) ? promo.resources : [],
      aiContext: promo.aiContext || "",
      priority: Number(promo.priority) || 0,
      isActive: true,
    });
    setExtraImageInput("");
    setError("");
    setShowForm(true);
  }

  const filtered = promos.filter((p) => {
    if (statusFilter === "active" && !p.isActive) return false;
    if (statusFilter === "paused" && p.isActive) return false;
    const cat = p.category || "general";
    if (categoryFilter !== "all" && cat !== categoryFilter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      p.name.toLowerCase().includes(q) ||
      p.message.toLowerCase().includes(q) ||
      (p.keywords || []).some((k: string) => k.toLowerCase().includes(q))
    );
  });

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Promos por palabra clave</h1>
          <p>Dispara imagen + mensaje automatico y contexto IA segun el codigo o frase de cada anuncio</p>
        </div>
        <button
          onClick={() => {
            setForm(EMPTY_FORM);
            setError("");
            setImportedLabel("");
            setStoreQuery("");
            setShowForm(!showForm);
          }}
          disabled={!selectedBotId}
          className="btn-primary disabled:opacity-50"
        >
          {showForm && !form.id ? <X size={16} /> : <Plus size={16} />}
          {showForm && !form.id ? "Cerrar" : "Nueva promo"}
        </button>
      </div>

      {/* Barra de filtros */}
      <div className="card p-3 mb-4 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-ink-3">Bot:</span>
          <select
            value={selectedBotId}
            onChange={(e) => setSelectedBotId(e.target.value)}
            className="input text-sm !py-1.5"
          >
            {bots.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}{b.isDefault ? " (Por defecto)" : ""}
              </option>
            ))}
          </select>
        </div>

        <div className="relative flex-1 min-w-[200px]">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nombre o codigo (ej: ORE)..."
            className="input w-full text-sm !py-1.5 !pl-8"
          />
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-ink-3">Nicho:</span>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as "all" | PromoCategory)}
            className="input text-sm !py-1.5"
          >
            <option value="all">Todos</option>
            <option value="suplementos">Suplementos</option>
            <option value="hogar">Hogar</option>
            <option value="general">General</option>
          </select>
        </div>

        <div className="flex items-center gap-1">
          {([
            { id: "all", label: `Todas (${promos.length})` },
            { id: "active", label: `Activas (${promos.filter((p) => p.isActive).length})` },
            { id: "paused", label: `Pausadas (${promos.filter((p) => !p.isActive).length})` },
          ] as const).map((tab) => (
            <button
              key={tab.id}
              onClick={() => setStatusFilter(tab.id)}
              className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                statusFilter === tab.id ? "bg-[var(--accent)] text-white" : "text-ink-2 hover:bg-[var(--bg-hover)]"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Formulario crear/editar */}
      {showForm && (
        <div className="card p-5 mb-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-ink">
              {form.id ? "Editar promocion" : "Crear promocion"}
            </h2>
            <button
              onClick={() => {
                setShowForm(false);
                setForm(EMPTY_FORM);
                setImportedLabel("");
              }}
              className="btn-icon"
            >
              <X size={15} />
            </button>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShoppingBag size={16} className="text-violet-600 dark:text-violet-400 shrink-0" />
                <div>
                  <p className="text-xs font-semibold text-ink">Importar producto desde la tienda (opcional)</p>
                  <p className="text-[11px] text-ink-3">
                    Autocompleta nombre, portada, precio y contexto para la IA (excluye productos restringidos por Meta)
                  </p>
                </div>
              </div>
              {storeConfigured !== false && (
                <button
                  type="button"
                  onClick={() => setShowAllStoreProducts((v) => !v)}
                  className="text-xs font-medium text-violet-600 dark:text-violet-400 hover:underline"
                >
                  {showAllStoreProducts ? "Ocultar catalogo" : "Ver destacados"}
                </button>
              )}
            </div>

            {storeConfigured === false ? (
              <p className="text-xs text-ink-3">
                Catalogo web no conectado en este entorno (configura <span className="font-mono">STORE_API_URL</span> en el servidor).
              </p>
            ) : (
              <>
                <div className="relative">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
                  <input
                    value={storeQuery}
                    onChange={(e) => setStoreQuery(e.target.value)}
                    placeholder="Buscar producto en seiva.com.py (ej: magnesio, goma sello, colageno)..."
                    className="input w-full text-sm !pl-8 !pr-8 rounded-xl"
                  />
                  {storeLoading && (
                    <Loader2 size={14} className="animate-spin absolute right-3 top-1/2 -translate-y-1/2 text-violet-500" />
                  )}
                </div>

                {importedLabel && (
                  <div className="flex items-center gap-2 rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/30 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 size={14} className="shrink-0" />
                    <span>
                      Borrador cargado desde <strong>{importedLabel}</strong>. Podes ajustar los textos o agregar palabras clave antes de guardar.
                    </span>
                  </div>
                )}

                {storeError && <p className="text-xs text-amber-600 dark:text-amber-400">{storeError}</p>}

                {(storeQuery.trim().length > 0 || showAllStoreProducts) && !storeLoading && storeResults.length === 0 && !storeError && (
                  <p className="text-xs text-ink-3">No se encontraron productos disponibles con ese criterio.</p>
                )}

                {storeResults.length > 0 && (storeQuery.trim().length > 0 || showAllStoreProducts) && (
                  <div className="max-h-60 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-2 pr-1">
                    {storeResults.map((prod) => (
                      <button
                        key={prod.id}
                        type="button"
                        onClick={() => applyStoreProduct(prod)}
                        className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-violet-500 dark:hover:border-violet-500 p-2.5 flex items-center gap-3 text-left transition-colors"
                      >
                        {prod.imageUrl ? (
                          <img
                            src={prod.imageUrl}
                            alt={prod.name}
                            className="w-11 h-11 rounded-lg object-cover bg-slate-100 dark:bg-slate-800 shrink-0"
                          />
                        ) : (
                          <div className="w-11 h-11 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0 text-ink-3">
                            <Package size={16} />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-semibold text-ink truncate">{prod.name}</p>
                          <div className="flex flex-wrap items-center gap-1.5 mt-1">
                            <span className="font-mono text-xs font-medium text-ink-2">
                              {formatGs(prod.price)}
                            </span>
                            <Badge variant={prod.inStock ? "success" : "warning"}>
                              {prod.inStock ? "Disponible" : "Agotado"}
                            </Badge>
                            <Badge variant={prod.category === "suplementos" ? "brand" : prod.category === "hogar" ? "info" : "default"}>
                              {prod.category}
                            </Badge>
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs mb-1 text-ink-3">Nombre de la promo</label>
              <input
                value={form.name}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                placeholder="Ej: Oregano 60 caps Delivery Gratis"
                className="input w-full text-sm"
              />
            </div>
            <div>
              <label className="block text-xs mb-1 text-ink-3">Nicho / tipo de producto</label>
              <select
                value={form.category}
                onChange={(e) => setForm((p) => ({ ...p, category: e.target.value as PromoCategory }))}
                className="input w-full text-sm"
              >
                <option value="general">General</option>
                <option value="suplementos">Suplementos</option>
                <option value="hogar">Hogar</option>
              </select>
            </div>
            <div>
              <label className="block text-xs mb-1 text-ink-3">Codigos / palabras clave (separados por coma)</label>
              <input
                value={form.keywords}
                onChange={(e) => setForm((p) => ({ ...p, keywords: e.target.value }))}
                placeholder="Ej: ORE, promo oregano"
                className="input w-full text-sm"
              />
            </div>
            <div>
              <label className="block text-xs mb-1 text-ink-3">Prioridad (mayor se evalua primero)</label>
              <input
                type="number"
                value={form.priority}
                onChange={(e) => setForm((p) => ({ ...p, priority: Number(e.target.value) || 0 }))}
                className="input w-full text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs mb-1 text-ink-3">Imagen de la promo (subir archivo o pegar URL)</label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={form.imageUrl}
                onChange={(e) => setForm((p) => ({ ...p, imageUrl: e.target.value }))}
                placeholder="https://... o /uploads/..."
                className="input flex-1 text-sm min-w-[220px]"
              />
              <label className="btn-secondary text-xs py-2 px-3 cursor-pointer flex items-center gap-1.5">
                <ImageIcon size={14} />
                {uploading ? "Subiendo..." : "Subir imagen"}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  disabled={uploading}
                  onChange={handleUploadImage}
                />
              </label>
            </div>
            {form.imageUrl && (
              <div className="mt-2 flex items-center gap-3">
                <img src={form.imageUrl} alt="Preview promo" className="w-16 h-16 object-cover rounded border border-border" />
                <button onClick={() => setForm((p) => ({ ...p, imageUrl: "" }))} className="text-xs text-[var(--danger)] hover:underline">
                  Quitar imagen
                </button>
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs mb-1 text-ink-3">
              Galería adicional (opcional, máx. 4 fotos extra — se envían después de la portada)
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={extraImageInput}
                onChange={(e) => setExtraImageInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddExtraImageUrl();
                  }
                }}
                placeholder="Pegar URL de foto extra y Enter..."
                disabled={form.extraImages.length >= 4}
                className="input flex-1 text-sm min-w-[200px] disabled:opacity-50"
              />
              <button
                type="button"
                onClick={handleAddExtraImageUrl}
                disabled={!extraImageInput.trim() || form.extraImages.length >= 4}
                className="btn-secondary text-xs py-2 px-3 disabled:opacity-50"
              >
                Agregar URL
              </button>
              <label className={`btn-secondary text-xs py-2 px-3 flex items-center gap-1.5 ${form.extraImages.length >= 4 ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}`}>
                <ImageIcon size={14} />
                {uploadingExtra ? "Subiendo..." : `Subir fotos extra (${form.extraImages.length}/4)`}
                <input
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  disabled={uploadingExtra || form.extraImages.length >= 4}
                  onChange={handleUploadExtraImages}
                />
              </label>
            </div>
            {form.extraImages.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-2.5">
                {form.extraImages.map((url, idx) => (
                  <div key={`${url}-${idx}`} className="relative group">
                    <img src={url} alt={`Extra ${idx + 2}`} className="w-16 h-16 object-cover rounded border border-border" />
                    <span className="absolute bottom-0.5 left-0.5 px-1 rounded bg-black/70 text-white text-[10px]">
                      #{idx + 2}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setForm((p) => ({
                          ...p,
                          extraImages: p.extraImages.filter((_, i) => i !== idx),
                        }))
                      }
                      className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-[var(--danger)] text-white flex items-center justify-center shadow"
                      title="Quitar foto"
                    >
                      <X size={11} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-border bg-[var(--bg-panel)]/50 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-ink">
                  Recursos de apoyo (opcional · video MP4, foto o PDF)
                </p>
                <p className="text-[11px] text-ink-3">
                  El bot los envía solo cuando el cliente pregunta (sin repetirlos) y las vendedoras también pueden mandarlos en 1 clic desde el chat. Máx. 16 MB por archivo.
                </p>
              </div>
              <label
                className={`btn-secondary text-xs py-1.5 px-3 flex items-center gap-1.5 ${
                  form.resources.length >= 6 || uploadingResource ? "opacity-50 cursor-not-allowed" : "cursor-pointer"
                }`}
              >
                <Film size={14} />
                {uploadingResource ? "Subiendo..." : `Agregar recurso (${form.resources.length}/6)`}
                <input
                  type="file"
                  accept="video/mp4,image/jpeg,image/png,image/webp,application/pdf"
                  className="hidden"
                  disabled={uploadingResource || form.resources.length >= 6}
                  onChange={handleUploadResource}
                />
              </label>
            </div>

            {form.resources.length > 0 && (
              <div className="space-y-2">
                {form.resources.map((res, idx) => (
                  <div key={`${res.id}-${idx}`} className="rounded-lg border border-border bg-[var(--bg-surface)] p-2.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-500 border border-violet-500/30">
                          {res.type === "video" ? <Film size={11} /> : res.type === "document" ? <FileText size={11} /> : <ImageIcon size={11} />}
                          {res.type === "video" ? "Video" : res.type === "document" ? "PDF" : "Foto"}
                        </span>
                        <span className="text-[11px] font-mono text-ink-3 truncate">{res.id}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setForm((p) => ({
                            ...p,
                            resources: p.resources.filter((_, i) => i !== idx),
                          }))
                        }
                        className="text-xs text-[var(--danger)] hover:underline inline-flex items-center gap-1"
                      >
                        <Trash2 size={12} /> Quitar
                      </button>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      <input
                        value={res.title}
                        onChange={(e) =>
                          setForm((p) => ({
                            ...p,
                            resources: p.resources.map((item, i) => (i === idx ? { ...item, title: e.target.value } : item)),
                          }))
                        }
                        placeholder="Título (ej. Video de instalación)"
                        className="input text-xs"
                      />
                      <input
                        value={res.caption || ""}
                        onChange={(e) =>
                          setForm((p) => ({
                            ...p,
                            resources: p.resources.map((item, i) => (i === idx ? { ...item, caption: e.target.value } : item)),
                          }))
                        }
                        placeholder="Texto corto al enviar (opcional)"
                        className="input text-xs"
                      />
                    </div>
                    <input
                      value={res.whenToSend}
                      onChange={(e) =>
                        setForm((p) => ({
                          ...p,
                          resources: p.resources.map((item, i) => (i === idx ? { ...item, whenToSend: e.target.value } : item)),
                        }))
                      }
                      placeholder="Cuándo enviarlo (ej. Cuando pregunte cómo se instala, si sirve para su canilla o pida instrucciones)"
                      className="input w-full text-xs"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs mb-1 text-ink-3">Mensaje inicial automatico (se envia con la imagen)</label>
              <textarea
                value={form.message}
                onChange={(e) => setForm((p) => ({ ...p, message: e.target.value }))}
                placeholder="Ej: ¡Hola! Gracias por consultar la promo de *Aceite de Oregano*..."
                className="input w-full text-sm min-h-[90px] resize-y"
              />
            </div>
            <div>
              <label className="block text-xs mb-1 text-ink-3">Reglas adicionales para la IA en esta promo (opcional)</label>
              <textarea
                value={form.aiContext}
                onChange={(e) => setForm((p) => ({ ...p, aiContext: e.target.value }))}
                placeholder="Ej: Incluye delivery gratis en Asuncion y alrededores desde 1 unidad. Interior va por encomienda."
                className="input w-full text-sm min-h-[90px] resize-y"
              />
            </div>
          </div>

          {error && <p className="text-xs text-[var(--danger)]">{error}</p>}

          <div className="flex justify-end gap-2">
            <button onClick={() => { setShowForm(false); setForm(EMPTY_FORM); }} className="btn-secondary text-sm">
              Cancelar
            </button>
            <button onClick={handleSave} disabled={saving} className="btn-primary text-sm disabled:opacity-50">
              {saving ? "Guardando..." : form.id ? "Actualizar promo" : "Guardar promo"}
            </button>
          </div>
        </div>
      )}

      {/* Listado */}
      {loading ? (
        <div className="flex items-center justify-center py-12 text-ink-3">
          <Loader2 className="animate-spin mr-2" size={18} /> Cargando promos...
        </div>
      ) : filtered.length === 0 ? (
        <div className="card text-center py-12">
          <Tag size={36} className="mx-auto mb-3 text-ink-3 opacity-40" />
          <p className="text-sm text-ink-2 font-medium">No hay promos para mostrar</p>
          <p className="text-xs text-ink-3 mt-1">Crea una promo con su codigo (ej: ORE) y su imagen para activarla automaticamente.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filtered.map((promo) => {
            const extraImages = Array.isArray(promo.extraImages) ? promo.extraImages.filter(Boolean) : [];
            const coverImage = promo.imageUrl || extraImages[0] || "";
            const extraCount = promo.imageUrl ? extraImages.length : Math.max(0, extraImages.length - 1);

            return (
            <div key={promo.id} className="card p-4 flex items-start gap-3.5">
              {coverImage ? (
                <img src={coverImage} alt={promo.name} className="w-20 h-20 object-cover rounded-lg flex-shrink-0 border border-border" />
              ) : (
                <div className="w-20 h-20 rounded-lg flex items-center justify-center flex-shrink-0 bg-[var(--bg-panel)] text-ink-3">
                  <ImageIcon size={22} />
                </div>
              )}

              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0 flex-wrap">
                    <h3 className="text-sm font-semibold text-ink truncate">{promo.name}</h3>
                    <Badge variant={promo.isActive ? "success" : "default"}>
                      {promo.isActive ? "Activa" : "Pausada"}
                    </Badge>
                    {promo.category && promo.category !== "general" && (
                      <Badge variant={promo.category === "suplementos" ? "brand" : "warning"}>
                        {CATEGORY_LABELS[(promo.category as PromoCategory)] || promo.category}
                      </Badge>
                    )}
                    {extraCount > 0 && (
                      <span className="pill text-[10.5px]">+{extraCount} {extraCount === 1 ? "foto" : "fotos"}</span>
                    )}
                    {Array.isArray(promo.resources) && promo.resources.length > 0 && (
                      <span className="pill text-[10.5px] !border-violet-500/30 !text-violet-500 inline-flex items-center gap-1">
                        <Film size={10} />
                        {promo.resources.length} {promo.resources.length === 1 ? "recurso" : "recursos"}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap gap-1 mt-1.5">
                  {(promo.keywords || []).map((kw: string, i: number) => (
                    <span key={i} className="pill text-[11px]">{kw}</span>
                  ))}
                </div>

                <p className="text-xs text-ink-2 mt-2 whitespace-pre-line line-clamp-2">{promo.message}</p>
                {promo.aiContext && (
                  <p className="text-[11px] text-ink-3 mt-1 line-clamp-1">IA: {promo.aiContext}</p>
                )}

                <div className="flex items-center gap-2 mt-3">
                  <button onClick={() => handleToggle(promo)} className="btn-secondary text-xs !py-1 !px-2.5">
                    {promo.isActive ? "Pausar" : "Activar"}
                  </button>
                  <button onClick={() => startEdit(promo)} className="btn-icon !w-7 !h-7" title="Editar">
                    <Edit3 size={13} />
                  </button>
                  <button onClick={() => startDuplicate(promo)} className="btn-icon !w-7 !h-7" title="Duplicar">
                    <Copy size={13} />
                  </button>
                  <button
                    onClick={() => handleDelete(promo.id)}
                    className="btn-icon !w-7 !h-7 hover:!bg-[var(--danger-muted)] hover:!text-[var(--danger)]"
                    title="Eliminar"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
