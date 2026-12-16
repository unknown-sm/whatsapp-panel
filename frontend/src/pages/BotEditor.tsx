import { useState, useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useBotStore } from "../store/botStore";
import api from "../services/api";
import {
  ArrowLeft, Trash2, GripVertical, MessageSquare, Bot, Globe,
  Brain, Volume2, Calendar, Share2, FileText, Clock, Eye, Save,
  X, ChevronDown, Image as ImageIcon, Upload, File, Tag, Plus, Edit3,
} from "lucide-react";

const STEP_TYPES = [
  { value: "TEXT", label: "Texto", icon: MessageSquare, desc: "Mensaje de texto plano" },
  { value: "AI_AGENT", label: "Agente de IA", icon: Brain, desc: "Respuesta con IA personalizada" },
  { value: "HTTP_REQUEST", label: "Peticion HTTP", icon: Globe, desc: "Llamada a API externa" },
  { value: "INTENT", label: "Reconocimiento de Intencion", icon: Brain, desc: "Detectar intencion del usuario" },
  { value: "SILENCE", label: "Silenciar", icon: Clock, desc: "Pausar bot por N minutos" },
  { value: "CALENDAR", label: "Calendario", icon: Calendar, desc: "Reservar citas" },
  { value: "VOICE_AI", label: "IA de Voz", icon: Volume2, desc: "Transcribir notas de voz" },
  { value: "STRUCTURED_OUTPUT", label: "Salida Estructurada", icon: FileText, desc: "Extraer datos estructurados" },
  { value: "FORWARD", label: "Reenviar Mensaje", icon: Share2, desc: "Enviar a otro bot o flujo" },
];

const RESPONSE_TYPES = [
  { value: "FREE_TEXT", label: "Texto libre" },
  { value: "BUTTONS", label: "Botones" },
  { value: "YES_NO", label: "Si / No" },
  { value: "NONE", label: "Sin respuesta" },
];

interface FlowStep {
  id: string;
  order: number;
  stepType: string;
  message: string | null;
  waitSeconds: number;
  responseType: string | null;
  responseCapture: string | null;
  config: any;
  media: any;
  intentRoutes: any[];
  httpRoutes: any;
}

