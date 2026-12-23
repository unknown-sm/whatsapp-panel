import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  MessageSquare,
  Clock,
  TrendingUp,
  Target,
  Truck,
  Loader2,
  ShoppingBag,
  CheckCircle2,
  CalendarClock,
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
  followUpUniqueContacts?: number;
  followUpRepliedContacts?: number;
  followUpConvertedDeals?: number;
  followUpWonDeals?: number;
  followUpConvertedValue?: number;
  followUpWonValue?: number;
  followUpConversionRate?: number;
  followUpReplyToOrderRate?: number;
  responseRate: number;
  inboundConversations: number;
  respondedConversations: number;
  revenue: {
    totalValue: number;
    validValue: number;
    wonValue: number;
    openValue: number;
    lostValue: number;
    totalDeals: number;
    validDeals: number;
    openDeals: number;
    wonDeals: number;
    lostDeals: number;
    conversionRate: number;
    chatToOrderRate: number;
    chatToWonRate: number;
    deliveryRate: number;
    avgTicketWon: number;
    todayOrders: number;
    todayOrdersValue: number;
    needsCoordination: number;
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

  const topStats: Array<{
    label: string;
    value: string;
    sub: string;
    sub2?: string;
    sub2Class?: string;
    icon: typeof MessageSquare;
    color: string;
  }> = [
    {
      label: "Chats recibidos",
      value: summary ? String(summary.inboundConversations) : "—",
      sub: summary
        ? `${summary.waitingAgent > 0 ? `${summary.waitingAgent} por atender` : "Sin pendientes"} · ${summary.activeBots} bots`
        : "",
      icon: MessageSquare,
      color: "var(--info)",
    },
    {
      label: "Pedidos generados",
      value: summary ? String(summary.revenue.validDeals) : "—",
      sub: summary
        ? summary.revenue.lostDeals > 0
          ? `Sin cancelados · ${summary.revenue.lostDeals} cancel.`
          : "Sin cancelados en el período"
        : "",
      icon: ShoppingBag,
      color: "var(--accent)",
    },
    {
      label: "Cierre Chat → Pedido",
      value: summary ? `${summary.revenue.chatToOrderRate}%` : "—",
      sub: summary
        ? `${summary.revenue.validDeals} de ${summary.inboundConversations} chats`
        : "",
      icon: TrendingUp,
      color: "var(--success)",
    },
    {
      label: "Seguimientos",
      value: summary ? String(summary.followUpsSent) : "—",
      sub: summary
        ? `${summary.followUpsReplied} respondieron (${summary.followUpReplyRate}%) · ${summary.followUpUniqueContacts ?? 0} clientes`
        : "",
      sub2: summary
        ? (summary.followUpConvertedDeals ?? 0) > 0
          ? `${summary.followUpConvertedDeals} pedidos recuperados (${summary.followUpReplyToOrderRate ?? 0}% de resp.) · ${formatGs(summary.followUpConvertedValue)}`
          : "0 pedidos recuperados aún"
        : undefined,
      sub2Class:
        (summary?.followUpConvertedDeals ?? 0) > 0
          ? "text-emerald-600 dark:text-emerald-400 font-medium"
          : "text-ink-3",
      icon: Clock,
      color: "var(--warning)",
    },
  ];

  const revenueStats = summary
    ? [
        {
          label: "Cobrado / Entregado",
          value: formatGs(summary.revenue.wonValue),
          sub: `${summary.revenue.wonDeals} pedidos · Prom. ${formatGs(summary.revenue.avgTicketWon)}`,
          icon: Target,
          color: "var(--success)",
        },
        {
          label: "Por entregar (en curso)",
          value: formatGs(summary.revenue.openValue),
          sub: `${summary.revenue.openDeals} pedidos: ${summary.revenue.needsCoordination} coord. · ${summary.revenue.readyForDispatch} listos · ${summary.revenue.inTransit} camino`,
          icon: Truck,
          color: "var(--info)",
        },
        {
          label: "Efectividad de entrega",
          value: `${summary.revenue.deliveryRate}%`,
          sub: `${summary.revenue.wonDeals} entregados · ${summary.revenue.lostDeals} cancelados`,
          icon: CheckCircle2,
          color: "var(--accent)",
        },
        {
          label: "Pedidos de HOY",
          value: `${summary.revenue.todayOrders}`,
          sub: `${formatGs(summary.revenue.todayOrdersValue)} hoy`,
          icon: CalendarClock,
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
        {topStats.map((stat) => (
          <div key={stat.label} className="card flex items-center gap-4">
            <div className="w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: "var(--bg-muted)" }}>
              <stat.icon size={22} style={{ color: stat.color }} />
            </div>
            <div className="min-w-0">
              <p className="text-sm" style={{ color: "var(--text-secondary)" }}>{stat.label}</p>
              <p className="text-2xl font-bold" style={{ color: "var(--text-primary)" }}>{stat.value}</p>
              {stat.sub && <p className="text-xs text-ink-3 truncate mt-0.5" title={stat.sub}>{stat.sub}</p>}
              {stat.sub2 && (
                <p className={`text-[11px] truncate mt-0.5 ${stat.sub2Class || "text-ink-3"}`} title={stat.sub2}>
                  {stat.sub2}
                </p>
              )}
            </div>
          </div>
        ))}
      </div>

      {summary && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          {revenueStats.map((stat) => (
            <div key={stat.label} className="card flex items-center gap-4">
              <div className="w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: "var(--bg-muted)" }}>
                <stat.icon size={22} style={{ color: stat.color }} />
              </div>
              <div className="min-w-0">
                <p className="text-sm" style={{ color: "var(--text-secondary)" }}>{stat.label}</p>
                <p className="text-2xl font-bold" style={{ color: "var(--text-primary)" }}>{stat.value}</p>
                {stat.sub && <p className="text-xs text-ink-3 truncate mt-0.5" title={stat.sub}>{stat.sub}</p>}
              </div>
            </div>
          ))}
        </div>
      )}

      {summary && (
        <div className="card !p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold" style={{ color: "var(--text-primary)" }}>
                Embudo comercial del período
              </h2>
              <p className="text-xs text-ink-3">
                La efectividad de entrega se calcula solo sobre pedidos resueltos (entregados vs cancelados), sin castigar pedidos en camino.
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

          <div className="space-y-3">
            {[
              {
                label: "Chats recibidos",
                count: summary.inboundConversations,
                pct: 100,
                hint: "100%",
                barClass: "bg-sky-500",
              },
              {
                label: "Pedidos generados (sin cancelados)",
                count: summary.revenue.validDeals,
                pct: Math.min(100, Math.max(summary.revenue.validDeals > 0 ? 4 : 0, summary.revenue.chatToOrderRate)),
                hint: `${summary.revenue.chatToOrderRate}% de chats`,
                barClass: "bg-violet-500",
              },
              {
                label: "Entregados / Cobrados",
                count: summary.revenue.wonDeals,
                pct: Math.min(100, Math.max(summary.revenue.wonDeals > 0 ? 4 : 0, summary.revenue.chatToWonRate)),
                hint: `${summary.revenue.deliveryRate}% efectividad · ${summary.revenue.chatToWonRate}% de chats`,
                barClass: "bg-emerald-500",
              },
            ].map((row) => (
              <div key={row.label} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-ink">{row.label}</span>
                  <span className="text-ink-3">
                    <strong className="text-ink">{row.count}</strong> · {row.hint}
                  </span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-[var(--bg-muted)] overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${row.barClass}`}
                    style={{ width: `${row.pct}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border/60 text-xs">
            <span className="px-2.5 py-1 rounded-full bg-blue-500/15 text-blue-600 dark:text-blue-300 font-medium">
              En curso: {summary.revenue.openDeals} ({formatGs(summary.revenue.openValue)})
            </span>
            <span className="px-2.5 py-1 rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-300 font-medium">
              Cancelados: {summary.revenue.lostDeals} ({formatGs(summary.revenue.lostValue)})
            </span>
            <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 font-medium">
              Ticket prom. cobrado: {formatGs(summary.revenue.avgTicketWon)}
            </span>
            <span className="px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-300 font-medium">
              Por seguimiento: {summary.followUpConvertedDeals ?? 0} pedidos ({summary.followUpWonDeals ?? 0} cobrados · {formatGs(summary.followUpConvertedValue)})
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
