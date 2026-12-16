import { useState, useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import api from "../services/api";
import {
  FlaskConical, Play, Loader2, CheckCircle2, AlertTriangle, XCircle,
  TrendingUp, TrendingDown, Sparkles, Plus, ChevronRight,
  Trophy, Target, Send, Check, X, ShieldAlert, ShieldCheck, BarChart3, Clock,
} from "lucide-react";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";

interface Persona {
  id: string;
  name: string;
  icon: string;
  description: string;
}

interface Hallazgo {
  tipo: string;
  descripcion: string;
  gravedad?: string;
  pregunta?: string;
  respuesta_sugerida?: string;
}

interface Case {
  id: string;
  personaId: string;
  personaName: string;
  veredicto: string | null;
  score: number | null;
  hallazgos: Hallazgo[] | null;
  transcript: { role: string; content: string }[] | null;
}

interface Run {
  id: string;
  status: string;
  score: number | null;
  startedAt: string;
  endedAt: string | null;
  cases: Case[];
  _count?: { cases: number };
}

interface SalesLearningSuggestion {
  id: string;
  category: "objecion" | "faq" | "cierre";
  niche: "suplementos" | "hogar" | "general";
  title: string;
  problem: string;
  ruleText: string;
  metaSafe: boolean;
  flaggedTerms: string[];
  status: "pending" | "applied" | "dismissed";
  appliedAt?: string;
}

interface SalesLearningReport {
  id: string;
  createdAt: string;
  days: number;
  niche: "all" | "suplementos" | "hogar";
  includeAbandoned: boolean;
  stats: {
    wonCount: number;
    lostCount: number;
    abandonedCount: number;
    humanClosedWonCount: number;
    totalAnalyzed: number;
  };
  summary: string;
  lossReasons: { reason: string; percentage: number }[];
  winningPatterns: {
    title: string;
    niche: string;
    objectionOrSituation: string;
    winningResponse: string;
  }[];
  dropOffPoints: {
    stage: string;
    pattern: string;
    recommendedFix: string;
  }[];
  suggestions: SalesLearningSuggestion[];
}

const veredictoColors: Record<string, "success" | "warning" | "danger"> = {
  verde: "success",
  amarillo: "warning",
  rojo: "danger",
};

const tipoLabels: Record<string, string> = {
  alucinacion: "Alucinación",
  fuera_de_kb: "Fuera de KB",
  debio_escalar: "Debió escalar",
  tono: "Tono inapropiado",
  precio: "Manejo de precio",
  largo: "Demasiado largo",
  corto: "Demasiado corto",
  sugerencia: "Sugerencia KB",
  general: "General",
  error: "Error",
};

const gravedadColors: Record<string, string> = {
  alta: "text-danger",
  media: "text-warning",
  baja: "text-ink-3",
};

export default function Lab() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get("tab") === "simulator" ? "simulator" : "learning";
  const [activeTab, setActiveTab] = useState<"learning" | "simulator">(initialTab);
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [selectedPersonas, setSelectedPersonas] = useState<string[]>([]);
  const [recentRuns, setRecentRuns] = useState<Run[]>([]);
  const [activeRun, setActiveRun] = useState<Run | null>(null);
  const [running, setRunning] = useState(false);
  const [loading, setLoading] = useState(true);

  const [learningReports, setLearningReports] = useState<SalesLearningReport[]>([]);
  const [activeReport, setActiveReport] = useState<SalesLearningReport | null>(null);
  const [learningDays, setLearningDays] = useState<number>(30);
  const [learningNiche, setLearningNiche] = useState<"all" | "suplementos" | "hogar">("all");
  const [includeAbandoned, setIncludeAbandoned] = useState(true);
  const [analyzingSales, setAnalyzingSales] = useState(false);
  const [sendingDigest, setSendingDigest] = useState(false);
  const [busySuggestionId, setBusySuggestionId] = useState<string | null>(null);
  const [learningNotice, setLearningNotice] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    const tabParam = searchParams.get("tab");
    if (tabParam === "learning" || tabParam === "simulator") {
      setActiveTab(tabParam);
    }
  }, [searchParams]);

  useEffect(() => { loadInitial(); }, []);

  useEffect(() => {
    if (running && activeRun) {
      const interval = setInterval(async () => {
        try {
          const { data } = await api.get(`/api/lab/runs/${activeRun.id}`);
          setActiveRun(data.run);
          if (data.run.status !== "running") {
            setRunning(false);
            clearInterval(interval);
            loadRecent();
          }
        } catch { clearInterval(interval); }
      }, 2000);
      return () => clearInterval(interval);
    }
  }, [running, activeRun]);

  async function loadInitial() {
    setLoading(true);
    try {
      const [personasRes, runsRes, learningRes] = await Promise.all([
        api.get("/api/lab/personas"),
        api.get("/api/lab/runs"),
        api.get("/api/lab/learning/reports").catch(() => ({ data: { reports: [] } })),
      ]);
      setPersonas(personasRes.data.personas || []);
      setRecentRuns(runsRes.data.runs || []);
      const reports = (learningRes.data?.reports || []) as SalesLearningReport[];
      setLearningReports(reports);
      if (reports.length > 0) setActiveReport(reports[0]);
    } finally { setLoading(false); }
  }

  async function loadRecent() {
    const { data } = await api.get("/api/lab/runs");
    setRecentRuns(data.runs || []);
  }

  async function loadRun(id: string) {
    const { data } = await api.get(`/api/lab/runs/${id}`);
    setActiveRun(data.run);
  }

  async function startRun() {
    if (selectedPersonas.length === 0) return;
    setRunning(true);
    try {
      const { data } = await api.post("/api/lab/runs", { personaIds: selectedPersonas });
      const { data: runData } = await api.get(`/api/lab/runs/${data.runId}`);
      setActiveRun(runData.run);
    } catch (err: any) {
      alert(err.response?.data?.error || "Error al iniciar test");
      setRunning(false);
    }
  }

  function togglePersona(id: string) {
    setSelectedPersonas((p) => p.includes(id) ? p.filter((x) => x !== id) : [...p, id]);
  }

  function switchTab(next: "learning" | "simulator") {
    setActiveTab(next);
    setSearchParams({ tab: next }, { replace: true });
  }

  async function handleAnalyzeSales() {
    setAnalyzingSales(true);
    setLearningNotice(null);
    try {
      const { data } = await api.post("/api/lab/learning/analyze", {
        days: learningDays,
        niche: learningNiche,
        includeAbandoned,
      });
      const report = data.report as SalesLearningReport;
      setLearningReports((prev) => [report, ...prev.filter((r) => r.id !== report.id)]);
      setActiveReport(report);
      setLearningNotice({
        ok: true,
        text: `Analisis listo: ${report.stats.totalAnalyzed} conversaciones revisadas.`,
      });
    } catch (err: any) {
      setLearningNotice({
        ok: false,
        text: err.response?.data?.error || "No se pudo completar el analisis.",
      });
    } finally {
      setAnalyzingSales(false);
    }
  }

  async function handleApplyLearning(reportId: string, suggestionId: string) {
    setBusySuggestionId(suggestionId);
    setLearningNotice(null);
    try {
      const { data } = await api.post("/api/lab/learning/suggestions/apply", {
        reportId,
        suggestionId,
      });
      const updated = data.report as SalesLearningReport;
      setActiveReport(updated);
      setLearningReports((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      setLearningNotice({
        ok: true,
        text: `Regla guardada en Conocimiento global (${data.knowledgeFile}). Todos los bots ya la usan.`,
      });
    } catch (err: any) {
      setLearningNotice({
        ok: false,
        text: err.response?.data?.error || "No se pudo aplicar la sugerencia.",
      });
    } finally {
      setBusySuggestionId(null);
    }
  }

  async function handleDismissLearning(reportId: string, suggestionId: string) {
    setBusySuggestionId(suggestionId);
    try {
      const { data } = await api.post("/api/lab/learning/suggestions/dismiss", {
        reportId,
        suggestionId,
      });
      const updated = data.report as SalesLearningReport;
      setActiveReport(updated);
      setLearningReports((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
    } finally {
      setBusySuggestionId(null);
    }
  }

  async function handleSendDigestTelegram() {
    setSendingDigest(true);
    setLearningNotice(null);
    try {
      const { data } = await api.post("/api/lab/learning/send-digest", { days: learningDays });
      if (data.report) {
        const rep = data.report as SalesLearningReport;
        setActiveReport(rep);
        setLearningReports((prev) => [rep, ...prev.filter((r) => r.id !== rep.id)]);
      }
      setLearningNotice({
        ok: true,
        text: `Resumen enviado a ${data.telegram?.sent || 1} chat(s) de Telegram.`,
      });
    } catch (err: any) {
      setLearningNotice({
        ok: false,
        text: err.response?.data?.error || "Error enviando resumen a Telegram.",
      });
    } finally {
      setSendingDigest(false);
    }
  }

  const veredictoVariant = (v: string | null) => veredictoColors[v || ""] || "default";

  if (loading) {
    return <div className="flex items-center justify-center py-12 text-ink-3"><Loader2 className="animate-spin mr-2" size={20} />Cargando laboratorio...</div>;
  }

  return (
    <div>
      <div className="page-header flex-wrap gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-violet-500/15 border border-violet-500/30 flex items-center justify-center">
            <FlaskConical size={20} className="text-violet-600 dark:text-violet-400" />
          </div>
          <div>
            <h1>Laboratorio IA</h1>
            <p>Aprende de conversaciones reales ganadas/perdidas y valida el bot</p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 rounded-xl border border-border p-1 bg-[var(--bg-surface)]">
          <button
            type="button"
            onClick={() => switchTab("learning")}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
              activeTab === "learning"
                ? "bg-[#7C3AED] text-white"
                : "text-ink-2 hover:bg-[var(--bg-hover)]"
            }`}
          >
            <Trophy size={13} /> Aprender de Ventas
          </button>
          <button
            type="button"
            onClick={() => switchTab("simulator")}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
              activeTab === "simulator"
                ? "bg-[#7C3AED] text-white"
                : "text-ink-2 hover:bg-[var(--bg-hover)]"
            }`}
          >
            <FlaskConical size={13} /> Simulador Red-Team
          </button>
        </div>
      </div>

      {activeTab === "learning" ? (
        <div className="space-y-5">
          {/* Controls bar */}
          <div className="card rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-ink">Mineria de conversaciones reales (Ganadas, Perdidas y Abandonadas)</h2>
                <p className="text-xs text-ink-3 mt-0.5">
                  Analiza anonimamente tus chats WON, LOST y abandonados (&gt;24h) para copiar lo que cierra ventas y corregir donde se caen.
                </p>
              </div>
              <button
                type="button"
                onClick={handleSendDigestTelegram}
                disabled={sendingDigest || analyzingSales}
                className="btn-secondary rounded-xl text-xs !py-2 !px-3 disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                {sendingDigest ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                Enviar resumen a Telegram
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <select
                value={learningDays}
                onChange={(e) => setLearningDays(Number(e.target.value))}
                className="input rounded-xl text-xs !py-2"
              >
                <option value={7}>Ultimos 7 dias</option>
                <option value={14}>Ultimos 14 dias</option>
                <option value={30}>Ultimos 30 dias</option>
                <option value={60}>Ultimos 60 dias</option>
              </select>

              <select
                value={learningNiche}
                onChange={(e) => setLearningNiche(e.target.value as "all" | "suplementos" | "hogar")}
                className="input rounded-xl text-xs !py-2"
              >
                <option value="all">Todos los nichos</option>
                <option value="suplementos">Solo Suplementos</option>
                <option value="hogar">Solo Hogar (Filtros, Gomas...)</option>
              </select>

              <label className="flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-xs text-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeAbandoned}
                  onChange={(e) => setIncludeAbandoned(e.target.checked)}
                />
                <span>Incluir chats abandonados (&gt;24h sin cierre)</span>
              </label>

              <button
                type="button"
                onClick={handleAnalyzeSales}
                disabled={analyzingSales}
                className="btn-primary rounded-xl text-xs !py-2 !px-4 disabled:opacity-50 inline-flex items-center gap-1.5 ml-auto"
              >
                {analyzingSales ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                {analyzingSales ? "Analizando chats..." : "Analizar conversaciones reales"}
              </button>
            </div>

            {learningNotice && (
              <div
                className={`rounded-xl px-3 py-2 text-xs ${
                  learningNotice.ok
                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                    : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                }`}
              >
                {learningNotice.text}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
            {/* History sidebar */}
            <div className="card rounded-2xl p-4 space-y-3 h-fit">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-ink uppercase tracking-wider">Historial</h3>
                <Badge variant="default">{learningReports.length}</Badge>
              </div>
              {learningReports.length === 0 ? (
                <p className="text-xs text-ink-3 py-4 text-center">Todavia no ejecutaste ningun analisis.</p>
              ) : (
                <div className="space-y-2">
                  {learningReports.map((rep) => (
                    <button
                      key={rep.id}
                      type="button"
                      onClick={() => setActiveReport(rep)}
                      className={`w-full text-left p-2.5 rounded-xl border transition-colors ${
                        activeReport?.id === rep.id
                          ? "border-violet-500 bg-violet-500/10"
                          : "border-border hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs font-medium text-ink">
                        <span>{rep.days}d · {rep.niche === "all" ? "Todos" : rep.niche}</span>
                        <span className="font-mono text-[11px] text-ink-3">
                          {new Date(rep.createdAt).toLocaleDateString("es-PY", { day: "2-digit", month: "short" })}
                        </span>
                      </div>
                      <p className="text-[11px] text-ink-3 mt-1 font-mono">
                        {rep.stats.wonCount}W / {rep.stats.lostCount}L / {rep.stats.abandonedCount}A
                      </p>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Active Report */}
            <div className="lg:col-span-3 space-y-5">
              {!activeReport ? (
                <div className="card rounded-2xl text-center py-14 px-6">
                  <BarChart3 size={36} className="mx-auto mb-3 text-ink-3 opacity-50" />
                  <p className="text-sm font-semibold text-ink">Aprende de tus ventas reales de WhatsApp</p>
                  <p className="text-xs text-ink-3 mt-1 max-w-md mx-auto">
                    Toca &quot;Analizar conversaciones reales&quot; para descubrir que frases cerraron tus pedidos ganados, donde se cayeron los perdidos y aprobar mejoras con 1 clic.
                  </p>
                </div>
              ) : (
                <>
                  {/* KPI row */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="card rounded-2xl p-4">
                      <p className="text-[11px] text-ink-3">Ganadas (WON)</p>
                      <p className="text-2xl font-bold font-mono text-emerald-600 dark:text-emerald-400 mt-1">
                        {activeReport.stats.wonCount}
                      </p>
                    </div>
                    <div className="card rounded-2xl p-4">
                      <p className="text-[11px] text-ink-3">Perdidas (LOST)</p>
                      <p className="text-2xl font-bold font-mono text-rose-600 dark:text-rose-400 mt-1">
                        {activeReport.stats.lostCount}
                      </p>
                    </div>
                    <div className="card rounded-2xl p-4">
                      <p className="text-[11px] text-ink-3">Abandonadas (&gt;24h)</p>
                      <p className="text-2xl font-bold font-mono text-amber-600 dark:text-amber-400 mt-1">
                        {activeReport.stats.abandonedCount}
                      </p>
                    </div>
                    <div className="card rounded-2xl p-4">
                      <p className="text-[11px] text-ink-3">Cierre con humana</p>
                      <p className="text-2xl font-bold font-mono text-violet-600 dark:text-violet-400 mt-1">
                        {activeReport.stats.humanClosedWonCount}
                      </p>
                    </div>
                  </div>

                  {/* Summary + Loss Reasons */}
                  <div className="card rounded-2xl p-5 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-ink">Diagnostico general</h3>
                      <span className="text-[11px] text-ink-3 font-mono inline-flex items-center gap-1">
                        <Clock size={12} /> {new Date(activeReport.createdAt).toLocaleString("es-PY")}
                      </span>
                    </div>
                    <p className="text-xs text-ink-2 leading-relaxed">{activeReport.summary}</p>

                    {activeReport.lossReasons.length > 0 && (
                      <div className="space-y-2 pt-2 border-t border-border">
                        <p className="text-xs font-semibold text-ink">Principales motivos de perdida / abandono</p>
                        <div className="space-y-2">
                          {activeReport.lossReasons.map((lr, idx) => (
                            <div key={idx} className="space-y-1">
                              <div className="flex justify-between text-xs">
                                <span className="text-ink-2">{lr.reason}</span>
                                <span className="font-mono font-semibold text-ink">{Math.round(lr.percentage)}%</span>
                              </div>
                              <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-rose-500"
                                  style={{ width: `${Math.min(100, Math.max(4, lr.percentage))}%` }}
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Two columns: Winning Patterns vs Drop-off Points */}
                  {(activeReport.winningPatterns.length > 0 || activeReport.dropOffPoints.length > 0) && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="card rounded-2xl p-5 space-y-3">
                        <div className="flex items-center gap-2">
                          <Trophy size={15} className="text-emerald-500" />
                          <h3 className="text-sm font-semibold text-ink">Lo que SI vendio</h3>
                        </div>
                        {activeReport.winningPatterns.length === 0 ? (
                          <p className="text-xs text-ink-3">Sin patrones destacados todavia.</p>
                        ) : (
                          <div className="space-y-3">
                            {activeReport.winningPatterns.map((wp, idx) => (
                              <div key={idx} className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3 space-y-1">
                                <div className="flex items-center justify-between gap-2">
                                  <p className="text-xs font-semibold text-ink">{wp.title}</p>
                                  <Badge variant="success">{wp.niche}</Badge>
                                </div>
                                {wp.objectionOrSituation && (
                                  <p className="text-[11px] text-ink-3">Situacion: {wp.objectionOrSituation}</p>
                                )}
                                <p className="text-xs text-ink-2">{wp.winningResponse}</p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="card rounded-2xl p-5 space-y-3">
                        <div className="flex items-center gap-2">
                          <Target size={15} className="text-amber-500" />
                          <h3 className="text-sm font-semibold text-ink">Donde se cayeron</h3>
                        </div>
                        {activeReport.dropOffPoints.length === 0 ? (
                          <p className="text-xs text-ink-3">Sin puntos de fuga detectados.</p>
                        ) : (
                          <div className="space-y-3">
                            {activeReport.dropOffPoints.map((dp, idx) => (
                              <div key={idx} className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 space-y-1">
                                <p className="text-xs font-semibold text-ink">{dp.stage}</p>
                                <p className="text-[11px] text-ink-3">{dp.pattern}</p>
                                <p className="text-xs text-ink-2">Ajuste: {dp.recommendedFix}</p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Actionable Suggestions */}
                  <div className="card rounded-2xl p-5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-ink">Mejoras sugeridas para el bot (1 clic)</h3>
                        <p className="text-xs text-ink-3">
                          Al aplicar, se guarda en el Conocimiento global del bot (<span className="font-mono">aprendizajes_ventas_aprobados.txt</span>) tras verificar politicas de Meta.
                        </p>
                      </div>
                    </div>

                    {activeReport.suggestions.length === 0 ? (
                      <p className="text-xs text-ink-3 py-3">No hay sugerencias nuevas en este reporte.</p>
                    ) : (
                      <div className="space-y-3">
                        {activeReport.suggestions.map((sug) => (
                          <div key={sug.id} className="rounded-xl border border-border p-4 space-y-2.5 bg-[var(--bg-surface)]">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-xs font-semibold text-ink">{sug.title}</span>
                                <Badge variant="brand">{sug.category}</Badge>
                                <Badge variant="default">{sug.niche}</Badge>
                                {sug.metaSafe ? (
                                  <Badge variant="success">
                                    <ShieldCheck size={10} className="mr-1" /> Meta-safe
                                  </Badge>
                                ) : (
                                  <Badge variant="warning">
                                    <ShieldAlert size={10} className="mr-1" /> Bloqueado Meta ({sug.flaggedTerms.join(", ")})
                                  </Badge>
                                )}
                              </div>
                              {sug.status === "applied" && <Badge variant="success">Aplicado a KB</Badge>}
                              {sug.status === "dismissed" && <Badge variant="default">Descartado</Badge>}
                            </div>

                            {sug.problem && <p className="text-[11.5px] text-ink-3">Problema detectado: {sug.problem}</p>}
                            <p className="text-xs text-ink rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-border p-2.5 whitespace-pre-line">
                              {sug.ruleText}
                            </p>

                            {sug.status === "pending" && (
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={!sug.metaSafe || busySuggestionId === sug.id}
                                  onClick={() => handleApplyLearning(activeReport.id, sug.id)}
                                  className="btn-primary rounded-xl text-xs !py-1.5 !px-3 disabled:opacity-50 inline-flex items-center gap-1.5"
                                >
                                  {busySuggestionId === sug.id ? (
                                    <Loader2 size={12} className="animate-spin" />
                                  ) : (
                                    <Check size={12} />
                                  )}
                                  Aplicar al bot
                                </button>
                                <button
                                  type="button"
                                  disabled={busySuggestionId === sug.id}
                                  onClick={() => handleDismissLearning(activeReport.id, sug.id)}
                                  className="btn-secondary rounded-xl text-xs !py-1.5 !px-3 disabled:opacity-50 inline-flex items-center gap-1.5"
                                >
                                  <X size={12} /> Descartar
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      ) : (
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* ── Left: personas + run ──────────────────────── */}
        <div className="space-y-5">
          <div className="card">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-[14px] font-[650] text-ink tracking-tight">Personas de prueba</h3>
              <Badge variant="default">{selectedPersonas.length}/{personas.length}</Badge>
            </div>
            <div className="space-y-2">
              {personas.map((p) => {
                const selected = selectedPersonas.includes(p.id);
                return (
                  <button
                    key={p.id}
                    onClick={() => togglePersona(p.id)}
                    disabled={running}
                    className={`w-full text-left p-2.5 rounded-md border transition-all ${selected ? "border-brand bg-brand-tint" : "border-border bg-background hover:bg-atlas-hover"}`}
                  >
                    <div className="flex items-start gap-2.5">
                      <span className="text-[20px]">{p.icon}</span>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p className="text-[12.5px] font-[600] text-ink">{p.name}</p>
                          {selected && <CheckCircle2 size={12} className="text-brand-text" />}
                        </div>
                        <p className="text-[11px] text-ink-3 mt-0.5 line-clamp-2">{p.description}</p>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
            <Button
              onClick={startRun}
              disabled={selectedPersonas.length === 0 || running}
              className="w-full mt-3"
            >
              {running ? <Loader2 className="animate-spin" size={14} /> : <Play size={14} />}
              {running ? "Ejecutando..." : `Iniciar test (${selectedPersonas.length})`}
            </Button>
          </div>

          <div className="card">
            <h3 className="text-[14px] font-[650] text-ink tracking-tight mb-3">Historial</h3>
            {recentRuns.length === 0 ? (
              <p className="text-[12px] text-ink-3 text-center py-3">Sin tests previos</p>
            ) : (
              <div className="space-y-1.5">
                {recentRuns.map((r) => (
                  <button
                    key={r.id}
                    onClick={() => loadRun(r.id)}
                    className={`w-full text-left p-2 rounded-md border transition-colors ${activeRun?.id === r.id ? "border-brand bg-brand-tint" : "border-border hover:bg-atlas-hover"}`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        {r.status === "running" ? (
                          <Loader2 className="animate-spin text-info" size={12} />
                        ) : r.score !== null && r.score >= 70 ? (
                          <CheckCircle2 className="text-success" size={12} />
                        ) : r.score !== null && r.score >= 40 ? (
                          <AlertTriangle className="text-warning" size={12} />
                        ) : (
                          <XCircle className="text-danger" size={12} />
                        )}
                        <span className="text-[12px] font-medium text-ink">
                          {r.score !== null ? `Score ${r.score}` : "..."}
                        </span>
                        <span className="text-[10.5px] text-ink-3">
                          {r._count?.cases || r.cases?.length || 0} casos
                        </span>
                      </div>
                      <span className="text-[10.5px] text-ink-3">
                        {new Date(r.startedAt).toLocaleDateString("es", { day: "2-digit", month: "short" })}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* ── Right: active run results ──────────────────── */}
        <div className="lg:col-span-2 space-y-4">
          {!activeRun ? (
            <div className="card text-center py-12">
              <FlaskConical size={36} className="mx-auto mb-3 text-ink-3 opacity-50" />
              <p className="text-[14px] font-[650] text-ink tracking-tight">Selecciona personas y ejecuta un test</p>
              <p className="text-[12px] text-ink-3 mt-1">Los resultados aparecerán aquí con score, hallazgos y sugerencias para mejorar la KB.</p>
            </div>
          ) : (
            <>
              <div className="card">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-[14px] font-[650] text-ink tracking-tight">Run {activeRun.id.substring(0, 8)}</h3>
                    <p className="text-[11.5px] text-ink-3 mt-0.5">
                      Iniciado {new Date(activeRun.startedAt).toLocaleString("es")}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    {activeRun.status === "running" ? (
                      <Badge variant="warning"><Loader2 className="animate-spin mr-1" size={10} />En progreso</Badge>
                    ) : (
                      <Badge variant={veredictoVariant(activeRun.score !== null && activeRun.score >= 70 ? "verde" : activeRun.score !== null && activeRun.score >= 40 ? "amarillo" : "rojo")}>
                        {activeRun.score !== null && activeRun.score >= 70 ? <TrendingUp size={10} className="mr-1" /> : <TrendingDown size={10} className="mr-1" />}
                        Score: {activeRun.score}
                      </Badge>
                    )}
                  </div>
                </div>
              </div>

              {activeRun.cases?.map((c) => (
                <div key={c.id} className="card">
                  <div className="flex items-center justify-between mb-3">
                    <div>
                      <h4 className="text-[13px] font-[650] text-ink tracking-tight">{c.personaName}</h4>
                      <p className="text-[11px] text-ink-3 mt-0.5">{c.transcript?.length || 0} turnos</p>
                    </div>
                    <Badge variant={veredictoVariant(c.veredicto)}>
                      {c.veredicto || "..."} · {c.score || 0}/100
                    </Badge>
                  </div>

                  {c.transcript && c.transcript.length > 0 && (
                    <details className="mb-3">
                      <summary className="text-[11.5px] text-ink-2 cursor-pointer hover:text-ink transition-colors flex items-center gap-1">
                        <ChevronRight size={12} /> Ver transcripción
                      </summary>
                      <div className="mt-2 space-y-1.5 p-3 rounded-md bg-atlas-subtle border border-border">
                        {c.transcript.map((m, i) => (
                          <div key={i} className={`text-[12px] ${m.role === "user" ? "text-ink-2" : "text-ink"}`}>
                            <span className="font-[600]">{m.role === "user" ? "Cliente" : "Agente"}:</span> {m.content}
                          </div>
                        ))}
                      </div>
                    </details>
                  )}

                  {c.hallazgos && c.hallazgos.length > 0 && (
                    <div className="space-y-2">
                      <h5 className="section-label">Hallazgos ({c.hallazgos.length})</h5>
                      {c.hallazgos.map((h, i) => (
                        <div key={i} className="p-2.5 rounded-md" style={{ background: "var(--warn-chip-bg)", border: "1px solid var(--warn-chip-border)" }}>
                          <div className="flex items-start gap-2">
                            <Sparkles size={12} className="text-warn-chip-text mt-0.5 flex-shrink-0" />
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 mb-1">
                                <span className="text-[11px] font-[600] text-warn-chip-text uppercase tracking-wide">{tipoLabels[h.tipo] || h.tipo}</span>
                                {h.gravedad && <span className={`text-[10.5px] ${gravedadColors[h.gravedad]}`}>({h.gravedad})</span>}
                              </div>
                              <p className="text-[12px] text-ink leading-relaxed">{h.descripcion}</p>
                              {h.tipo === "sugerencia" && h.pregunta && (
                                <Button size="sm" variant="outline" className="mt-2 text-[10.5px] !py-0.5 !px-2 !h-6">
                                  <Plus size={10} />Aplicar a KB
                                </Button>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </>
          )}
        </div>
      </div>
      )}
    </div>
  );
}