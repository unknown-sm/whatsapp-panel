import { useState, useEffect } from "react";
import api from "../services/api";
import { Plus, Trash2, Clock, TrendingUp, Bot } from "lucide-react";

interface FollowUpRule {
  id: string;
  botId: string;
  delayHours: number;
  maxAttempts: number;
  message: string;
  templateId?: string | null;
  isActive: boolean;
}

interface ApprovedTemplate {
  id: string;
  name: string;
  category: string;
  bodyText: string;
}

interface Bot {
  id: string;
  name: string;
}

export default function FollowUp() {
  const [rules, setRules] = useState<FollowUpRule[]>([]);
  const [bots, setBots] = useState<Bot[]>([]);
  const [templates, setTemplates] = useState<ApprovedTemplate[]>([]);
  const [stats, setStats] = useState<any[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [newRule, setNewRule] = useState({ botId: "", delayHours: 24, maxAttempts: 3, message: "", templateId: "", isActive: true });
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
      setRules(rulesRes.data.rules);
      setBots(botsRes.data.bots);
      setStats(statsRes.data.stats);
      setTemplates(tplRes.data.templates || []);
    } finally { setLoading(false); }
  }

  async function handleCreate() {
    if (!newRule.botId || !newRule.message) return;
    setSaving(true);
    try {
      await api.post("/api/followup", {
        ...newRule,
        templateId: newRule.templateId || undefined,
      });
      setNewRule({ botId: "", delayHours: 24, maxAttempts: 3, message: "", templateId: "", isActive: true });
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

  if (loading) return <div className="p-4" style={{ color: "var(--text-tertiary)" }}>Cargando...</div>;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Seguimiento</h1>
          <p>Re-engagement automatico de contactos inactivos</p>
        </div>
        <button onClick={() => setShowCreate(!showCreate)} className="btn-primary">
          <Plus size={18} /> Nueva Regla
        </button>
      </div>

      {stats.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
          {stats.map((stat) => (
            <div key={stat.ruleId} className="card">
              <div className="flex items-center gap-3 mb-2">
                <Bot size={20} style={{ color: "var(--accent)" }} />
                <span className="text-sm font-medium" style={{ color: "var(--text-primary)" }}>{stat.botName}</span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div>
                  <p className="text-lg font-bold" style={{ color: "var(--text-primary)" }}>{stat.totalAttempts}</p>
                  <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>Intentos</p>
                </div>
                <div>
                  <p className="text-lg font-bold" style={{ color: "var(--accent)" }}>{stat.reEngaged}</p>
                  <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>Re-engaged</p>
                </div>
                <div>
                  <p className="text-lg font-bold" style={{ color: "var(--warning)" }}>{stat.rate}%</p>
                  <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>Tasa</p>
                </div>
              </div>
            </div>
          ))}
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
              <label className="block text-sm mb-1" style={{ color: "var(--text-secondary)" }}>Horas de inactividad (0.05 = 3 min, para pruebas)</label>
              <input type="number" value={newRule.delayHours} onChange={(e) => setNewRule({ ...newRule, delayHours: parseFloat(e.target.value) || 0.05 })} className="input" min="0.017" step="0.05" />
            </div>
            <div>
              <label className="block text-sm mb-1" style={{ color: "var(--text-secondary)" }}>Max intentos</label>
              <input type="number" value={newRule.maxAttempts} onChange={(e) => setNewRule({ ...newRule, maxAttempts: parseInt(e.target.value) })} className="input" min="1" max="5" />
            </div>
            <div>
              <label className="block text-sm mb-1" style={{ color: "var(--text-secondary)" }}>Mensaje de seguimiento (dentro de ventana 24h)</label>
              <textarea value={newRule.message} onChange={(e) => setNewRule({ ...newRule, message: e.target.value })} className="input min-h-[60px]" placeholder="Hola, notamos que no respondiste..." />
            </div>
            <div className="md:col-span-2">
              <label className="block text-sm mb-1" style={{ color: "var(--text-secondary)" }}>Template aprobado fuera de ventana 24h (opcional)</label>
              <select value={newRule.templateId} onChange={(e) => setNewRule({ ...newRule, templateId: e.target.value })} className="input">
                <option value="">Sin template (solo enviar si la ventana de 24h sigue abierta)</option>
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

      {rules.length === 0 ? (
        <div className="card text-center py-12">
          <Clock size={48} className="mx-auto mb-4" style={{ color: "var(--text-tertiary)", opacity: 0.3 }} />
          <p style={{ color: "var(--text-tertiary)" }}>No hay reglas de seguimiento. Crea la primera!</p>
        </div>
      ) : (
        <div className="space-y-3">
          {rules.map((rule) => {
            const bot = bots.find((b) => b.id === rule.botId);
            const stat = stats.find((s) => s.ruleId === rule.id);
            const linkedTemplate = rule.templateId ? templates.find((t) => t.id === rule.templateId) : null;
            return (
              <div key={rule.id} className={`card ${!rule.isActive ? "opacity-60" : ""}`}>
                <div className="flex items-start justify-between">
                  <div className="flex-1">
                    <div className="flex flex-wrap items-center gap-2 mb-2">
                      <span className={`status-dot ${rule.isActive ? "status-online" : "status-offline"}`} />
                      <span className="text-sm font-medium" style={{ color: "var(--text-primary)" }}>{bot?.name || "Bot eliminado"}</span>
                      <span className="text-[11px] px-2 py-0.5 rounded-full border border-border text-ink-3">
                        {linkedTemplate ? `Template: ${linkedTemplate.name}` : rule.templateId ? "Template vinculado" : "Solo ventana 24h"}
                      </span>
                    </div>
                    <div className="flex items-center gap-4 text-sm" style={{ color: "var(--text-tertiary)" }}>
                      <span className="flex items-center gap-1"><Clock size={14} /> Cada {rule.delayHours}h</span>
                      <span>Max {rule.maxAttempts} intentos</span>
                      {stat && (
                        <span className="flex items-center gap-1" style={{ color: "var(--accent)" }}>
                          <TrendingUp size={14} /> {stat.rate}% respondieron
                        </span>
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
