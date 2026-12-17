import { useState, useEffect } from "react";
import api from "../services/api";
import {
  FileText, Plus, Trash2, RefreshCw, X, AlertTriangle, CheckCircle2,
  Send, Clock, Loader2, Search, Sparkles, Phone, CheckSquare, Square,
} from "lucide-react";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Input } from "../components/ui/Input";
import { Textarea } from "../components/ui/Textarea";

interface TemplateVariableDef {
  key?: string;
  label: string;
  example: string;
}

interface Template {
  id: string;
  name: string;
  category: string;
  language: string;
  status: string;
  bodyText: string;
  headerType?: string;
  headerText?: string;
  footerText?: string;
  variables?: TemplateVariableDef[] | null;
  qualityRating?: string;
  lastQualityUpdate?: string;
  metaTemplateId?: string;
}

interface StarterTemplate {
  name: string;
  title: string;
  description: string;
  category: "MARKETING" | "UTILITY";
  language: string;
  bodyText: string;
  footerText: string;
  variables: TemplateVariableDef[];
}

interface WhatsappStatusInfo {
  configured: boolean;
  displayPhoneNumber?: string | null;
  verifiedName?: string | null;
  phoneNumberId?: string | null;
  wabaId?: string | null;
}

const statusVariants: Record<string, "success" | "warning" | "danger" | "default"> = {
  APPROVED: "success",
  PENDING: "warning",
  REJECTED: "danger",
  PAUSED: "warning",
  DISABLED: "danger",
};

const qualityColors: Record<string, string> = {
  GREEN: "text-success",
  YELLOW: "text-warning",
  RED: "text-danger",
  UNKNOWN: "text-ink-3",
};

const categories = [
  { value: "MARKETING", label: "Marketing" },
  { value: "UTILITY", label: "Utility" },
  { value: "AUTHENTICATION", label: "Authentication" },
];

const languages = [
  { value: "es", label: "Español (es)" },
  { value: "es_AR", label: "Español AR (es_AR)" },
  { value: "es_MX", label: "Español MX (es_MX)" },
  { value: "es_ES", label: "Español ES (es_ES)" },
];

function extractVariableIndexes(bodyText: string): number[] {
  return [...new Set([...String(bodyText || "").matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1])))].sort(
    (a, b) => a - b,
  );
}

