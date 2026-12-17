import { useEffect, useState } from "react";
import api from "../services/api";
import {
  Users, MessageSquare, Bot, DollarSign, TrendingUp, Target,
  BarChart3, Radio, Award, TrendingDown, Minus, Loader2, FlaskConical, CheckCircle2,
} from "lucide-react";
import { Badge } from "../components/ui/Badge";

export default function Analytics() {
  const [overview, setOverview] = useState<any>(null);
  const [messagesOverTime, setMessagesOverTime] = useState<any[]>([]);
  const [contactGrowth, setContactGrowth] = useState<any[]>([]);
  const [dealFunnel, setDealFunnel] = useState<any[]>([]);
  const [topBots, setTopBots] = useState<any[]>([]);
  const [revenueSource, setRevenueSource] = useState<any[]>([]);
  const [agentPerf, setAgentPerf] = useState<any[]>([]);
  const [forecast, setForecast] = useState<any>(null);
  const [playbooks, setPlaybooks] = useState<any[]>([]);
  const [abTestResults, setAbTestResults] = useState<any[]>([]);
  const [playbookAId, setPlaybookAId] = useState("");
  const [playbookBId, setPlaybookBId] = useState("");
  const [trafficSplit, setTrafficSplit] = useState(50);
  const [abBusy, setAbBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  async function loadPlaybooksAndTests() {
    try {
      const [pbRes, testsRes] = await Promise.all([
        api.get("/api/playbooks"),
        api.get("/api/playbooks/tests"),
      ]);
      const pbs = Array.isArray(pbRes.data) ? pbRes.data : [];
      setPlaybooks(pbs);
      if (pbs.length >= 2) {
        setPlaybookAId((prev) => prev || pbs[0].id);
        setPlaybookBId((prev) => prev || pbs[1].id);
      }
      const tests = Array.isArray(testsRes.data) ? testsRes.data.slice(0, 5) : [];
      const detailed = await Promise.all(
        tests.map((t: any) => api.get(`/api/playbooks/tests/${t.id}`).then((r) => r.data).catch(() => null)),
      );
      setAbTestResults(detailed.filter(Boolean));
    } catch {}
  }

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const [ov, msg, cg, df, tb, rs, ap, fc] = await Promise.all([
          api.get("/api/analytics/overview"),
          api.get("/api/analytics/messages-over-time"),
          api.get("/api/analytics/contact-growth"),
          api.get("/api/analytics/deal-funnel"),
          api.get("/api/analytics/top-bots"),
          api.get("/api/analytics/revenue-source"),
          api.get("/api/analytics/agent-performance"),
          api.get("/api/analytics/forecast"),
        ]);
        setOverview(ov.data);
        setMessagesOverTime(msg.data);
        setContactGrowth(cg.data);
        setDealFunnel(df.data);
        setTopBots(tb.data);
        setRevenueSource(rs.data);
        setAgentPerf(ap.data);
        setForecast(fc.data);
        await loadPlaybooksAndTests();
      } catch {} finally { setLoading(false); }
    })();
  }, []);

  async function handleSetDefaultPlaybook(id: string) {
    setAbBusy(true);
    try {
      await api.put(`/api/playbooks/${id}/default`);
      await loadPlaybooksAndTests();
    } catch {} finally { setAbBusy(false); }
  }

  async function handleCreateABTest() {
    if (!playbookAId || !playbookBId || playbookAId === playbookBId) return;
    setAbBusy(true);
    try {
      await api.post("/api/playbooks/tests", { playbookAId, playbookBId, trafficSplit });
      await loadPlaybooksAndTests();
    } catch {} finally { setAbBusy(false); }
  }

  async function handleCompleteABTest(testId: string) {
    setAbBusy(true);
    try {
      await api.post(`/api/playbooks/tests/${testId}/complete`);
      await loadPlaybooksAndTests();
    } catch {} finally { setAbBusy(false); }
  }

  const maxMessages = Math.max(...messagesOverTime.map((d) => d.count), 1);
  const maxContacts = Math.max(...contactGrowth.map((d) => d.total), 1);
  const maxFunnel = Math.max(...dealFunnel.map((d) => d.count), 1);

  if (loading) return <div className="flex items-center justify-center py-12 text-ink-3"><Loader2 className="animate-spin mr-2" size={20} />Cargando...</div>;

  return (
    <div>
      <div className="page-header">
        <div><h1>Analytics</h1><p>Metricas y estadisticas del sistema</p></div>
      </div>

      {overview && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5">
          {[
            { label: "Contactos", value: overview.totalContacts, icon: Users },
            { label: "Conversaciones", value: overview.totalConversations, icon: MessageSquare },
            { label: "Mensajes", value: overview.totalMessages, icon: BarChart3 },
            { label: "Deals", value: overview.totalDeals, icon: Target },
            { label: "Ganados", value: overview.wonDeals, icon: TrendingUp },
            { label: "Ingresos", value: `Gs. ${Math.round(overview.totalValue || 0).toLocaleString("es-PY")}`, icon: DollarSign },
            { label: "Conversión", value: `${overview.conversionRate}%`, icon: TrendingUp },
            { label: "Bots activos", value: overview.activeBots, icon: Bot },
          ].map((s) => (
            <div key={s.label} className="card p-3">
              <div className="flex items-center gap-2 mb-1"><s.icon size={14} className="text-ink-3" /><span className="text-[11px] text-ink-2">{s.label}</span></div>
              <p className="text-[20px] font-[650] text-ink tracking-tight">{s.value}</p>
            </div>
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-5">
        <div className="card p-4">
          <h3 className="text-sm font-[650] mb-3 text-ink tracking-tight">Mensajes (30 dias)</h3>
          {messagesOverTime.length > 0 ? (
            <div className="flex items-end gap-1 h-40">
              {messagesOverTime.map((d, i) => (
                <div key={i} className="flex-1 flex flex-col items-center gap-1 group">
                  <div className="w-full rounded-t" style={{ height: `${(d.count / maxMessages) * 100}%`, minHeight: d.count > 0 ? 4 : 0, background: d.count > 0 ? "var(--accent)" : "var(--bg-muted)", opacity: d.count > 0 ? 0.8 : 0.2 }} title={`${d.date}: ${d.count}`} />
                  {i % 5 === 0 && <span className="text-[9px] text-ink-3">{d.date.slice(5)}</span>}
                </div>
              ))}
            </div>
          ) : <div className="h-40 flex items-center justify-center text-ink-3 text-sm">Sin datos</div>}
        </div>

        <div className="card p-4">
          <h3 className="text-sm font-[650] mb-3 text-ink tracking-tight">Contactos (30 dias)</h3>
          {contactGrowth.length > 0 ? (
            <div className="flex items-end gap-1 h-40">
              {contactGrowth.map((d, i) => (
                <div key={i} className="flex-1 flex flex-col items-center gap-1">
                  <div className="w-full rounded-t" style={{ height: `${(d.total / maxContacts) * 100}%`, minHeight: d.total > 0 ? 4 : 0, background: "var(--info)", opacity: 0.7 }} title={`${d.date}: +${d.new}, ${d.total} total`} />
                  {i % 5 === 0 && <span className="text-[9px] text-ink-3">{d.date.slice(5)}</span>}
                </div>
              ))}
            </div>
          ) : <div className="h-40 flex items-center justify-center text-ink-3 text-sm">Sin datos</div>}
        </div>
      </div>

      {/* ── Forecast + Revenue by Source ──────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-5">
        {forecast && (
          <div className="card p-4">
            <h3 className="text-sm font-[650] mb-3 text-ink tracking-tight flex items-center gap-2">
              <Award size={14} className="text-warn-chip-text" />Pronóstico
            </h3>
            <div className="flex items-end gap-3">
              <div>
                <p className="text-[28px] font-[650] text-ink tracking-tight">Gs. {Math.round(forecast.nextMonth || 0).toLocaleString("es-PY")}</p>
                <p className="text-[11px] text-ink-3 mt-1">Próximo mes estimado</p>
              </div>
              <Badge variant={forecast.trend === "up" ? "success" : forecast.trend === "down" ? "danger" : "default"}>
                {forecast.trend === "up" ? <TrendingUp size={10} className="mr-1" /> : forecast.trend === "down" ? <TrendingDown size={10} className="mr-1" /> : <Minus size={10} className="mr-1" />}
                {forecast.trend === "up" ? "Al alza" : forecast.trend === "down" ? "Baja" : "Estable"}
              </Badge>
            </div>
            {forecast.past?.length > 0 && (
              <div className="mt-3 space-y-1">
                {forecast.past.slice(-3).map((m: any) => (
                  <div key={m.month} className="flex justify-between text-[11.5px]">
                    <span className="text-ink-2">{m.month}</span>
                    <span className="font-[600] text-ink">Gs. {Math.round(m.revenue || 0).toLocaleString("es-PY")}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {revenueSource.length > 0 && (
          <div className="card p-4">
            <h3 className="text-sm font-[650] mb-3 text-ink tracking-tight flex items-center gap-2">
              <Radio size={14} className="text-ink-3" />Revenue por fuente
            </h3>
            <div className="space-y-2">
              {revenueSource.map((s) => (
                <div key={s.source} className="flex items-center justify-between p-2 rounded" style={{ background: "var(--bg-panel)" }}>
                  <div>
                    <p className="text-[12.5px] font-[600] text-ink">{s.source}</p>
                    <p className="text-[10.5px] text-ink-3">{s.leads} leads · {s.conversions} conv</p>
                  </div>
                  <div className="text-right">
                    <p className="text-[13px] font-[650] text-ink">Gs. {Math.round(s.revenue || 0).toLocaleString("es-PY")}</p>
                    <p className="text-[10px] text-ink-3">ROAS Gs. {Math.round(s.roas || 0).toLocaleString("es-PY")}/lead</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* ── Deal Funnel + Agent Performance ──────── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-5">
        <div className="card p-4">
          <h3 className="text-sm font-[650] mb-3 text-ink tracking-tight">Embudo de Ventas</h3>
          {dealFunnel.length > 0 ? (
            <div className="space-y-2">
              {dealFunnel.map((stage) => (
                <div key={stage.stage} className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: stage.color }} />
                  <span className="text-[12px] w-28 truncate text-ink-2">{stage.stage}</span>
                  <div className="flex-1 h-6 rounded-full overflow-hidden" style={{ background: "var(--bg-muted)" }}>
                    <div className="h-full rounded-full" style={{ width: `${(stage.count / maxFunnel) * 100}%`, background: stage.color, opacity: 0.8 }} />
                  </div>
                  <span className="text-[12px] font-[600] text-ink w-8 text-right">{stage.count}</span>
                </div>
              ))}
            </div>
          ) : <div className="py-8 text-center text-ink-3 text-sm">Sin datos</div>}
        </div>

        {agentPerf.length > 0 && (
          <div className="card p-4">
            <h3 className="text-sm font-[650] mb-3 text-ink tracking-tight">Performance Agentes</h3>
            <div className="space-y-2">
              {agentPerf.map((a) => (
                <div key={a.id} className="flex items-center justify-between p-2 rounded" style={{ background: "var(--bg-panel)" }}>
                  <div>
                    <p className="text-[12.5px] font-[600] text-ink">{a.name}</p>
                    <p className="text-[10.5px] text-ink-3">{a.totalResponses} respuestas</p>
                  </div>
                  <div className="text-right">
                    <p className="text-[13px] font-[650] text-ink">{a.wonDeals}/{a.assignedDeals}</p>
                    <Badge variant={a.conversionRate > 30 ? "success" : "default"}>{a.conversionRate}%</Badge>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Top Bots */}
      {topBots.length > 0 && (
        <div className="card p-4 mb-5">
          <h3 className="text-sm font-[650] mb-3 text-ink tracking-tight">Top Bots</h3>
          <div className="space-y-2">
            {topBots.map((bot, i) => (
              <div key={bot.id} className="flex items-center gap-3 p-2 rounded" style={{ background: "var(--bg-panel)" }}>
                <span className="text-[11px] font-[600] text-ink-3 w-5 text-center">{i + 1}</span>
                <div className="flex-1">
                  <p className="text-[12.5px] font-[600] text-ink">{bot.name}</p>
                  <p className="text-[10.5px] text-ink-3">{bot.conversations} conversaciones</p>
                </div>
                <Badge variant={bot.isActive ? "success" : "default"}>{bot.isActive ? "Activo" : "Inactivo"}</Badge>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Estrategias de Venta (Playbooks) & Test A/B */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-5">
        <div className="card p-4">
          <div className="flex items-center gap-2 mb-3">
            <Award size={15} className="text-ink-3" />
            <h3 className="text-sm font-[650] text-ink tracking-tight">Estrategias de Venta (Playbooks)</h3>
          </div>
          {playbooks.length > 0 ? (
            <div className="space-y-2">
              {playbooks.map((pb) => (
                <div key={pb.id} className="flex items-center justify-between gap-2 p-2.5 rounded" style={{ background: "var(--bg-panel)" }}>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="text-[12.5px] font-[600] text-ink truncate">{pb.name}</p>
                      <Badge variant="default">{pb.methodology}</Badge>
                      {pb.isDefault && <Badge variant="success">Por defecto</Badge>}
                    </div>
                    {pb.description && <p className="text-[11px] text-ink-3 truncate mt-0.5">{pb.description}</p>}
                  </div>
                  {!pb.isDefault && (
                    <button
                      onClick={() => handleSetDefaultPlaybook(pb.id)}
                      disabled={abBusy}
                      className="text-[11px] px-2.5 py-1 rounded border border-border text-ink-2 hover:text-ink disabled:opacity-50"
                    >
                      Usar por defecto
                    </button>
                  )}
                </div>
              ))}
            </div>
          ) : <p className="text-sm text-ink-3">No hay playbooks configurados</p>}
        </div>

        <div className="card p-4">
          <div className="flex items-center gap-2 mb-3">
            <FlaskConical size={15} className="text-ink-3" />
            <h3 className="text-sm font-[650] text-ink tracking-tight">Test A/B de Metodologias</h3>
          </div>

          {playbooks.length >= 2 && (
            <div className="flex flex-wrap items-center gap-2 mb-4 p-2.5 rounded" style={{ background: "var(--bg-panel)" }}>
              <select value={playbookAId} onChange={(e) => setPlaybookAId(e.target.value)} className="text-[12px] py-1 px-2 rounded border border-border bg-background text-ink flex-1 min-w-[140px]">
                {playbooks.map((pb) => <option key={pb.id} value={pb.id}>A: {pb.name}</option>)}
              </select>
              <span className="text-[11px] text-ink-3">vs</span>
              <select value={playbookBId} onChange={(e) => setPlaybookBId(e.target.value)} className="text-[12px] py-1 px-2 rounded border border-border bg-background text-ink flex-1 min-w-[140px]">
                {playbooks.map((pb) => <option key={pb.id} value={pb.id}>B: {pb.name}</option>)}
              </select>
              <input
                type="number"
                min={10}
                max={90}
                value={trafficSplit}
                onChange={(e) => setTrafficSplit(Number(e.target.value) || 50)}
                className="text-[12px] py-1 px-2 rounded border border-border bg-background text-ink w-16"
                title="% trafico para A"
              />
              <button
                onClick={handleCreateABTest}
                disabled={abBusy || !playbookAId || !playbookBId || playbookAId === playbookBId}
                className="text-[12px] px-3 py-1 rounded bg-accent text-white font-medium disabled:opacity-50"
              >
                Iniciar Test A/B
              </button>
            </div>
          )}

          {abTestResults.length > 0 ? (
            <div className="space-y-3">
              {abTestResults.map((res) => (
                <div key={res.test.id} className="p-3 rounded border border-border" style={{ background: "var(--bg-panel)" }}>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <div className="flex items-center gap-2">
                      <Badge variant={res.status === "running" ? "success" : "default"}>
                        {res.status === "running" ? "En curso" : "Finalizado"}
                      </Badge>
                      <span className="text-[11px] text-ink-3">
                        Confianza: {res.significance.confidence}%
                        {res.significance.winner ? ` · Ganador: ${res.significance.winner}` : ""}
                      </span>
                    </div>
                    {res.status === "running" && (
                      <button
                        onClick={() => handleCompleteABTest(res.test.id)}
                        disabled={abBusy}
                        className="text-[11px] px-2 py-0.5 rounded border border-border text-ink-2 hover:text-ink flex items-center gap-1"
                      >
                        <CheckCircle2 size={12} /> Finalizar
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[11.5px]">
                    {[
                      { label: "A", data: res.variantA },
                      { label: "B", data: res.variantB },
                    ].map(({ label, data }) => (
                      <div key={label} className="p-2 rounded border border-border bg-background">
                        <p className="font-[600] text-ink truncate">{label}: {data.name}</p>
                        <p className="text-ink-2 mt-0.5">
                          {data.converted}/{data.total} ventas ({data.conversionRate}%)
                        </p>
                        <p className="text-ink-3">Total: {Math.round(data.totalValue || 0).toLocaleString("es-PY")} Gs.</p>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : <p className="text-sm text-ink-3">Sin tests A/B creados todavia</p>}
        </div>
      </div>
    </div>
  );
}
