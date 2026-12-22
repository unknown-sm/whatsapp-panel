import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Bot,
  MessageSquare,
  Clock,
  TrendingUp,
  DollarSign,
  Target,
  BarChart3,
  ArrowUpRight,
  Truck,
  Loader2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import api from "../services/api";

type DashboardRange = "today" | "7d" | "30d" | "all";

interface DashboardSummary {
  range: DashboardRange;
  activeBots: number;
  totalConversations: number;
  waitingAgent: number;
  followUpsSent: number;
  followUpsReplied: number;
  followUpReplyRate: number;
  responseRate: number;
  inboundConversations: number;
  respondedConversations: number;
  revenue: {
    totalValue: number;
    wonValue: number;
    openValue: number;
    totalDeals: number;
    openDeals: number;
    wonDeals: number;
    lostDeals: number;
    conversionRate: number;
    todayOrders: number;
    readyForDispatch: number;
    inTransit: number;
  };
}

function formatGs(value?: number) {
  return `Gs. ${Math.round(Number(value || 0)).toLocaleString("es-PY")}`;
}

export default function Dashboard() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [range, setRange] = useState<DashboardRange>("30d");
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .get("/api/analytics/dashboard-summary", { params: { range } })
      .then((res) => {
        if (!cancelled) setSummary(res.data);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [range]);

  const stats = [
    {
      label: t("dashboard.active_bots"),
      value: summary ? String(summary.activeBots) : "—",
      sub: "En línea para responder",
      icon: Bot,
      color: "var(--success)",
    },
    {
      label: t("dashboard.conversations"),
      value: summary ? String(summary.totalConversations) : "—",
      sub: summary
        ? summary.waitingAgent > 0
          ? `${summary.waitingAgent} por atender`
          : "Sin pendientes"
        : "",
      icon: MessageSquare,
      color: "var(--info)",
    },
    {
      label: t("dashboard.followups"),
      value: summary ? String(summary.followUpsSent) : "—",
      sub: summary
        ? `${summary.followUpsReplied} respondieron (${summary.followUpReplyRate}%)`
        : "",
      icon: Clock,
      color: "var(--warning)",
    },
    {
      label: t("dashboard.response_rate"),
      value: summary ? `${summary.responseRate}%` : "—",
      sub: summary
        ? `${summary.respondedConversations} de ${summary.inboundConversations} chats`
        : "",
      icon: TrendingUp,
      color: "var(--accent)",
    },
  ];

  const revenueStats = summary
    ? [
        {
          label: t("dashboard.pipeline_value"),
          value: formatGs(summary.revenue.totalValue),
          sub: `${summary.revenue.totalDeals} pedidos`,
          icon: DollarSign,
          color: "var(--accent)",
        },
        {
          label: t("dashboard.won_deals"),
          value: formatGs(summary.revenue.wonValue),
          sub: `${summary.revenue.wonDeals} entregados / ganados`,
          icon: Target,
          color: "var(--success)",
        },
        {
          label: t("dashboard.open_deals"),
          value: String(summary.revenue.openDeals),
          sub: `${summary.revenue.readyForDispatch} listos · ${summary.revenue.inTransit} en camino`,
          icon: BarChart3,
          color: "var(--info)",
        },
        {
          label: t("dashboard.conversion"),
          value: `${summary.revenue.conversionRate}%`,
          sub: `${summary.revenue.todayOrders} pedidos hoy`,
          icon: ArrowUpRight,
          color: "var(--warning)",
        },
      ]
    : [];

  return (
    <div>
      <div className="page-header flex-wrap gap-3">
        <div>
          <h1>{t("dashboard.title")}</h1>
          <p>{t("dashboard.subtitle")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ["today", "Hoy"],
              ["7d", "7 días"],
              ["30d", "30 días"],
              ["all", "Todo"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setRange(key)}
              className={`h-8 px-3 rounded-full text-xs font-semibold border transition-colors ${
                range === key
                  ? "bg-violet-600 text-white border-violet-600"
                  : "border-border text-ink-2 hover:text-ink hover:bg-[var(--bg-hover)]"
              }`}
            >
              {label}
            </button>
          ))}
          {loading && <Loader2 size={15} className="animate-spin text-ink-3 ml-1" />}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
        {stats.map((stat) => (
          <div key={stat.label} className="card flex items-center gap-4">
            <div className="w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: "var(--bg-muted)" }}>
              <stat.icon size={22} style={{ color: stat.color }} />
            </div>
            <div className="min-w-0">
              <p className="text-sm" style={{ color: "var(--text-secondary)" }}>{stat.label}</p>
              <p className="text-2xl font-bold" style={{ color: "var(--text-primary)" }}>{stat.value}</p>
              {stat.sub && <p className="text-xs text-ink-3 truncate mt-0.5">{stat.sub}</p>}
            </div>
          </div>
        ))}
      </div>

      {summary && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
          {revenueStats.map((stat) => (
            <div key={stat.label} className="card flex items-center gap-4">
              <div className="w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: "var(--bg-muted)" }}>
                <stat.icon size={22} style={{ color: stat.color }} />
              </div>
              <div className="min-w-0">
                <p className="text-sm" style={{ color: "var(--text-secondary)" }}>{stat.label}</p>
                <p className="text-2xl font-bold" style={{ color: "var(--text-primary)" }}>{stat.value}</p>
                {stat.sub && <p className="text-xs text-ink-3 truncate mt-0.5">{stat.sub}</p>}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="card !p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="max-w-xl">
          <h2 className="text-lg font-semibold mb-1.5" style={{ color: "var(--text-primary)" }}>{t("dashboard.welcome_title")}</h2>
          <p className="text-sm leading-relaxed" style={{ color: "var(--text-secondary)" }}>
            {t("dashboard.welcome_text")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => navigate("/conversations")}
            className="h-9 px-3.5 rounded-xl border border-border text-xs font-semibold text-ink hover:border-violet-500 inline-flex items-center gap-1.5"
          >
            <MessageSquare size={14} /> Ir a Conversaciones
          </button>
          <button
            type="button"
            onClick={() => navigate("/pipeline")}
            className="h-9 px-3.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Truck size={14} /> Ver Pedidos Confirmados
          </button>
        </div>
      </div>
    </div>
  );
}