export default function Templates() {
  const [templates, setTemplates] = useState<Template[]>([]);
  const [starterPack, setStarterPack] = useState<StarterTemplate[]>([]);
  const [waInfo, setWaInfo] = useState<WhatsappStatusInfo>({ configured: false });
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [showStarterModal, setShowStarterModal] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");

  useEffect(() => {
    fetchAll();
  }, []);

  async function fetchTemplates() {
    const { data } = await api.get("/api/templates");
    setTemplates(data.templates || []);
  }

  async function fetchAll() {
    setLoading(true);
    try {
      const [tplRes, packRes, cfgRes, capiRes] = await Promise.allSettled([
        api.get("/api/templates"),
        api.get("/api/templates/starter-pack"),
        api.get("/api/whatsapp/config"),
        api.get("/api/whatsapp/meta-capi/config"),
      ]);
      if (tplRes.status === "fulfilled") setTemplates(tplRes.value.data.templates || []);
      if (packRes.status === "fulfilled") setStarterPack(packRes.value.data.templates || []);

      const cfg = cfgRes.status === "fulfilled" ? cfgRes.value.data : {};
      const capi = capiRes.status === "fulfilled" ? capiRes.value.data : {};
      setWaInfo({
        configured: Boolean(cfg?.configured),
        displayPhoneNumber: cfg?.displayPhoneNumber || null,
        verifiedName: cfg?.verifiedName || null,
        phoneNumberId: cfg?.phoneNumberId || null,
        wabaId: capi?.wabaId || null,
      });
    } finally {
      setLoading(false);
    }
  }

  async function handleSync() {
    setSyncing(true);
    setBanner(null);
    try {
      const { data } = await api.post("/api/templates/sync");
      setBanner({
        type: "success",
        text: `Sincronización completada: ${data.created} nuevos, ${data.synced} actualizados (${data.total} en Meta).`,
      });
      await fetchTemplates();
    } catch (err: any) {
      setBanner({
        type: "error",
        text: err.response?.data?.error || err.message || "Error al sincronizar con Meta.",
      });
    } finally {
      setSyncing(false);
    }
  }

  async function handleSubmitOne(t: Template) {
    setSubmittingId(t.id);
    setBanner(null);
    try {
      const { data } = await api.post(`/api/templates/${t.id}/submit`);
      setBanner({
        type: "success",
        text: `Template "${t.name}" enviado a Meta (estado actual: ${data.template?.status || "PENDING"}).`,
      });
      await fetchTemplates();
    } catch (err: any) {
      setBanner({
        type: "error",
        text: `No se pudo enviar "${t.name}" a Meta: ${err.response?.data?.error || err.message}`,
      });
    } finally {
      setSubmittingId(null);
    }
  }

  async function handleDelete(id: string) {
    if (!confirm("¿Eliminar template de la lista local? (En Meta Administrador de WhatsApp se conserva hasta borrarlo ahí)")) return;
    try {
      await api.delete(`/api/templates/${id}`);
      fetchTemplates();
    } catch {}
  }

  const filtered = templates.filter((t) => {
    if (search && !t.name.toLowerCase().includes(search.toLowerCase()) && !t.bodyText.toLowerCase().includes(search.toLowerCase())) {
      return false;
    }
    if (statusFilter && t.status !== statusFilter) return false;
    return true;
  });

  const isTestWaba =
    Boolean(waInfo.verifiedName?.toLowerCase().includes("test")) ||
    Boolean(waInfo.displayPhoneNumber?.startsWith("+1 555"));

  return (
    <div>
      <div className="page-header">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-md bg-brand-soft flex items-center justify-center">
            <FileText size={20} className="text-brand-text" />
          </div>
          <div>
            <h1>Templates de WhatsApp</h1>
            <p>Gestiona los mensajes plantilla aprobados por Meta para reabrir ventanas de 24h</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setShowStarterModal(true)}>
            <Sparkles size={14} />Pack inicial ({starterPack.length || 6})
          </Button>
          <Button variant="outline" size="sm" onClick={handleSync} disabled={syncing}>
            {syncing ? <Loader2 className="animate-spin" size={14} /> : <RefreshCw size={14} />}
            {syncing ? "Sincronizando..." : "Sync Meta"}
          </Button>
          <Button onClick={() => setShowForm(true)} size="sm">
            <Plus size={14} />Nuevo template
          </Button>
        </div>
      </div>

      {/* Active WABA bar */}
      <div className="card mb-4 flex flex-wrap items-center justify-between gap-3 py-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-atlas-subtle border border-border flex items-center justify-center flex-shrink-0">
            <Phone size={14} className="text-ink-2" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[12.5px] font-[600] text-ink">
                {waInfo.configured
                  ? `${waInfo.displayPhoneNumber || waInfo.phoneNumberId || "Número conectado"}${waInfo.verifiedName ? ` · ${waInfo.verifiedName}` : ""}`
                  : "WhatsApp no conectado"}
              </span>
              {waInfo.wabaId ? (
                <Badge variant="default" className="font-mono text-[11px]">WABA {waInfo.wabaId}</Badge>
              ) : (
                <Badge variant="danger" className="text-[11px]">Sin WABA ID</Badge>
              )}
              {isTestWaba && (
                <Badge variant="warning" className="text-[11px]">
                  Modo pruebas: Meta aprueba por cada WABA (conecta Producción para enviar definitivos)
                </Badge>
              )}
            </div>
            <p className="text-[11px] text-ink-3 mt-0.5">
              Los templates enviados y sincronizados pertenecen al WABA conectado arriba en{" "}
              <a href="/settings" className="text-brand-text underline">Configuración → WhatsApp</a>.
            </p>
          </div>
        </div>
      </div>

      {banner && (
        <div
          role="alert"
          className={`mb-4 rounded-xl border px-3.5 py-2.5 text-[12.5px] flex items-center justify-between gap-2 ${
            banner.type === "success"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
          }`}
        >
          <span>{banner.text}</span>
          <button onClick={() => setBanner(null)} className="opacity-70 hover:opacity-100">
            <X size={14} />
          </button>
        </div>
      )}

      <div className="card mb-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2" size={14} style={{ color: "var(--text-3)" }} />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 h-9 text-[13px]"
              placeholder="Buscar por nombre o texto..."
            />
          </div>
          <div className="flex gap-1">
            {["", "APPROVED", "PENDING", "REJECTED"].map((s) => (
              <button
                key={s}
                onClick={() => setStatusFilter(s)}
                className={`text-[11.5px] px-2.5 py-1 rounded-sm transition-colors ${
                  statusFilter === s ? "bg-brand-soft text-brand-text font-medium" : "text-ink-2 hover:bg-atlas-hover"
                }`}
              >
                {s || "Todos"}
              </button>
            ))}
          </div>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-12 text-ink-3">
          <Loader2 className="animate-spin mr-2" size={20} />Cargando...
        </div>
      ) : filtered.length === 0 ? (
        <div className="card text-center py-12">
          <FileText size={36} className="mx-auto mb-3 text-ink-3 opacity-50" />
          <p className="text-[14px] font-[650] text-ink tracking-tight">Sin templates</p>
          <p className="text-[12px] text-ink-3 mt-1 mb-4">
            Cargá el pack inicial listo con producto y precio, creá uno propio o sincronizá desde Meta.
          </p>
          <Button size="sm" onClick={() => setShowStarterModal(true)}>
            <Sparkles size={14} />Ver Pack inicial ({starterPack.length || 6})
          </Button>
        </div>
      ) : (
        <div className="card overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-[12.5px]">
              <thead>
                <tr className="border-b border-border bg-atlas-subtle">
                  <th className="text-left px-4 py-2.5 text-[11px] uppercase tracking-wide text-ink-3 font-medium">Template</th>
                  <th className="text-left px-4 py-2.5 text-[11px] uppercase tracking-wide text-ink-3 font-medium">Categoría</th>
                  <th className="text-left px-4 py-2.5 text-[11px] uppercase tracking-wide text-ink-3 font-medium">Status</th>
                  <th className="text-left px-4 py-2.5 text-[11px] uppercase tracking-wide text-ink-3 font-medium">Calidad</th>
                  <th className="text-left px-4 py-2.5 text-[11px] uppercase tracking-wide text-ink-3 font-medium">Idioma</th>
                  <th className="text-right px-4 py-2.5 text-[11px] uppercase tracking-wide text-ink-3 font-medium">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((t) => {
                  const needsSubmit = !t.metaTemplateId || t.status === "REJECTED";
                  const varList = Array.isArray(t.variables) ? t.variables : [];
                  return (
                    <tr key={t.id} className="border-b border-border last:border-0 hover:bg-atlas-hover transition-colors align-top">
                      <td className="px-4 py-3 max-w-md">
                        <div className="flex items-center gap-2">
                          <FileText size={13} className="text-ink-3 flex-shrink-0" />
                          <span className="font-[600] text-ink font-mono text-[12px]">{t.name}</span>
                          {!t.metaTemplateId && (
                            <Badge variant="default" className="text-[10px]">Borrador local</Badge>
                          )}
                        </div>
                        <p className="text-[11.5px] text-ink-2 mt-1 line-clamp-2 leading-relaxed">{t.bodyText}</p>
                        {varList.length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-1.5">
                            {varList.map((v, i) => (
                              <span
                                key={i}
                                className="inline-flex items-center px-1.5 py-0.5 rounded bg-atlas-subtle border border-border text-[10px] text-ink-3"
                              >
                                <code className="text-brand-text mr-1">{`{{${i + 1}}}`}</code>
                                {v.label}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={t.category === "UTILITY" ? "info" : "default"}>{t.category}</Badge>
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={statusVariants[t.status] || "default"}>
                          {t.status === "APPROVED" && <CheckCircle2 size={10} className="mr-1" />}
                          {t.status === "REJECTED" && <X size={10} className="mr-1" />}
                          {t.status === "PENDING" && <Clock size={10} className="mr-1" />}
                          {t.status}
                        </Badge>
                      </td>
                      <td className="px-4 py-3">
                        {t.qualityRating ? (
                          <span className={`text-[11.5px] font-[600] ${qualityColors[t.qualityRating]}`}>{t.qualityRating}</span>
                        ) : (
                          <span className="text-ink-4">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-ink-2">{t.language}</td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          {needsSubmit && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleSubmitOne(t)}
                              disabled={submittingId === t.id}
                            >
                              {submittingId === t.id ? (
                                <Loader2 size={12} className="animate-spin" />
                              ) : (
                                <Send size={12} />
                              )}
                              Enviar a Meta
                            </Button>
                          )}
                          <button
                            onClick={() => handleDelete(t.id)}
                            className="text-ink-3 hover:text-danger transition-colors p-1.5"
                            title="Eliminar"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showForm && (
        <TemplateForm
          onClose={() => setShowForm(false)}
          onSave={() => {
            setShowForm(false);
            fetchTemplates();
          }}
        />
      )}

      {showStarterModal && (
        <StarterPackModal
          pack={starterPack}
          isTestWaba={isTestWaba}
          wabaId={waInfo.wabaId}
          onClose={() => setShowStarterModal(false)}
          onInstalled={() => {
            fetchTemplates();
          }}
        />
      )}
    </div>
  );
}

function StarterPackModal({
  pack,
  isTestWaba,
  wabaId,
  onClose,
  onInstalled,
}: {
  pack: StarterTemplate[];
  isTestWaba: boolean;
  wabaId?: string | null;
  onClose: () => void;
  onInstalled: () => void;
}) {
  const [selected, setSelected] = useState<string[]>(() => pack.map((p) => p.name));
  const [submitting, setSubmitting] = useState<null | "meta" | "draft">(null);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<Array<{ name: string; ok: boolean; status?: string; error?: string }> | null>(null);

  useEffect(() => {
    if (pack.length > 0 && selected.length === 0 && !results) {
      setSelected(pack.map((p) => p.name));
    }
  }, [pack]);

  function toggle(name: string) {
    setSelected((curr) => (curr.includes(name) ? curr.filter((x) => x !== name) : [...curr, name]));
  }

  async function install(submitToMeta: boolean) {
    if (selected.length === 0 || submitting) return;
    setSubmitting(submitToMeta ? "meta" : "draft");
    setError(null);
    setResults(null);
    try {
      const { data } = await api.post("/api/templates/starter-pack", {
        submitToMeta,
        names: selected,
      });
      setResults(data.results || []);
      onInstalled();
    } catch (err: any) {
      setError(err.response?.data?.error || err.message || "Error al instalar el pack.");
    } finally {
      setSubmitting(null);
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal max-w-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h3 className="text-[15px] font-[650] text-ink tracking-tight">Pack inicial de templates (Producto + Precio)</h3>
            <p className="text-[11.5px] text-ink-3 mt-0.5">
              Redactados sin reclamos médicos, con variables dinámicas listas para Meta y Seguimiento automático.
            </p>
          </div>
          <button onClick={onClose} className="btn-icon"><X size={14} /></button>
        </div>
        <div className="modal-body space-y-3 max-h-[68vh] overflow-y-auto">
          {(isTestWaba || !wabaId) && (
            <div className="p-3 rounded-xl bg-warn-chip-bg border border-warn-chip-border flex items-start gap-2">
              <AlertTriangle size={14} className="text-warn-chip-text flex-shrink-0 mt-0.5" />
              <p className="text-[11.5px] text-warn-chip-text leading-relaxed">
                {!wabaId
                  ? "No hay WABA ID detectado. Podés guardarlos como borrador local o conectar tu WABA en Configuración → WhatsApp antes de enviarlos a Meta."
                  : `Estás conectado al número de pruebas (WABA ${wabaId}). Meta aprueba los templates por cada WABA: si querés tenerlos en Producción sin repetir aprobación, conectá primero el número real en Configuración → WhatsApp.`}
              </p>
            </div>
          )}

          {pack.map((tpl) => {
            const isChecked = selected.includes(tpl.name);
            const rowResult = results?.find((r) => r.name === tpl.name);
            return (
              <div
                key={tpl.name}
                className={`rounded-xl border p-3.5 transition-colors ${
                  isChecked ? "border-brand/50 bg-atlas-subtle" : "border-border opacity-75"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => toggle(tpl.name)}
                    className="flex items-start gap-2.5 text-left flex-1 min-w-0"
                  >
                    {isChecked ? (
                      <CheckSquare size={16} className="text-brand-text mt-0.5 flex-shrink-0" />
                    ) : (
                      <Square size={16} className="text-ink-3 mt-0.5 flex-shrink-0" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[13px] font-[650] text-ink">{tpl.title}</span>
                        <Badge variant={tpl.category === "UTILITY" ? "info" : "default"} className="text-[10.5px]">
                          {tpl.category}
                        </Badge>
                        <code className="text-[11px] text-ink-3 font-mono">{tpl.name}</code>
                      </div>
                      <p className="text-[11.5px] text-ink-3 mt-0.5">{tpl.description}</p>
                    </div>
                  </button>
                </div>

                <p className="mt-2.5 text-[12px] text-ink leading-relaxed rounded-lg bg-background border border-border p-2.5">
                  {tpl.bodyText}
                </p>

                <div className="flex flex-wrap items-center gap-1.5 mt-2">
                  {tpl.variables.map((v, idx) => (
                    <span
                      key={idx}
                      className="inline-flex items-center px-2 py-0.5 rounded-md bg-background border border-border text-[10.5px] text-ink-2"
                    >
                      <code className="text-brand-text font-semibold mr-1">{`{{${idx + 1}}}`}</code>
                      {v.label}: <span className="text-ink-3 ml-1">ej. "{v.example}"</span>
                    </span>
                  ))}
                </div>

                {rowResult && (
                  <p
                    className={`mt-2 text-[11.5px] font-medium ${
                      rowResult.ok ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                    }`}
                  >
                    {rowResult.ok
                      ? `✓ Listo (${rowResult.status || "PENDING"})`
                      : `✗ Error: ${rowResult.error}`}
                  </p>
                )}
              </div>
            );
          })}

          {error && (
            <p role="alert" className="text-[12px] text-rose-600 dark:text-rose-400">{error}</p>
          )}
        </div>
        <div className="modal-footer flex flex-wrap justify-between gap-2">
          <Button variant="ghost" onClick={onClose}>Cerrar</Button>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={() => install(false)}
              disabled={selected.length === 0 || submitting !== null}
            >
              {submitting === "draft" ? <Loader2 className="animate-spin" size={14} /> : null}
              Guardar como borrador local
            </Button>
            <Button
              onClick={() => install(true)}
              disabled={selected.length === 0 || submitting !== null}
            >
              {submitting === "meta" ? <Loader2 className="animate-spin" size={14} /> : <Send size={14} />}
              {submitting === "meta" ? "Enviando a Meta..." : `Enviar seleccionados a Meta (${selected.length})`}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

function TemplateForm({ onClose, onSave }: { onClose: () => void; onSave: () => void }) {
  const [form, setForm] = useState({
    name: "",
    category: "UTILITY",
    language: "es",
    bodyText: "",
    headerType: "",
    headerText: "",
    footerText: "",
  });
  const [examples, setExamples] = useState<string[]>([]);
  const [submitToMeta, setSubmitToMeta] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const variableIndexes = extractVariableIndexes(form.bodyText);

  useEffect(() => {
    setExamples((curr) => variableIndexes.map((_, i) => curr[i] || ""));
  }, [variableIndexes.join(",")]);

  const missingExamples = variableIndexes.some((_, i) => !examples[i]?.trim());

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      await api.post("/api/templates", {
        ...form,
        examples: variableIndexes.map((_, i) => examples[i]?.trim() || ""),
        submitToMeta,
      });
      onSave();
    } catch (err: any) {
      setError(err.response?.data?.error || err.message || "No se pudo crear el template.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal max-w-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3 className="text-[15px] font-[650] text-ink tracking-tight">Nuevo template</h3>
          <button onClick={onClose} className="btn-icon"><X size={14} /></button>
        </div>
        <div className="modal-body space-y-3 max-h-[70vh] overflow-y-auto">
          <div className="p-3 rounded-md bg-warn-chip-bg border border-warn-chip-border flex items-start gap-2">
            <AlertTriangle size={14} className="text-warn-chip-text flex-shrink-0 mt-0.5" />
            <p className="text-[11.5px] text-warn-chip-text leading-relaxed">
              Meta revisará el template (minutos a 48h). Las variables deben ir como <code>{`{{1}}`}</code>,{" "}
              <code>{`{{2}}`}</code> en orden, nunca al principio ni al final del mensaje, y siempre con ejemplos reales.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[12px] text-ink-2 mb-1">Nombre (sin espacios)</label>
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value.replace(/\s+/g, "_").toLowerCase() })}
                placeholder="ej. seguimiento_promo"
              />
            </div>
            <div>
              <label className="block text-[12px] text-ink-2 mb-1">Categoría</label>
              <select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                className="input"
              >
                {categories.map((c) => (
                  <option key={c.value} value={c.value}>{c.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[12px] text-ink-2 mb-1">Idioma</label>
              <select
                value={form.language}
                onChange={(e) => setForm({ ...form, language: e.target.value })}
                className="input"
              >
                {languages.map((l) => (
                  <option key={l.value} value={l.value}>{l.label}</option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-[12px] text-ink-2 mb-1">
              Cuerpo del mensaje (usa <code>{`{{1}}`}</code>, <code>{`{{2}}`}</code> para variables)
            </label>
            <Textarea
              value={form.bodyText}
              onChange={(e) => setForm({ ...form, bodyText: e.target.value })}
              rows={5}
              placeholder="Hola {{1}}, te escribimos por {{2}} ({{3}}). ¿Querés que coordinemos tu entrega?"
            />
          </div>

          {variableIndexes.length > 0 && (
            <div className="rounded-xl border border-border bg-atlas-subtle p-3 space-y-2">
              <p className="text-[12px] font-[600] text-ink">Ejemplos para revisión de Meta (obligatorio)</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {variableIndexes.map((idx, pos) => (
                  <div key={idx}>
                    <label className="block text-[11px] text-ink-3 mb-1">
                      Ejemplo para <code>{`{{${idx}}}`}</code>
                    </label>
                    <Input
                      value={examples[pos] || ""}
                      onChange={(e) =>
                        setExamples((curr) => curr.map((v, i) => (i === pos ? e.target.value : v)))
                      }
                      placeholder={
                        idx === 1 ? "ej. María" : idx === 2 ? "ej. Filtro de agua" : "ej. 120.000 Gs."
                      }
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          <div>
            <label className="block text-[12px] text-ink-2 mb-1">Footer (opcional, máx. 60 caracteres)</label>
            <Input
              value={form.footerText}
              maxLength={60}
              onChange={(e) => setForm({ ...form, footerText: e.target.value })}
              placeholder="Responde NO para dejar de recibir avisos"
            />
          </div>

          <label className="flex items-center gap-2 text-[12px] text-ink-2 cursor-pointer select-none pt-1">
            <input
              type="checkbox"
              checked={submitToMeta}
              onChange={(e) => setSubmitToMeta(e.target.checked)}
              className="rounded border-border"
            />
            Enviar a aprobación en Meta ahora
          </label>

          {error && (
            <p role="alert" className="text-[12px] text-rose-600 dark:text-rose-400">{error}</p>
          )}
        </div>
        <div className="modal-footer">
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button
            onClick={handleSave}
            disabled={!form.name || !form.bodyText || missingExamples || saving}
          >
            {saving ? <Loader2 className="animate-spin" size={14} /> : <Send size={14} />}
            {saving ? "Enviando..." : submitToMeta ? "Crear y enviar a Meta" : "Guardar borrador"}
          </Button>
        </div>
      </div>
    </div>
  );
}