export default function BotEditor() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { bots, fetchBots, updateBot } = useBotStore();
  const bot = bots.find((b) => b.id === id);

  const [steps, setSteps] = useState<FlowStep[]>([]);
  const [selectedStep, setSelectedStep] = useState<FlowStep | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [newKeyword, setNewKeyword] = useState("");
  const [knowledge, setKnowledge] = useState<any[]>([]);
  const [knowledgeLoading, setKnowledgeLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [knowledgeGlobal, setKnowledgeGlobal] = useState(true);
  const [knowledgeUrl, setKnowledgeUrl] = useState("");
  const [importingUrl, setImportingUrl] = useState(false);
  const [knowledgeError, setKnowledgeError] = useState("");
  const [aiConfigs, setAiConfigs] = useState<any[]>([]);
  const [centerTab, setCenterTab] = useState<"flow" | "promos">("flow");
  const [promos, setPromos] = useState<any[]>([]);
  const [promoForm, setPromoForm] = useState<{
    id?: string;
    name: string;
    category: "general" | "suplementos" | "hogar";
    keywords: string;
    message: string;
    imageUrl: string;
    extraImages: string[];
    aiContext: string;
    isActive: boolean;
  }>({ name: "", category: "general", keywords: "", message: "", imageUrl: "", extraImages: [], aiContext: "", isActive: true });
  const [promoSaving, setPromoSaving] = useState(false);
  const [promoUploading, setPromoUploading] = useState(false);
  const [promoExtraUploading, setPromoExtraUploading] = useState(false);
  const [promoError, setPromoError] = useState("");

  useEffect(() => {
    fetchBotData();
    loadKnowledge();
    loadAiConfigs();
    loadPromos();
  }, [id]);

  const loadPromos = async () => {
    if (!id) return;
    try {
      const { data } = await api.get(`/api/bots/${id}/promos`);
      setPromos(data.promos || []);
    } catch {}
  };

  async function handleUploadPromoImage(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !id) return;
    setPromoUploading(true);
    setPromoError("");
    try {
      const formData = new FormData();
      formData.append("file", file);
      const { data } = await api.post(`/api/bots/${id}/promos/upload`, formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setPromoForm((prev) => ({ ...prev, imageUrl: data.imageUrl || "" }));
    } catch (err: any) {
      setPromoError(err.response?.data?.error || "No se pudo subir la imagen");
    } finally {
      setPromoUploading(false);
      e.target.value = "";
    }
  }

  async function handleUploadPromoExtraImages(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    if (!files.length || !id) return;
    const remaining = Math.max(0, 4 - promoForm.extraImages.length);
    if (!remaining) {
      e.target.value = "";
      return;
    }
    setPromoExtraUploading(true);
    setPromoError("");
    try {
      const uploaded: string[] = [];
      for (const file of files.slice(0, remaining)) {
        const formData = new FormData();
        formData.append("file", file);
        const { data } = await api.post(`/api/bots/${id}/promos/upload`, formData, {
          headers: { "Content-Type": "multipart/form-data" },
        });
        if (data.imageUrl) uploaded.push(data.imageUrl);
      }
      if (uploaded.length) {
        setPromoForm((prev) => ({
          ...prev,
          extraImages: [...prev.extraImages, ...uploaded].slice(0, 4),
        }));
      }
    } catch (err: any) {
      setPromoError(err.response?.data?.error || "No se pudo subir una imagen extra");
    } finally {
      setPromoExtraUploading(false);
      e.target.value = "";
    }
  }

  async function handleSavePromo() {
    if (!id) return;
    if (!promoForm.name.trim() || !promoForm.keywords.trim() || !promoForm.message.trim()) {
      setPromoError("Completa nombre, al menos una palabra clave y el mensaje inicial.");
      return;
    }
    setPromoSaving(true);
    setPromoError("");
    try {
      const payload = {
        name: promoForm.name.trim(),
        category: promoForm.category,
        keywords: promoForm.keywords.split(",").map((k) => k.trim()).filter(Boolean),
        message: promoForm.message.trim(),
        imageUrl: promoForm.imageUrl.trim() || null,
        extraImages: promoForm.extraImages,
        aiContext: promoForm.aiContext.trim() || null,
        isActive: promoForm.isActive,
      };
      if (promoForm.id) {
        await api.put(`/api/bots/${id}/promos/${promoForm.id}`, payload);
      } else {
        await api.post(`/api/bots/${id}/promos`, payload);
      }
      setPromoForm({ name: "", category: "general", keywords: "", message: "", imageUrl: "", extraImages: [], aiContext: "", isActive: true });
      await loadPromos();
    } catch (err: any) {
      setPromoError(err.response?.data?.error || "Error guardando promo");
    } finally {
      setPromoSaving(false);
    }
  }

  async function handleTogglePromo(promo: any) {
    if (!id) return;
    await api.put(`/api/bots/${id}/promos/${promo.id}`, { isActive: !promo.isActive });
    await loadPromos();
  }

  async function handleDeletePromo(promoId: string) {
    if (!id) return;
    await api.delete(`/api/bots/${id}/promos/${promoId}`);
    if (promoForm.id === promoId) {
      setPromoForm({ name: "", category: "general", keywords: "", message: "", imageUrl: "", extraImages: [], aiContext: "", isActive: true });
    }
    await loadPromos();
  }

  const loadAiConfigs = async () => {
    try {
      const { data } = await api.get("/api/ai");
      setAiConfigs(data.configs || []);
    } catch {}
  };

  const loadKnowledge = async () => {
    if (!id) return;
    setKnowledgeLoading(true);
    try {
      const { data } = await api.get(`/api/bots/${id}/knowledge`);
      setKnowledge(data.entries);
    } finally {
      setKnowledgeLoading(false);
    }
  };

  async function handleUploadKnowledge(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !id) return;
    setUploading(true);
    setKnowledgeError("");
    try {
      const formData = new FormData();
      formData.append("file", file);
      const base = knowledgeGlobal ? "/api/knowledge" : `/api/bots/${id}/knowledge`;
      const { data } = await api.post(base, formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setKnowledge([data.entry, ...knowledge]);
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  }

  async function handleImportUrl() {
    const url = knowledgeUrl.trim();
    if (!url || !id) return;
    setImportingUrl(true);
    setKnowledgeError("");
    try {
      const base = knowledgeGlobal ? "/api/knowledge" : `/api/bots/${id}/knowledge`;
      const { data } = await api.post(`${base}/url`, { url });
      setKnowledge([data.entry, ...knowledge]);
      setKnowledgeUrl("");
    } catch (err: any) {
      setKnowledgeError(err.response?.data?.error || "No se pudo importar la pagina");
    } finally {
      setImportingUrl(false);
    }
  }

  async function handleDeleteKnowledge(knowledgeId: string) {
    if (!id) return;
    await api.delete(`/api/bots/${id}/knowledge/${knowledgeId}`);
    setKnowledge(knowledge.filter((k) => k.id !== knowledgeId));
  }

  const fetchBotData = async () => {
    setLoading(true);
    try {
      await fetchBots();
      const { data } = await api.get(`/api/bots/${id}/steps`);
      setSteps(data.steps);
      if (data.steps.length > 0) setSelectedStep(data.steps[0]);
    } finally {
      setLoading(false);
    }
  }

  async function handleAddStep(type: string) {
    const { data } = await api.post(`/api/bots/${id}/steps`, {
      stepType: type,
      order: steps.length,
      message: type === "TEXT" ? "" : undefined,
      waitSeconds: 0,
      responseType: "NONE",
    });
    setSteps([...steps, data.step]);
    setSelectedStep(data.step);
  }

  async function handleUpdateStep(stepId: string, updates: any) {
    const { data } = await api.put(`/api/bots/${id}/steps/${stepId}`, updates);
    setSteps(steps.map((s) => (s.id === stepId ? data.step : s)));
    setSelectedStep(data.step);
  }

  async function handleDeleteStep(stepId: string) {
    await api.delete(`/api/bots/${id}/steps/${stepId}`);
    const newSteps = steps.filter((s) => s.id !== stepId).map((s, i) => ({ ...s, order: i }));
    setSteps(newSteps);
    if (selectedStep?.id === stepId) {
      setSelectedStep(newSteps[0] || null);
    }
  }

  async function handleSave() {
    setSaving(true);
    try {
      await api.post(`/api/bots/${id}/steps/reorder`, { stepIds: steps.map((s) => s.id) });
    } finally {
      setSaving(false);
    }
  }

  async function handleAddKeyword() {
    if (!newKeyword.trim() || !bot) return;
    await api.post(`/api/bots/${bot.id}/keywords`, { keyword: newKeyword.trim() });
    setNewKeyword("");
    fetchBots();
  }

  async function handleRemoveKeyword(kwId: string) {
    if (!bot) return;
    await api.delete(`/api/bots/${bot.id}/keywords/${kwId}`);
    fetchBots();
  }

  if (loading) { return <div className="p-6" style={{ color: "var(--text-tertiary)" }}>Cargando...</div>; }
  if (!bot) { return <div className="p-6" style={{ color: "var(--text-tertiary)" }}>Bot no encontrado</div>; }

  return (
    <div className="flex h-[calc(100vh-3.5rem)] -m-4 md:-m-6" style={{ background: "var(--bg-base)" }}>
      {/* Left Panel - Bot Config */}
      <div className="w-72 flex flex-col overflow-y-auto flex-shrink-0" style={{ background: "var(--bg-surface)", borderRight: "1px solid var(--border-default)" }}>
        <div className="p-4 border-b" style={{ borderColor: "var(--border-default)" }}>
          <button onClick={() => navigate("/bots")} className="flex items-center gap-2 text-sm mb-3 transition-colors" style={{ color: "var(--text-tertiary)" }}>
            <ArrowLeft size={16} /> <span className="hover:underline">Volver a bots</span>
          </button>
          <input
            value={bot.name}
            onChange={(e) => updateBot(bot.id, { name: e.target.value })}
            className="input w-full font-semibold text-base"
          />
        </div>

        <div className="p-4 border-b" style={{ borderColor: "var(--border-default)" }}>
          <h4 className="text-sm font-medium mb-2" style={{ color: "var(--text-secondary)" }}>Keywords</h4>
          <div className="flex flex-wrap gap-1.5 mb-2">
            {bot.keywords.map((kw) => (
              <span key={kw.id} className="pill text-xs">
                {kw.keyword}
                <button onClick={() => handleRemoveKeyword(kw.id)} className="ml-0.5 hover:text-[var(--danger)] transition-colors">
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              value={newKeyword}
              onChange={(e) => setNewKeyword(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleAddKeyword()}
              className="input flex-1 text-xs py-1.5"
              placeholder="Agregar keyword..."
            />
          </div>
        </div>

        <div className="p-4 border-b" style={{ borderColor: "var(--border-default)" }}>
          <div className="flex items-center justify-between">
            <span className="text-sm" style={{ color: "var(--text-secondary)" }}>Coincidencia exacta</span>
            <button
              onClick={() => updateBot(bot.id, { exactMatch: !bot.exactMatch })}
              className={`relative w-9 h-5 rounded-full transition-colors ${bot.exactMatch ? "bg-[var(--accent)]" : "bg-[var(--bg-active)]"}`}
            >
              <span className={`absolute top-0.5 w-4 h-4 bg-white rounded-full transition-all shadow-sm ${bot.exactMatch ? "left-[18px]" : "left-0.5"}`} />
            </button>
          </div>
          <p className="text-xs mt-1" style={{ color: "var(--text-tertiary)" }}>
            {bot.exactMatch ? "El mensaje debe coincidir exactamente" : "Busca keywords dentro del mensaje"}
          </p>
        </div>

        <div className="p-4 border-b" style={{ borderColor: "var(--border-default)" }}>
          <div className="flex items-center justify-between mb-1">
            <span className="text-sm" style={{ color: "var(--text-secondary)" }}>Bot por defecto</span>
            <button
              onClick={() => updateBot(bot.id, { isDefault: !bot.isDefault })}
              className={`relative w-9 h-5 rounded-full transition-colors ${bot.isDefault ? "bg-[var(--accent)]" : "bg-[var(--bg-active)]"}`}
            >
              <span className={`absolute top-0.5 w-4 h-4 bg-white rounded-full transition-all shadow-sm ${bot.isDefault ? "left-[18px]" : "left-0.5"}`} />
            </button>
          </div>
          <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>
            {bot.isDefault ? "Responde cuando ninguna keyword coincide" : "Solo responde si matchea una keyword"}
          </p>
        </div>

        <div className="p-4 border-b" style={{ borderColor: "var(--border-default)" }}>
          <label className="block text-sm font-medium mb-1" style={{ color: "var(--text-secondary)" }}>System Prompt (IA)</label>
          <textarea
            value={bot.systemPrompt || ""}
            onChange={(e) => updateBot(bot.id, { systemPrompt: e.target.value || null })}
            className="input resize-none text-xs"
            rows={4}
            placeholder="Instrucciones para el Agente de IA..."
          />
        </div>

        <div className="p-4 border-b" style={{ borderColor: "var(--border-default)" }}>
          <div className="flex items-center justify-between mb-2">
            <h4 className="text-sm font-medium" style={{ color: "var(--text-secondary)" }}>Conocimiento</h4>
            {knowledgeLoading && <span className="text-xs" style={{ color: "var(--text-tertiary)" }}>Cargando...</span>}
          </div>
          <div className="space-y-1.5 mb-2 max-h-[180px] overflow-y-auto">
            {knowledge.length === 0 && !knowledgeLoading && (
              <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>Sin archivos aún</p>
            )}
            {knowledge.map((k) => (
              <div key={k.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5" style={{ background: "var(--bg-elevated)" }}>
                <File size={12} style={{ color: "var(--text-tertiary)" }} />
                <span className="text-xs flex-1 truncate" style={{ color: "var(--text-primary)" }}>{k.filename}</span>
                {!k.botId && (
                  <span className="text-[9px] px-1 py-0.5 rounded" style={{ background: "var(--accent-muted)", color: "var(--accent)" }}>todos</span>
                )}
                <span className="text-[10px]" style={{ color: "var(--text-tertiary)" }}>
                  {(k.size / 1024).toFixed(0)}KB
                </span>
                <button onClick={() => handleDeleteKnowledge(k.id)} className="hover:text-[var(--danger)] transition-colors">
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>

          <label className="flex items-center gap-2 mb-3 text-xs cursor-pointer select-none" style={{ color: "var(--text-secondary)" }}>
            <input type="checkbox" checked={knowledgeGlobal} onChange={(e) => setKnowledgeGlobal(e.target.checked)} />
            Compartir con todos los bots (precios, productos, reglas del negocio)
          </label>

          <div className="flex gap-1.5 mb-2">
            <input
              value={knowledgeUrl}
              onChange={(e) => setKnowledgeUrl(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleImportUrl()}
              placeholder="https://tuweb.com"
              className="input flex-1 text-xs !py-1.5"
              disabled={importingUrl}
            />
            <button onClick={handleImportUrl} disabled={importingUrl || !knowledgeUrl.trim()} className="btn-secondary text-xs px-2.5 disabled:opacity-50">
              <Globe size={12} /> {importingUrl ? "..." : "Importar"}
            </button>
          </div>
          {knowledgeError && <p className="text-[10px] mb-2" style={{ color: "var(--danger)" }}>{knowledgeError}</p>}

          <label className="flex items-center gap-2 btn-secondary text-xs py-1.5 cursor-pointer w-full justify-center">
            <Upload size={14} />
            {uploading ? "Subiendo..." : "Subir archivo"}
            <input
              type="file"
              accept=".txt,.md,.csv,.pdf,.docx,.json"
              className="hidden"
              disabled={uploading}
              onChange={handleUploadKnowledge}
            />
          </label>
          <p className="text-[10px] mt-1" style={{ color: "var(--text-tertiary)" }}>PDF, DOCX, TXT, MD, CSV, JSON — max 10MB. La IA usa este conocimiento en todas sus respuestas.</p>
        </div>

        <div className="p-4 flex-1">
          <h4 className="text-sm font-medium mb-3" style={{ color: "var(--text-secondary)" }}>Agregar bloque</h4>
          <div className="space-y-1">
            {STEP_TYPES.map((type) => (
              <button
                key={type.value}
                onClick={() => handleAddStep(type.value)}
                className="w-full flex items-center gap-3 px-3 py-2 rounded-lg transition-colors text-left"
                style={{ color: "var(--text-primary)" }}
              >
                <type.icon size={16} style={{ color: "var(--text-tertiary)" }} />
                <div>
                  <p className="text-sm font-medium">{type.label}</p>
                  <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>{type.desc}</p>
                </div>
              </button>
            ))}
          </div>
        </div>

        <div className="p-4 border-t" style={{ borderColor: "var(--border-default)" }}>
          <button onClick={handleSave} disabled={saving} className="btn-primary w-full justify-center disabled:opacity-50">
            <Save size={16} /> {saving ? "Guardando..." : "Guardar cambios"}
          </button>
        </div>
      </div>

      {/* Center Panel - Steps & Promos */}
      <div className="flex-1 flex flex-col overflow-y-auto">
        <div className="p-4 border-b flex items-center justify-between flex-shrink-0 gap-3" style={{ borderColor: "var(--border-default)", background: "var(--bg-surface)" }}>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setCenterTab("flow")}
              className={`px-3 py-1.5 rounded text-sm font-medium transition-colors ${centerTab === "flow" ? "bg-[var(--accent)] text-white" : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"}`}
            >
              Flujo ({steps.length})
            </button>
            <button
              onClick={() => setCenterTab("promos")}
              className={`px-3 py-1.5 rounded text-sm font-medium flex items-center gap-1.5 transition-colors ${centerTab === "promos" ? "bg-[var(--accent)] text-white" : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"}`}
            >
              <Tag size={14} /> Promos por palabra clave ({promos.length})
            </button>
          </div>
          <span className="text-xs" style={{ color: "var(--text-tertiary)" }}>
            {centerTab === "flow" ? `${steps.length} paso${steps.length !== 1 ? "s" : ""}` : `${promos.filter((p) => p.isActive).length} activa${promos.filter((p) => p.isActive).length !== 1 ? "s" : ""}`}
          </span>
        </div>

        {centerTab === "promos" ? (
          <div className="p-4 space-y-4">
            <div className="card space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold" style={{ color: "var(--text-primary)" }}>
                  {promoForm.id ? "Editar promocion" : "Nueva promocion por palabra clave"}
                </h3>
                {promoForm.id && (
                  <button
                    onClick={() => setPromoForm({ name: "", category: "general", keywords: "", message: "", imageUrl: "", extraImages: [], aiContext: "", isActive: true })}
                    className="text-xs underline"
                    style={{ color: "var(--text-tertiary)" }}
                  >
                    Cancelar edicion
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs mb-1" style={{ color: "var(--text-tertiary)" }}>Nombre de la promo</label>
                  <input
                    value={promoForm.name}
                    onChange={(e) => setPromoForm((p) => ({ ...p, name: e.target.value }))}
                    placeholder="Ej: Oregano 60 caps Delivery Gratis"
                    className="input w-full text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs mb-1" style={{ color: "var(--text-tertiary)" }}>Nicho / tipo de producto</label>
                  <select
                    value={promoForm.category}
                    onChange={(e) => setPromoForm((p) => ({ ...p, category: e.target.value as "general" | "suplementos" | "hogar" }))}
                    className="input w-full text-sm"
                  >
                    <option value="general">General</option>
                    <option value="suplementos">Suplementos</option>
                    <option value="hogar">Hogar</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs mb-1" style={{ color: "var(--text-tertiary)" }}>Palabras clave / codigos (separados por coma)</label>
                  <input
                    value={promoForm.keywords}
                    onChange={(e) => setPromoForm((p) => ({ ...p, keywords: e.target.value }))}
                    placeholder="Ej: ORE, promo oregano, oregano delivery gratis"
                    className="input w-full text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs mb-1" style={{ color: "var(--text-tertiary)" }}>Imagen de la promo (sube una imagen o pega URL)</label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    value={promoForm.imageUrl}
                    onChange={(e) => setPromoForm((p) => ({ ...p, imageUrl: e.target.value }))}
                    placeholder="https://... o /uploads/..."
                    className="input flex-1 text-sm min-w-[200px]"
                  />
                  <label className="btn-secondary text-xs py-2 px-3 cursor-pointer flex items-center gap-1.5">
                    <ImageIcon size={14} />
                    {promoUploading ? "Subiendo..." : "Subir imagen"}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      disabled={promoUploading}
                      onChange={handleUploadPromoImage}
                    />
                  </label>
                </div>
                {promoForm.imageUrl && (
                  <div className="mt-2 flex items-center gap-2">
                    <img src={promoForm.imageUrl} alt="Preview promo" className="w-16 h-16 object-cover rounded border" style={{ borderColor: "var(--border-default)" }} />
                    <button onClick={() => setPromoForm((p) => ({ ...p, imageUrl: "" }))} className="text-xs text-[var(--danger)] hover:underline">
                      Quitar imagen
                    </button>
                  </div>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs" style={{ color: "var(--text-tertiary)" }}>
                    Galería adicional (opcional, máx. 4 fotos extra)
                  </label>
                  <label className={`btn-secondary text-xs py-1 px-2.5 flex items-center gap-1 ${promoForm.extraImages.length >= 4 ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}`}>
                    <ImageIcon size={13} />
                    {promoExtraUploading ? "Subiendo..." : `Subir fotos extra (${promoForm.extraImages.length}/4)`}
                    <input
                      type="file"
                      multiple
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      disabled={promoExtraUploading || promoForm.extraImages.length >= 4}
                      onChange={handleUploadPromoExtraImages}
                    />
                  </label>
                </div>
                {promoForm.extraImages.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {promoForm.extraImages.map((url, idx) => (
                      <div key={`${url}-${idx}`} className="relative">
                        <img src={url} alt={`Extra ${idx + 2}`} className="w-14 h-14 object-cover rounded border" style={{ borderColor: "var(--border-default)" }} />
                        <button
                          type="button"
                          onClick={() =>
                            setPromoForm((p) => ({
                              ...p,
                              extraImages: p.extraImages.filter((_, i) => i !== idx),
                            }))
                          }
                          className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-[var(--danger)] text-white flex items-center justify-center"
                          title="Quitar foto"
                        >
                          <X size={10} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs mb-1" style={{ color: "var(--text-tertiary)" }}>Mensaje inicial automatico (se envia junto a la imagen)</label>
                <textarea
                  value={promoForm.message}
                  onChange={(e) => setPromoForm((p) => ({ ...p, message: e.target.value }))}
                  placeholder="Ej: ¡Hola! Gracias por consultar la promo de *Aceite de Oregano* con *delivery gratis en Asuncion y alrededores*..."
                  className="input w-full text-sm min-h-[80px] resize-y"
                />
              </div>

              <div>
                <label className="block text-xs mb-1" style={{ color: "var(--text-tertiary)" }}>Reglas adicionales para la IA en esta promo (opcional)</label>
                <textarea
                  value={promoForm.aiContext}
                  onChange={(e) => setPromoForm((p) => ({ ...p, aiContext: e.target.value }))}
                  placeholder="Ej: Esta promo incluye delivery gratis en Asuncion y alrededores desde 1 unidad. Si es del interior va por encomienda."
                  className="input w-full text-sm min-h-[60px] resize-y"
                />
              </div>

              {promoError && <p className="text-xs" style={{ color: "var(--danger)" }}>{promoError}</p>}

              <div className="flex justify-end">
                <button onClick={handleSavePromo} disabled={promoSaving} className="btn-primary text-sm disabled:opacity-50">
                  <Plus size={14} /> {promoSaving ? "Guardando..." : promoForm.id ? "Actualizar promo" : "Guardar promo"}
                </button>
              </div>
            </div>

            {promos.length === 0 ? (
              <div className="card text-center py-8">
                <Tag size={32} className="mx-auto mb-2" style={{ color: "var(--text-tertiary)", opacity: 0.4 }} />
                <p className="text-sm" style={{ color: "var(--text-tertiary)" }}>Todavia no hay promos configuradas para este bot.</p>
              </div>
            ) : (
              <div className="space-y-3">
                {promos.map((promo) => (
                  <div key={promo.id} className="card flex items-start gap-3">
                    {promo.imageUrl ? (
                      <img src={promo.imageUrl} alt={promo.name} className="w-16 h-16 object-cover rounded flex-shrink-0 border" style={{ borderColor: "var(--border-default)" }} />
                    ) : (
                      <div className="w-16 h-16 rounded flex items-center justify-center flex-shrink-0" style={{ background: "var(--bg-hover)", color: "var(--text-tertiary)" }}>
                        <ImageIcon size={20} />
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-sm" style={{ color: "var(--text-primary)" }}>{promo.name}</span>
                        <span className={`text-[10px] px-2 py-0.5 rounded-full ${promo.isActive ? "bg-emerald-500/15 text-emerald-400" : "bg-zinc-500/15 text-zinc-400"}`}>
                          {promo.isActive ? "Activa" : "Pausada"}
                        </span>
                        {promo.category && promo.category !== "general" && (
                          <span className={`text-[10px] px-2 py-0.5 rounded-full ${promo.category === "suplementos" ? "bg-sky-500/15 text-sky-400" : "bg-amber-500/15 text-amber-400"}`}>
                            {promo.category === "suplementos" ? "Suplementos" : "Hogar"}
                          </span>
                        )}
                        {Array.isArray(promo.extraImages) && promo.extraImages.length > 0 && (
                          <span className="pill text-[10px]">+{promo.extraImages.length} {promo.extraImages.length === 1 ? "foto" : "fotos"}</span>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1 mt-1">
                        {(promo.keywords || []).map((kw: string, i: number) => (
                          <span key={i} className="pill text-[11px]">{kw}</span>
                        ))}
                      </div>
                      <p className="text-xs mt-1.5 whitespace-pre-line line-clamp-2" style={{ color: "var(--text-secondary)" }}>{promo.message}</p>
                      {promo.aiContext && (
                        <p className="text-[11px] mt-1" style={{ color: "var(--text-tertiary)" }}>IA: {promo.aiContext}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-1 flex-shrink-0">
                      <button
                        onClick={() => handleTogglePromo(promo)}
                        className="btn-secondary text-xs py-1 px-2"
                        title={promo.isActive ? "Pausar promo" : "Activar promo"}
                      >
                        {promo.isActive ? "Pausar" : "Activar"}
                      </button>
                      <button
                        onClick={() =>
                          setPromoForm({
                            id: promo.id,
                            name: promo.name,
                            category: promo.category === "suplementos" || promo.category === "hogar" ? promo.category : "general",
                            keywords: (promo.keywords || []).join(", "),
                            message: promo.message,
                            imageUrl: promo.imageUrl || "",
                            extraImages: Array.isArray(promo.extraImages) ? promo.extraImages : [],
                            aiContext: promo.aiContext || "",
                            isActive: promo.isActive,
                          })
                        }
                        className="btn-icon"
                        title="Editar"
                      >
                        <Edit3 size={13} />
                      </button>
                      <button
                        onClick={() => handleDeletePromo(promo.id)}
                        className="btn-icon hover:!bg-[var(--danger-muted)] hover:!text-[var(--danger)]"
                        title="Eliminar"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : steps.length === 0 ? (
          <div className="flex-1 flex items-center justify-center">
            <div className="text-center">
              <MessageSquare size={48} style={{ color: "var(--text-tertiary)", opacity: 0.3 }} className="mx-auto mb-4" />
              <p style={{ color: "var(--text-tertiary)" }}>Agrega bloques desde el panel izquierdo</p>
            </div>
          </div>
        ) : (
          <div className="p-4 space-y-3">
            {steps.map((step, index) => (
              <StepCard
                key={step.id}
                step={step}
                index={index}
                isSelected={selectedStep?.id === step.id}
                onSelect={() => setSelectedStep(step)}
                onUpdate={(updates) => handleUpdateStep(step.id, updates)}
                onDelete={() => handleDeleteStep(step.id)}
                botId={id!}
                onRefresh={fetchBotData}
                aiConfigs={aiConfigs}
              />
            ))}
          </div>
        )}
      </div>

      {/* Right Panel - WhatsApp Preview */}
      <div className="w-80 flex flex-col flex-shrink-0" style={{ background: "var(--bg-surface)", borderLeft: "1px solid var(--border-default)" }}>
        <div className="p-4 border-b flex items-center gap-2 flex-shrink-0" style={{ borderColor: "var(--border-default)" }}>
          <Eye size={18} style={{ color: "var(--text-tertiary)" }} />
          <h3 className="text-sm font-medium" style={{ color: "var(--text-primary)" }}>Vista previa WhatsApp</h3>
        </div>
        <div className="flex-1 overflow-y-auto p-4" style={{ background: "var(--chat-bg)" }}>
          <div className="flex items-center gap-3 mb-4 pb-3 border-b" style={{ borderColor: "rgba(255,255,255,0.1)" }}>
            <div className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold text-white" style={{ background: "var(--accent)" }}>
              {bot.name.charAt(0)}
            </div>
            <div>
              <p className="text-sm font-medium text-white">{bot.name}</p>
              <p className="text-xs" style={{ color: "var(--accent)" }}>en linea</p>
            </div>
          </div>

          <div className="space-y-2">
            {steps.map((step) => (
              <div key={step.id}>
                <div className="bubble-out mb-1">
                  {step.stepType === "TEXT" && step.message && (
                    <p className="text-sm whitespace-pre-wrap">{step.message}</p>
                  )}
                  {step.stepType === "AI_AGENT" && (
                    <div className="flex items-center gap-2"><Bot size={14} /><p className="text-sm">Agente de IA activo</p></div>
                  )}
                  {step.stepType === "HTTP_REQUEST" && (
                    <div className="flex items-center gap-2"><Globe size={14} /><p className="text-sm">Peticion HTTP</p></div>
                  )}
                  {step.stepType === "SILENCE" && (
                    <div className="flex items-center gap-2"><Clock size={14} /><p className="text-sm">Silenciado {step.waitSeconds}s</p></div>
                  )}
                  {step.stepType === "INTENT" && (
                    <div className="flex items-center gap-2"><Brain size={14} /><p className="text-sm">Deteccion de intencion</p></div>
                  )}
                  {step.stepType === "VOICE_AI" && (
                    <div className="flex items-center gap-2"><Volume2 size={14} /><p className="text-sm">Transcripcion de voz</p></div>
                  )}
                  {!step.message && !["TEXT", "AI_AGENT", "HTTP_REQUEST", "SILENCE", "INTENT", "VOICE_AI"].includes(step.stepType) && (
                    <p className="text-sm italic" style={{ color: "rgba(255,255,255,0.7)" }}>{STEP_TYPES.find((t) => t.value === step.stepType)?.label}</p>
                  )}
                </div>
                {step.waitSeconds > 0 && (
                  <div className="flex items-center gap-1 text-xs mx-2 mb-1" style={{ color: "rgba(255,255,255,0.4)" }}>
                    <Clock size={10} /> Espera {step.waitSeconds}s
                  </div>
                )}
                {step.responseType && step.responseType !== "NONE" && (
                  <div className="text-center my-2">
                    <span className="text-xs italic" style={{ color: "rgba(255,255,255,0.4)" }}>...esperamos respuesta</span>
                  </div>
                )}
              </div>
            ))}
            {steps.length === 0 && (
              <div className="text-center py-8">
                <p className="text-sm" style={{ color: "rgba(255,255,255,0.3)" }}>Agrega pasos para ver la vista previa</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function StepCard({ step, index, isSelected, onSelect, onUpdate, onDelete, botId, onRefresh, aiConfigs }: {
  step: FlowStep;
  index: number;
  isSelected: boolean;
  onSelect: () => void;
  onUpdate: (updates: any) => void;
  onDelete: () => void;
  botId: string;
  onRefresh: () => Promise<void>;
  aiConfigs: any[];
}) {
  const [expanded, setExpanded] = useState(true);
  const typeInfo = STEP_TYPES.find((t) => t.value === step.stepType);

  return (
    <div
      className={`card cursor-pointer transition-all ${isSelected ? "!border-[var(--accent)]" : ""}`}
      onClick={onSelect}
    >
      <div className="flex items-center gap-3 mb-3">
        <GripVertical size={16} style={{ color: "var(--text-tertiary)", opacity: 0.4 }} />
        <span className="text-xs font-mono" style={{ color: "var(--text-tertiary)" }}>#{index + 1}</span>
        {typeInfo && <typeInfo.icon size={16} style={{ color: "var(--accent)" }} />}
        <span className="text-sm font-medium flex-1" style={{ color: "var(--text-primary)" }}>{typeInfo?.label}</span>
        <button onClick={(e) => { e.stopPropagation(); onDelete(); }} className="btn-icon hover:!bg-[var(--danger-muted)] hover:!text-[var(--danger)]">
          <Trash2 size={12} />
        </button>
        <button onClick={(e) => { e.stopPropagation(); setExpanded(!expanded); }} className="btn-icon">
          <ChevronDown size={12} className={`transition-transform ${expanded ? "" : "-rotate-90"}`} />
        </button>
      </div>

      {expanded && (
        <div className="space-y-3">
          {step.stepType === "TEXT" && (
            <div>
              <label className="block text-xs mb-1" style={{ color: "var(--text-tertiary)" }}>Mensaje</label>
              <textarea
                value={step.message || ""}
                onChange={(e) => onUpdate({ message: e.target.value })}
                onClick={(e) => e.stopPropagation()}
                className="input w-full text-sm min-h-[80px] resize-y"
                placeholder="Escribe el mensaje..."
              />
            </div>
          )}

          {step.stepType === "AI_AGENT" && (
            <div>
              <label className="block text-xs mb-1" style={{ color: "var(--text-tertiary)" }}>Modelo de IA</label>
              <select
                value={step.config?.configId || ""}
                onChange={(e) => onUpdate({ config: { ...step.config, configId: e.target.value } })}
                onClick={(e) => e.stopPropagation()}
                className="input w-full text-sm mb-2"
              >
                <option value="">Usar IA por defecto</option>
                {aiConfigs.map((cfg) => (
                  <option key={cfg.id} value={cfg.id}>{cfg.name} ({cfg.provider} - {cfg.model})</option>
                ))}
              </select>
              <label className="block text-xs mb-1" style={{ color: "var(--text-tertiary)" }}>System Prompt</label>
              <textarea
                value={step.config?.systemPrompt || ""}
                onChange={(e) => onUpdate({ config: { ...step.config, systemPrompt: e.target.value } })}
                onClick={(e) => e.stopPropagation()}
                className="input w-full text-sm min-h-[80px] resize-y"
                placeholder="Define la personalidad del agente..."
              />
              <label className="block text-xs mb-1 mt-2" style={{ color: "var(--text-tertiary)" }}>Max turnos antes de escalar</label>
              <input
                type="number"
                value={step.config?.maxTurns || 5}
                onChange={(e) => onUpdate({ config: { ...step.config, maxTurns: parseInt(e.target.value) } })}
                onClick={(e) => e.stopPropagation()}
                className="input w-full text-sm"
              />
            </div>
          )}

          {step.stepType === "HTTP_REQUEST" && (
            <div className="space-y-2">
              <div className="flex gap-2">
                <select
                  value={step.config?.method || "GET"}
                  onChange={(e) => onUpdate({ config: { ...step.config, method: e.target.value } })}
                  onClick={(e) => e.stopPropagation()}
                  className="input text-sm w-24"
                >
                  <option value="GET">GET</option>
                  <option value="POST">POST</option>
                  <option value="PUT">PUT</option>
                  <option value="DELETE">DELETE</option>
                </select>
                <input
                  value={step.config?.url || ""}
                  onChange={(e) => onUpdate({ config: { ...step.config, url: e.target.value } })}
                  onClick={(e) => e.stopPropagation()}
                  className="input flex-1 text-sm"
                  placeholder="https://api.ejemplo.com"
                />
              </div>
              <div>
                <label className="block text-xs mb-1" style={{ color: "var(--text-tertiary)" }}>Headers (JSON)</label>
                <textarea
                  value={JSON.stringify(step.config?.headers || {}, null, 2)}
                  onChange={(e) => {
                    try { onUpdate({ config: { ...step.config, headers: JSON.parse(e.target.value) } }); } catch {}
                  }}
                  onClick={(e) => e.stopPropagation()}
                  className="input w-full text-xs font-mono min-h-[60px] resize-y"
                />
              </div>
            </div>
          )}

          {step.stepType === "SILENCE" && (
            <div>
              <label className="block text-xs mb-1" style={{ color: "var(--text-tertiary)" }}>Silenciar por (segundos)</label>
              <input type="number" value={step.waitSeconds} onChange={(e) => onUpdate({ waitSeconds: parseInt(e.target.value) || 0 })} onClick={(e) => e.stopPropagation()} className="input w-full text-sm" />
            </div>
          )}

          {step.stepType === "INTENT" && (
            <div>
              <p className="text-xs mb-2" style={{ color: "var(--text-tertiary)" }}>Define las intenciones posibles</p>
              <div className="rounded-lg p-2 mb-3 text-xs" style={{ background: "var(--accent-muted)", color: "var(--accent)" }}>
                La IA analiza el mensaje y lo rutea a la intencion mas probable. Crea una ruta por cada variante de producto o caso de uso. Ej: "citrato" / "quelado" / "cloruro".
              </div>
              {<IntentRoutesEditor botId={botId} stepId={step.id} routes={step.intentRoutes} onRefresh={onRefresh} />}
            </div>
          )}

          {step.stepType !== "SILENCE" && (
            <div>
              <label className="block text-xs mb-1" style={{ color: "var(--text-tertiary)" }}>Tiempo de espera (segundos)</label>
              <input type="number" value={step.waitSeconds} onChange={(e) => onUpdate({ waitSeconds: parseInt(e.target.value) || 0 })} onClick={(e) => e.stopPropagation()} className="input w-full text-sm" min="0" />
            </div>
          )}

          <div>
            <label className="block text-xs mb-1" style={{ color: "var(--text-tertiary)" }}>Tipo de respuesta</label>
            <select value={step.responseType || "NONE"} onChange={(e) => onUpdate({ responseType: e.target.value })} onClick={(e) => e.stopPropagation()} className="input w-full text-sm">
              {RESPONSE_TYPES.map((rt) => (<option key={rt.value} value={rt.value}>{rt.label}</option>))}
            </select>
          </div>

          {step.responseType === "FREE_TEXT" && (
            <div>
              <label className="block text-xs mb-1" style={{ color: "var(--text-tertiary)" }}>Variable para capturar</label>
              <input value={step.responseCapture || ""} onChange={(e) => onUpdate({ responseCapture: e.target.value })} onClick={(e) => e.stopPropagation()} className="input w-full text-sm" placeholder="ej: nombre_usuario" />
            </div>
          )}

          <div>
            <label className="block text-xs mb-1" style={{ color: "var(--text-tertiary)" }}>Imagen, Video o Archivo</label>
            <div className="flex items-center gap-2">
              <label className="btn-secondary text-sm cursor-pointer">
                <ImageIcon size={16} /> Subir archivo
                <input type="file" accept="image/*,video/*,.pdf" className="hidden" onChange={(e) => { const file = e.target.files?.[0]; if (file) alert("Upload de archivos se implementara en Fase 3"); }} />
              </label>
              {step.media && <span className="text-xs" style={{ color: "var(--text-tertiary)" }}>{step.media.fileName}</span>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function IntentRoutesEditor({ botId, stepId, routes, onRefresh }: { botId: string; stepId: string; routes: any[]; onRefresh: () => void }) {
  const [newLabel, setNewLabel] = useState("");
  const [newSamples, setNewSamples] = useState("");

  async function addRoute() {
    if (!newLabel.trim()) return;
    const samples = newSamples.split(",").map((s) => s.trim()).filter(Boolean);
    await api.post(`/api/bots/${botId}/steps/${stepId}/intents`, { label: newLabel.trim(), samples });
    setNewLabel("");
    setNewSamples("");
    onRefresh();
  }

  return (
    <div className="space-y-2">
      {routes.map((route: any) => (
        <div key={route.id} className="rounded-lg p-2" style={{ background: "var(--bg-elevated)" }}>
          <p className="text-sm font-medium" style={{ color: "var(--text-primary)" }}>{route.label}</p>
          {route.samples.length > 0 && <p className="text-xs mt-1" style={{ color: "var(--text-tertiary)" }}>{route.samples.join(", ")}</p>}
        </div>
      ))}
      <div className="space-y-2 pt-2 border-t" style={{ borderColor: "var(--border-hover)" }}>
        <input value={newLabel} onChange={(e) => setNewLabel(e.target.value)} className="input w-full text-xs" placeholder="Label (ej: quiere comprar)" />
        <input value={newSamples} onChange={(e) => setNewSamples(e.target.value)} className="input w-full text-xs" placeholder="Frases de ejemplo (separadas por coma)" />
        <button onClick={addRoute} className="btn-secondary text-xs py-1 px-3">Agregar intencion</button>
      </div>
    </div>
  );
}
