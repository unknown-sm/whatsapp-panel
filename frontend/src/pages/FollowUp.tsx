import { useState, useEffect } from "react";
import api from "../services/api";
import { Plus, Trash2, Clock, TrendingUp, Bot, ShoppingBag, Megaphone, MessageCircle } from "lucide-react";

type WindowScope = "all" | "window_24h" | "fep_72h";

interface FollowUpRule {
  id: string;
  botId: string;
  delayHours: number;
  maxAttempts: number;
  message: string;
  templateId?: string | null;
  windowScope?: WindowScope;
  isActive: boolean;
}

interface ApprovedTemplate {
  id: string;
  name: string;
  category: string;
  bodyText: string;
}

interface BotItem {
  id: string;
  name: string;
}

const SCOPE_META: Record<WindowScope, { label: string; shortLabel: string; hint: string; badgeClass: string }> = {
  fep_72h: {
    label: "Anuncios CTWA (72h)",
    shortLabel: "Anuncios 72h",
    hint: "Para clientes que entran por publicidad de Meta (3 días de texto libre gratis). Ej: cada 18h o 24h.",
    badgeClass: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30",
  },
  window_24h: {
    label: "Orgánicos (24h)",
    shortLabel: "Orgánicos 24h",
    hint: "Para clientes que escriben directo sin anuncio (ventana de 24h). Ej: cada 4h o 6h.",
    badgeClass: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  },
  all: {
    label: "Todos (24h y 72h)",
    shortLabel: "Todos 24h/72h",
    hint: "Regla de respaldo: se aplica si no hay una regla específica para la ventana del cliente.",
    badgeClass: "bg-zinc-500/15 text-zinc-300 border-zinc-500/30",
  },
};

export default function FollowUp() {
  const [rules, setRules] = useState<FollowUpRule[]>([]);
  const [bots, setBots] = useState<BotItem[]>([]);
  const [templates, setTemplates] = useState<ApprovedTemplate[]>([]);
  const [stats, setStats] = useState<any[]>([]);
  const [scopeFilter, setScopeFilter] = useState<"all_filter" | WindowScope>("all_filter");
  const [showCreate, setShowCreate] = useState(false);
  const [newRule, setNewRule] = useState<{
    botId: string;
    windowScope: WindowScope;
    delayHours: number;
    maxAttempts: number;
    message: string;
    templateId: string;
    isActive: boolean;
  }>({
    botId: "",
    windowScope: "fep_72h",
    delayHours: 18,
    maxAttempts: 3,
    message: "",
    templateId: "",
    isActive: true,
  });
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => { fetchData(); }, []);

  async function fetchData() {
    setLoading(true);
    try {
      const [rulesRes, botsRes, statsRes, tplRes] = await Promise.all([
        api.get("/api/followup"),
        api.get("/api/bots"),
        api.get("/api/followup/stats"),
        api.get("/api/templates/approved").catch(() => ({ data: { templates: [] } })),
      ]);
      setRules(rulesRes.data.rules || []);
      setBots(botsRes.data.bots || []);
      setStats(statsRes.data.stats || []);
      setTemplates(tplRes.data.templates || []);
    } finally { setLoading(false); }
  }

  function handleScopeChange(scope: WindowScope) {
    const suggestedDelay = scope === "fep_72h" ? 18 : scope === "window_24h" ? 4 : 12;
    const suggestedAttempts = scope === "fep_72h" ? 3 : 2;
    setNewRule((prev) => ({
      ...prev,
      windowScope: scope,
      delayHours: suggestedDelay,
      maxAttempts: suggestedAttempts,
    }));
  }

  async function handleCreate() {
    if (!newRule.botId || !newRule.message) return;
    setSaving(true);
    try {
      await api.post("/api/followup", {
        ...newRule,
        templateId: newRule.templateId || undefined,
      });
      setNewRule({
        botId: "",
        windowScope: "fep_72h",
        delayHours: 18,
        maxAttempts: 3,
        message: "",
        templateId: "",
        isActive: true,
      });
      setShowCreate(false);
      fetchData();
    } finally { setSaving(false); }
  }

  async function handleToggle(rule: FollowUpRule) {
    await api.put(`/api/followup/${rule.id}`, { isActive: !rule.isActive });
    fetchData();
  }

  async function handleDelete(id: string) {
    if (confirm("Eliminar esta regla?")) {
      await api.delete(`/api/followup/${id}`);
      fetchData();
    }
  }

  const filteredRules = rules.filter((r) => {
    if (scopeFilter === "all_filter") return true;
    return (r.windowScope || "all") === scopeFilter;
  });

  if (loading) return <div className="p-4" style={{ color: "var(--text-tertiary)" }}>Cargando...</div>;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Seguimiento</h1>
          <p>Re-engagement automático diferenciado para Anuncios CTWA (72h) y Orgánicos (24h)</p>
        </div>
        <button onClick={() => setShowCreate(!showCreate)} className="btn-primary">
          <Plus size={18} /> Nueva Regla
        </button>
      </div>

      {/* Guía rápida de ventanas 72h vs 24h */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-5">
        <div className="card p-3.5 flex items-start gap-3">
          <Megaphone size={18} className="text-indigo-400 flex-shrink-0 mt-0.5" />
          <div className="text-xs leading-relaxed">
            <p className="font-semibold text-ink mb-0.5">Anuncios CTWA — Ventana gratuita de 72 horas</p>
            <p className="text-ink-3">Quienes entran por publicidad tienen 3 días completos de texto libre sin plantillas. Ideal para 2–3 intentos espaciados (ej. cada 18h o 24h).</p>
          </div>
        </div>
        <div className="card p-3.5 flex items-start gap-3">
          <MessageCircle size={18} className="text-amber-400 flex-shrink-0 mt-0.5" />
          <div className="text-xs leading-relaxed">
            <p className="font-semibold text-ink mb-0.5">Orgánicos — Ventana gratuita de 24 horas</p>
            <p className="text-ink-3">Quienes escriben directo tienen 24h de texto libre. Ideal para 1–2 intentos más cortos (ej. a las 4h y 16h) antes del cierre.</p>
          </div>
        </div>
      </div>

      {stats.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
          {stats.map((stat) => {
            const scope: WindowScope = stat.windowScope || "all";
            const meta = SCOPE_META[scope] || SCOPE_META.all;
            return (
              <div key={stat.ruleId} className="card">
                <div className="flex items-center justify-between gap-2 mb-2.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <Bot size={18} style={{ color: "var(--accent)" }} className="flex-shrink-0" />
                    <span className="text-sm font-medium truncate" style={{ color: "var(--text-primary)" }}>{stat.botName}</span>
                  </div>
                  <span className={`text-[10px] px-2 py-0.5 rounded-full border font-medium flex-shrink-0 ${meta.badgeClass}`}>
                    {meta.shortLabel}
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-2 text-center">
                  <div>
                    <p className="text-base font-bold" style={{ color: "var(--text-primary)" }}>{stat.totalAttempts}</p>
                    <p className="text-[11px]" style={{ color: "var(--text-tertiary)" }}>Enviados</p>
                  </div>
                  <div>
                    <p className="text-base font-bold" style={{ color: "var(--accent)" }}>{stat.reEngaged}</p>
                    <p className="text-[11px]" style={{ color: "var(--text-tertiary)" }}>Resp.</p>
                  </div>
                  <div>
                    <p className="text-base font-bold" style={{ color: "var(--warning)" }}>{stat.rate}%</p>
                    <p className="text-[11px]" style={{ color: "var(--text-tertiary)" }}>Tasa</p>
                  </div>
                  <div>
                    <p className="text-base font-bold text-emerald-400">{stat.convertedOrders || 0}</p>
                    <p className="text-[11px]" style={{ color: "var(--text-tertiary)" }}>Ventas</p>
                  </div>
                </div>
                {(stat.convertedValue || 0) > 0 && (
                  <p className="text-[11px] text-emerald-400/90 text-right mt-2 font-medium">
                    Gs. {Math.round(stat.convertedValue).toLocaleString("es-PY")} recuperados
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {showCreate && (
        <div className="card mb-6" style={{ borderColor: "var(--accent-muted)" }}>
          <h3 className="text-lg font-semibold mb-4" style={{ color: "var(--text-primary)" }}>Nueva regla de seguimiento</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm mb-1" style={{ color: "var(--text-secondary)" }}>Bot</label>
              <select value={newRule.botId} onChange={(e) => setNewRule({ ...newRule, botId: e.target.value })} className="input">
                <option value="">Seleccionar bot...</option>
                {bots.map((b) => (<option key={b.id} value={b.id}>{b.name}</option>))}
              </select>
            </div>
            <div>
              <label className="block text-sm mb-1" style={{ color: "var(--text-secondary)" }}>Tipo de ventana / origen</label>
              <select
                value={newRule.windowScope}
                onChange={(e) => handleScopeChange(e.target.value as WindowScope)}
                className="input"
              >
                <option value="fep_72h">Anuncios CTWA (72h gratis)</option>
                <option value="window_24h">Orgánicos (24h gratis)</option>
                <option value="all">Todos (respaldo 24h y 72h)</option>
              </select>
              <p className="text-xs mt-1" style={{ color: "var(--text-tertiary)" }}>
                {SCOPE_META[newRule.windowScope].hint}
              </p>
            </div>
            <div>
              <label className="block text-sm mb-1" style={{ color: "var(--text-secondary)" }}>Horas de inactividad (0.05 = 3 min, para pruebas)</label>
              <input type="number" value={newRule.delayHours} onChange={(e) => setNewRule({ ...newRule, delayHours: parseFloat(e.target.value) || 0.05 })} className="input" min="0.017" step="0.5" />
            </div>
            <div>
              <label className="block text-sm mb-1" style={{ color: "var(--text-secondary)" }}>Max intentos</label>
              <input type="number" value={newRule.maxAttempts} onChange={(e) => setNewRule({ ...newRule, maxAttempts: parseInt(e.target.value) || 1 })} className="input" min="1" max="5" />
            </div>
            <div className="md:col-span-2">
              <label className="block text-sm mb-1" style={{ color: "var(--text-secondary)" }}>Mensaje base de seguimiento (dentro de ventana gratuita 24h / 72h)</label>
              <textarea value={newRule.message} onChange={(e) => setNewRule({ ...newRule, message: e.target.value })} className="input min-h-[60px]" placeholder="Hola, te escribía por si te quedó alguna duda sobre el producto..." />
              <p className="text-xs mt-1" style={{ color: "var(--text-tertiary)" }}>
                El CRM personaliza el saludo con el nombre del cliente, el producto consultado y varía el texto automáticamente entre intentos.
              </p>
            </div>
            <div className="md:col-span-2">
              <label className="block text-sm mb-1" style={{ color: "var(--text-secondary)" }}>Template aprobado fuera de ventana gratuita (opcional)</label>
              <select value={newRule.templateId} onChange={(e) => setNewRule({ ...newRule, templateId: e.target.value })} className="input">
                <option value="">Sin template (solo enviar dentro de ventana gratuita 24h / 72h)</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>{t.name} ({t.category})</option>
                ))}
              </select>
              <p className="text-xs mt-1" style={{ color: "var(--text-tertiary)" }}>
                Si el template usa variables de nombre, producto y precio, el CRM las completará automáticamente desde la promo activa o pedido del cliente.
              </p>
            </div>
          </div>
          <div className="flex gap-2 mt-4">
            <button onClick={handleCreate} disabled={saving || !newRule.botId || !newRule.message} className="btn-primary disabled:opacity-50">{saving ? "Guardando..." : "Crear Regla"}</button>
            <button onClick={() => setShowCreate(false)} className="btn-secondary">Cancelar</button>
          </div>
        </div>
      )}

      {/* Filtro por ventana */}
      {rules.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 mb-4">
          {[
            { key: "all_filter", label: `Todas (${rules.length})` },
            { key: "fep_72h", label: `Anuncios 72h (${rules.filter((r) => (r.windowScope || "all") === "fep_72h").length})` },
            { key: "window_24h", label: `Orgánicos 24h (${rules.filter((r) => (r.windowScope || "all") === "window_24h").length})` },
            { key: "all", label: `Generales (${rules.filter((r) => (r.windowScope || "all") === "all").length})` },
          ].map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setScopeFilter(tab.key as any)}
              className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors ${
                scopeFilter === tab.key
                  ? "bg-accent text-white border-accent"
                  : "border-border text-ink-2 hover:text-ink"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      {filteredRules.length === 0 ? (
        <div className="card text-center py-12">
          <Clock size={48} className="mx-auto mb-4" style={{ color: "var(--text-tertiary)", opacity: 0.3 }} />
          <p style={{ color: "var(--text-tertiary)" }}>
            {rules.length === 0 ? "No hay reglas de seguimiento. ¡Creá la primera!" : "No hay reglas para este tipo de ventana."}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredRules.map((rule) => {
            const bot = bots.find((b) => b.id === rule.botId);
            const stat = stats.find((s) => s.ruleId === rule.id);
            const linkedTemplate = rule.templateId ? templates.find((t) => t.id === rule.templateId) : null;
            const scope: WindowScope = rule.windowScope || "all";
            const scopeMeta = SCOPE_META[scope] || SCOPE_META.all;
            return (
              <div key={rule.id} className={`card ${!rule.isActive ? "opacity-60" : ""}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 mb-2">
                      <span className={`status-dot ${rule.isActive ? "status-online" : "status-offline"}`} />
                      <span className="text-sm font-medium" style={{ color: "var(--text-primary)" }}>{bot?.name || "Bot eliminado"}</span>
                      <span className={`text-[11px] px-2 py-0.5 rounded-full border font-medium ${scopeMeta.badgeClass}`}>
                        {scopeMeta.label}
                      </span>
                      <span className="text-[11px] px-2 py-0.5 rounded-full border border-border text-ink-3">
                        {linkedTemplate
                          ? `Template: ${linkedTemplate.name}`
                          : rule.templateId
                            ? "Template vinculado"
                            : scope === "fep_72h"
                              ? "Texto libre 72h"
                              : scope === "window_24h"
                                ? "Texto libre 24h"
                                : "Ventana gratuita (24h / 72h)"}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-4 text-sm" style={{ color: "var(--text-tertiary)" }}>
                      <span className="flex items-center gap-1"><Clock size={14} /> Cada {rule.delayHours}h</span>
                      <span>Max {rule.maxAttempts} intentos</span>
                      {stat && (
                        <>
                          <span className="flex items-center gap-1" style={{ color: "var(--accent)" }}>
                            <TrendingUp size={14} /> {stat.rate}% respondieron
                          </span>
                          <span className="flex items-center gap-1 text-emerald-400">
                            <ShoppingBag size={14} /> {stat.convertedOrders || 0} ventas ({stat.conversionRate || 0}%)
                          </span>
                        </>
                      )}
                    </div>
                    <p className="text-sm mt-2 p-2 rounded-lg" style={{ color: "var(--text-secondary)", background: "var(--bg-muted)" }}>{rule.message}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleToggle(rule)}
                      className="relative w-11 h-6 rounded-full transition-colors flex-shrink-0"
                      style={{ background: rule.isActive ? "var(--accent)" : "var(--bg-hover)" }}
                      aria-label={rule.isActive ? "Pausar regla" : "Activar regla"}
                    >
                      <span
                        className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow-sm transition-transform ${
                          rule.isActive ? "translate-x-5" : "translate-x-0"
                        }`}
                      />
                    </button>
                    <button onClick={() => handleDelete(rule.id)} className="btn-icon !w-9 !h-9 text-ink-3 hover:text-danger" title="Eliminar regla">
                      <Trash2 size={16} />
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
