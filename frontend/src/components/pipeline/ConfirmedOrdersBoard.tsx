import { useMemo, useState } from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  TouchSensor,
  closestCorners,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  AlertTriangle,
  Bot,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Edit3,
  GripVertical,
  MapPin,
  MessageSquare,
  Search,
  Trophy,
  Truck,
  UserCheck,
  X,
  XCircle,
} from "lucide-react";
import type { Deal } from "../../store/pipelineStore";
import { buildDeliveryDispatchText } from "../../utils/whatsappFormat";

export type ConfirmedOrderStage =
  | "bot_confirmed"
  | "human_reconfirmed"
  | "in_transit"
  | "delivered"
  | "cancelled";

type WindowRange = "today" | "3d" | "7d" | "all_pending";
type UrgencyFilter = "all" | "needs_human" | "today_only" | "overdue" | "missing_gps";

export interface DispatchWindowStatusInfo {
  todayKey: string;
  displayDate: string;
  isWorkingDay: boolean;
  cutoffTime: string;
  cutoffMinutes: number;
  autoTransitMinutes: number;
  closedManuallyToday: boolean;
  closedAt: string | null;
  closedAtLabel: string | null;
  isCutoffPassed: boolean;
  isOpenForToday: boolean;
  reason: "open" | "closed_manually" | "cutoff_passed" | "non_working_day";
}

interface ConfirmedOrdersBoardProps {
  deals: Deal[];
  dispatchStatus?: DispatchWindowStatusInfo | null;
  dispatchActionLoading?: boolean;
  dispatchStatusNotice?: { ok: boolean; text: string } | null;
  onCloseDispatchToday?: () => Promise<void>;
  onReopenDispatchToday?: () => Promise<void>;
  onChangeOrderStage: (dealId: string, stage: ConfirmedOrderStage) => Promise<void>;
  onOpenChat: (chatId: string) => void;
  onEditDeal: (deal: Deal) => void;
}

const PY_TZ = "America/Asuncion";

function formatMoney(value: number, currency?: string | null): string {
  const num = Number(value || 0);
  if (currency === "USD") return `$${num.toLocaleString("en-US")}`;
  return `Gs. ${Math.round(num).toLocaleString("es-PY")}`;
}

function getParaguayDayKey(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: PY_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const y = parts.find((p) => p.type === "year")?.value || "2026";
  const m = parts.find((p) => p.type === "month")?.value || "01";
  const d = parts.find((p) => p.type === "day")?.value || "01";
  return `${y}-${m}-${d}`;
}

function getParaguayDaysDiff(createdAtIso: string, now = new Date()): number {
  const createdKey = getParaguayDayKey(new Date(createdAtIso));
  const todayKey = getParaguayDayKey(now);
  const [cy, cm, cd] = createdKey.split("-").map(Number);
  const [ty, tm, td] = todayKey.split("-").map(Number);
  const cUtc = Date.UTC(cy, cm - 1, cd);
  const tUtc = Date.UTC(ty, tm - 1, td);
  return Math.max(0, Math.round((tUtc - cUtc) / (24 * 60 * 60 * 1000)));
}

function formatParaguayTime(iso: string): string {
  return new Intl.DateTimeFormat("es-PY", {
    timeZone: PY_TZ,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

/**
 * Asigna un número de orden fijo por día (horario Paraguay) empezando en #01.
 * Incluye pedidos cancelados/perdidos en la cuenta del día para que los números
 * no se corran si se cancela un pedido ya anotado o enviado al delivery.
 */
export function computeDailyOrderNumbers(deals: Deal[]): Map<string, string> {
  const byDay = new Map<string, Deal[]>();
  for (const deal of deals) {
    const key = getParaguayDayKey(new Date(deal.createdAt));
    const list = byDay.get(key) || [];
    list.push(deal);
    byDay.set(key, list);
  }
  const result = new Map<string, string>();
  for (const list of byDay.values()) {
    list.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    list.forEach((deal, idx) => {
      result.set(deal.id, `#${String(idx + 1).padStart(2, "0")}`);
    });
  }
  return result;
}

function formatOrderAgeBadge(
  iso: string,
  isPending: boolean,
  orderNumber?: string,
): {
  label: string;
  code: string;
  isToday: boolean;
  isOverdue: boolean;
} {
  const date = new Date(iso);
  const diff = getParaguayDaysDiff(iso);
  const hhmm = formatParaguayTime(iso);
  const numPart = orderNumber ? ` ${orderNumber}` : "";

  if (diff === 0) {
    return { label: `HOY${numPart} · ${hhmm}`, code: `HOY${numPart}`, isToday: true, isOverdue: false };
  }
  if (diff === 1) {
    return { label: `AYER${numPart} · ${hhmm}`, code: `AYER${numPart}`, isToday: false, isOverdue: isPending };
  }
  if (diff <= 6) {
    const weekday = new Intl.DateTimeFormat("es-PY", {
      timeZone: PY_TZ,
      weekday: "long",
    })
      .format(date)
      .replace(/^\w/, (c) => c.toUpperCase());
    const shortDay = weekday.slice(0, 3);
    return { label: `${shortDay}${numPart} · hace ${diff}d`, code: `${shortDay}${numPart}`, isToday: false, isOverdue: isPending };
  }
  const ddmm = new Intl.DateTimeFormat("es-PY", {
    timeZone: PY_TZ,
    day: "2-digit",
    month: "2-digit",
  }).format(date);
  return { label: `${ddmm}${numPart} · hace ${diff}d`, code: `${ddmm}${numPart}`, isToday: false, isOverdue: isPending };
}

export function deriveConfirmedOrderStage(deal: Deal): ConfirmedOrderStage {
  if (deal.status === "LOST") return "cancelled";
  if (deal.status === "WON") return "delivered";
  const lowerTags = (deal.tags || []).map((t) => t.toLowerCase());
  if (lowerTags.includes("en-camino")) return "in_transit";
  if (deal.orderTracking?.autoStage === "in_transit") return "in_transit";
  if (lowerTags.includes("reconfirmado-humano")) return "human_reconfirmed";
  if (deal.orderTracking?.autoStage === "human_reconfirmed") return "human_reconfirmed";
  return "bot_confirmed";
}

const ENCOMIENDA_RE =
  /\b(encomienda|interior|agencia|concepci[oó]n|encarnaci[oó]n|ciudad\s+del\s+este|cde|pedro\s+juan|coronel\s+oviedo|caaguaz[uú]|villarrica|pilar|salto\s+del\s+guair[aá]|caacup[eé]|paraguar[ií]|san\s+pedro|horqueta|san\s+ignacio|santa\s+rita|hernandarias|minga\s+guaz[uú])\b/i;

function isEncomiendaDeal(deal: Deal): boolean {
  if ((deal.tags || []).some((t) => /encomienda/i.test(t))) return true;
  const text = [
    deal.name,
    deal.notes,
    deal.contact?.address,
    deal.contact?.locationName,
  ].filter(Boolean).join(" ");
  return ENCOMIENDA_RE.test(text);
}

function hasMissingGps(deal: Deal): boolean {
  if (isEncomiendaDeal(deal)) return false;
  const missingTag = (deal.tags || []).some((t) => /falta-gps|falta gps/i.test(t));
  const hasCoords = deal.contact?.latitude !== null && deal.contact?.latitude !== undefined;
  return missingTag || (deal.status === "OPEN" && !hasCoords);
}

const COLUMNS: Array<{
  id: ConfirmedOrderStage;
  title: string;
  subtitle: string;
  accentColor: string;
  badgeBg: string;
  icon: typeof Bot;
}> = [
  {
    id: "bot_confirmed",
    title: "Confirmado por Bot",
    subtitle: "Falta reconfirmación humana",
    accentColor: "#F59E0B",
    badgeBg: "bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/30",
    icon: Bot,
  },
  {
    id: "human_reconfirmed",
    title: "Reconfirmado por Humano",
    subtitle: "Listo para preparar / reparto",
    accentColor: "#3B82F6",
    badgeBg: "bg-blue-500/15 text-blue-600 dark:text-blue-300 border-blue-500/30",
    icon: UserCheck,
  },
  {
    id: "in_transit",
    title: "En camino / Despachado",
    subtitle: "Seguimiento hasta entrega",
    accentColor: "#8B5CF6",
    badgeBg: "bg-violet-500/15 text-violet-600 dark:text-violet-300 border-violet-500/30",
    icon: Truck,
  },
  {
    id: "delivered",
    title: "Entregado / Cobrado",
    subtitle: "Cerrado ganado",
    accentColor: "#10B981",
    badgeBg: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30",
    icon: Trophy,
  },
];

export default function ConfirmedOrdersBoard({
  deals,
  dispatchStatus,
  dispatchActionLoading = false,
  dispatchStatusNotice,
  onCloseDispatchToday,
  onReopenDispatchToday,
  onChangeOrderStage,
  onOpenChat,
  onEditDeal,
}: ConfirmedOrdersBoardProps) {
  const [windowRange, setWindowRange] = useState<WindowRange>("3d");
  const [urgencyFilter, setUrgencyFilter] = useState<UrgencyFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [activeDealId, setActiveDealId] = useState<string | null>(null);
  const [busyDealId, setBusyDealId] = useState<string | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
  );

  // Número de orden diario (#01, #02...) calculado sobre TODOS los pedidos del día
  // para que si se cancela uno, los demás conserven su número original.
  const dailyOrderNumbers = useMemo(() => computeDailyOrderNumbers(deals), [deals]);

  // Pedidos activos o entregados (excluye LOST/cancelados) dentro de la ventana de tiempo elegida
  const windowDeals = useMemo(() => {
    return deals.filter((deal) => {
      if (deal.status === "LOST") return false;
      const diff = getParaguayDaysDiff(deal.createdAt);
      if (windowRange === "today") return diff === 0;
      if (windowRange === "3d") return diff <= 2; // Hoy, ayer y anteayer (ej. Lunes incluye Sábado y Domingo)
      if (windowRange === "7d") return diff <= 6;
      // all_pending: todos los pedidos abiertos sin entregar sin importar antigüedad + entregados de últimos 3 días
      return deal.status === "OPEN" || diff <= 2;
    });
  }, [deals, windowRange]);

  // Contadores de urgencia calculados sobre la ventana seleccionada
  const kpis = useMemo(() => {
    let needsHuman = 0;
    let needsHumanValue = 0;
    let todayCount = 0;
    let todayValue = 0;
    let overdueCount = 0;
    let missingGpsCount = 0;

    for (const deal of windowDeals) {
      const stage = deriveConfirmedOrderStage(deal);
      const diff = getParaguayDaysDiff(deal.createdAt);
      const isPending = deal.status === "OPEN";
      if (stage === "bot_confirmed") {
        needsHuman++;
        needsHumanValue += Number(deal.value || 0);
      }
      if (diff === 0) {
        todayCount++;
        todayValue += Number(deal.value || 0);
      }
      if (isPending && diff >= 1) {
        overdueCount++;
      }
      if (isPending && hasMissingGps(deal)) {
        missingGpsCount++;
      }
    }

    return {
      needsHuman,
      needsHumanValue,
      todayCount,
      todayValue,
      overdueCount,
      missingGpsCount,
    };
  }, [windowDeals]);

  const filteredDeals = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return windowDeals.filter((deal) => {
      const stage = deriveConfirmedOrderStage(deal);
      const diff = getParaguayDaysDiff(deal.createdAt);

      if (urgencyFilter === "needs_human" && stage !== "bot_confirmed") return false;
      if (urgencyFilter === "today_only" && diff !== 0) return false;
      if (urgencyFilter === "overdue" && !(deal.status === "OPEN" && diff >= 1)) return false;
      if (urgencyFilter === "missing_gps" && !(deal.status === "OPEN" && hasMissingGps(deal))) return false;

      if (q) {
        const hay = [
          deal.name,
          deal.contact?.name,
          deal.contact?.phone,
          deal.contact?.address,
          deal.contact?.locationName,
          deal.notes,
          ...(deal.tags || []),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [windowDeals, urgencyFilter, searchQuery]);

  const dealsByColumn = useMemo(() => {
    const map: Record<ConfirmedOrderStage, Deal[]> = {
      bot_confirmed: [],
      human_reconfirmed: [],
      in_transit: [],
      delivered: [],
      cancelled: [],
    };
    for (const deal of filteredDeals) {
      map[deriveConfirmedOrderStage(deal)].push(deal);
    }

    // En columnas pendientes: primero atrasados (más antiguos primero para no olvidar pedidos del sábado),
    // luego pedidos de HOY (más recientes primero). En entregados: más recientes primero.
    const sortPending = (a: Deal, b: Deal) => {
      const diffA = getParaguayDaysDiff(a.createdAt);
      const diffB = getParaguayDaysDiff(b.createdAt);
      const aOverdue = diffA >= 1 ? 1 : 0;
      const bOverdue = diffB >= 1 ? 1 : 0;
      if (aOverdue !== bOverdue) return bOverdue - aOverdue;
      if (aOverdue === 1) {
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      }
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    };

    map.bot_confirmed.sort(sortPending);
    map.human_reconfirmed.sort(sortPending);
    map.in_transit.sort(sortPending);
    map.delivered.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    return map;
  }, [filteredDeals]);

  const activeDeal = activeDealId ? deals.find((d) => d.id === activeDealId) || null : null;

  async function handleStageMove(deal: Deal, targetStage: ConfirmedOrderStage) {
    const current = deriveConfirmedOrderStage(deal);
    if (current === targetStage) return;
    if (targetStage === "delivered") {
      if (!confirm(`¿Marcar "${deal.name}" como ENTREGADO / COBRADO (${formatMoney(deal.value, deal.currency)})?`)) {
        return;
      }
    }
    if (targetStage === "cancelled") {
      if (!confirm(`¿Marcar "${deal.name}" como CANCELADO / NO RECIBIÓ? Pasará a Venta Perdida.`)) {
        return;
      }
    }
    setBusyDealId(deal.id);
    try {
      await onChangeOrderStage(deal.id, targetStage);
    } finally {
      setBusyDealId(null);
    }
  }

  function handleDragStart(e: DragStartEvent) {
    setActiveDealId(String(e.active.id));
  }

  function handleDragEnd(e: DragEndEvent) {
    setActiveDealId(null);
    if (!e.over) return;
    const dealId = String(e.active.id);
    const targetStage = String(e.over.id) as ConfirmedOrderStage;
    const deal = deals.find((d) => d.id === dealId);
    if (deal) {
      handleStageMove(deal, targetStage);
    }
  }

  return (
    <div className="space-y-4">
      {/* ── Barra de estado del despacho de hoy ── */}
      {dispatchStatus && (
        <div
          className={`card p-3 flex flex-wrap items-center justify-between gap-3 border ${
            dispatchStatus.isOpenForToday
              ? "border-emerald-500/35 bg-emerald-500/5"
              : "border-amber-500/40 bg-amber-500/5"
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 ${
                dispatchStatus.isOpenForToday
                  ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300"
                  : "bg-amber-500/15 text-amber-600 dark:text-amber-300"
              }`}
            >
              <Truck size={16} />
            </div>
            <div className="min-w-0">
              <p className="text-[13px] font-semibold text-ink">
                {dispatchStatus.isOpenForToday
                  ? `Despacho abierto hoy · Corte ${dispatchStatus.cutoffTime} hs`
                  : dispatchStatus.reason === "closed_manually"
                    ? `Delivery de hoy ya salió${dispatchStatus.closedAtLabel ? ` (${dispatchStatus.closedAtLabel} hs)` : ""} · Nuevos pedidos van para mañana`
                    : dispatchStatus.reason === "cutoff_passed"
                      ? `Corte de despacho pasado (${dispatchStatus.cutoffTime} hs) · Pedidos nuevos van para mañana`
                      : "Hoy no hay salida de delivery · Pedidos quedan para próximo día hábil"}
              </p>
              <p className="text-[11.5px] text-ink-3">
                {dispatchStatus.isOpenForToday
                  ? dispatchStatus.autoTransitMinutes > 0
                    ? `Los pedidos reconfirmados con GPS pasan solos a En camino tras ${dispatchStatus.autoTransitMinutes} min.`
                    : "Paso automático a En camino desactivado (solo manual o al cerrar despacho)."
                  : "El bot de WhatsApp ya sabe que hoy no sale más delivery y agenda los pedidos nuevos para el próximo día hábil."}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            {dispatchStatus.closedManuallyToday ? (
              onReopenDispatchToday && (
                <button
                  type="button"
                  disabled={dispatchActionLoading}
                  onClick={onReopenDispatchToday}
                  className="h-9 px-3.5 rounded-xl text-[12.5px] font-semibold border border-amber-500/40 bg-background text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  <Clock size={14} />
                  {dispatchActionLoading ? "Actualizando..." : "Reabrir despacho de hoy"}
                </button>
              )
            ) : (
              onCloseDispatchToday && (
                <button
                  type="button"
                  disabled={dispatchActionLoading}
                  onClick={onCloseDispatchToday}
                  className="h-9 px-3.5 rounded-xl text-[12.5px] font-semibold bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50 inline-flex items-center gap-1.5 shadow-sm"
                >
                  <Truck size={14} />
                  {dispatchActionLoading ? "Cerrando..." : "El delivery ya salió hoy"}
                </button>
              )
            )}
          </div>
          {dispatchStatusNotice && (
            <div
              className={`w-full rounded-lg px-3 py-1.5 text-[12px] ${
                dispatchStatusNotice.ok
                  ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                  : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
              }`}
            >
              {dispatchStatusNotice.text}
            </div>
          )}
        </div>
      )}

      {/* ── Tarjetas de urgencia clicables ── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => setUrgencyFilter(urgencyFilter === "needs_human" ? "all" : "needs_human")}
          className={`card p-3.5 text-left transition-all ${
            urgencyFilter === "needs_human"
              ? "ring-2 ring-amber-500 border-amber-500"
              : kpis.needsHuman > 0
                ? "border-amber-500/40"
                : ""
          }`}
        >
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-amber-600 dark:text-amber-300">
              Falta reconfirmar humano
            </span>
            <AlertTriangle size={15} className="text-amber-500" />
          </div>
          <p className="text-[22px] font-bold text-ink leading-tight">{kpis.needsHuman}</p>
          <p className="text-[11px] text-ink-3 mt-0.5">{formatMoney(kpis.needsHumanValue, "PYG")} por asegurar</p>
        </button>

        <button
          type="button"
          onClick={() => setUrgencyFilter(urgencyFilter === "today_only" ? "all" : "today_only")}
          className={`card p-3.5 text-left transition-all ${
            urgencyFilter === "today_only" ? "ring-2 ring-violet-500 border-violet-500" : ""
          }`}
        >
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-violet-600 dark:text-violet-300">
              Pedidos de HOY
            </span>
            <CalendarClock size={15} className="text-violet-500" />
          </div>
          <p className="text-[22px] font-bold text-ink leading-tight">{kpis.todayCount}</p>
          <p className="text-[11px] text-ink-3 mt-0.5">{formatMoney(kpis.todayValue, "PYG")} hoy</p>
        </button>

        <button
          type="button"
          onClick={() => setUrgencyFilter(urgencyFilter === "overdue" ? "all" : "overdue")}
          className={`card p-3.5 text-left transition-all ${
            urgencyFilter === "overdue"
              ? "ring-2 ring-rose-500 border-rose-500"
              : kpis.overdueCount > 0
                ? "border-rose-500/40"
                : ""
          }`}
        >
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-rose-600 dark:text-rose-300">
              Atrasados sin entregar
            </span>
            <Clock size={15} className="text-rose-500" />
          </div>
          <p className="text-[22px] font-bold text-ink leading-tight">{kpis.overdueCount}</p>
          <p className="text-[11px] text-ink-3 mt-0.5">De ayer / sábado sin cerrar</p>
        </button>

        <button
          type="button"
          onClick={() => setUrgencyFilter(urgencyFilter === "missing_gps" ? "all" : "missing_gps")}
          className={`card p-3.5 text-left transition-all ${
            urgencyFilter === "missing_gps" ? "ring-2 ring-sky-500 border-sky-500" : ""
          }`}
        >
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-2">Falta GPS</span>
            <MapPin size={15} className="text-ink-3" />
          </div>
          <p className="text-[22px] font-bold text-ink leading-tight">{kpis.missingGpsCount}</p>
          <p className="text-[11px] text-ink-3 mt-0.5">Pendientes de ubicación</p>
        </button>
      </div>

      {/* ── Barra de ventana de tiempo + buscador ── */}
      <div className="card p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ["3d", "Últimos 3 días"],
              ["today", "Solo HOY"],
              ["7d", "Últimos 7 días"],
              ["all_pending", "Todos pendientes"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setWindowRange(key)}
              className={`h-8 px-3 rounded-full text-xs font-semibold border transition-colors ${
                windowRange === key
                  ? "bg-violet-600 text-white border-violet-600"
                  : "border-border text-ink-2 hover:text-ink hover:bg-[var(--bg-hover)]"
              }`}
            >
              {label}
            </button>
          ))}
          {urgencyFilter !== "all" && (
            <button
              type="button"
              onClick={() => setUrgencyFilter("all")}
              className="h-8 px-2.5 rounded-full text-xs font-medium border border-border text-ink-2 hover:text-ink inline-flex items-center gap-1"
            >
              <X size={12} /> Quitar filtro
            </button>
          )}
        </div>

        <div className="relative w-full sm:w-72">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar cliente, teléfono o producto..."
            className="input pl-9 h-8 text-xs"
          />
        </div>
      </div>

      {/* ── Tablero Kanban Amplio de 4 columnas ── */}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 items-start">
          {COLUMNS.map((col) => (
            <ConfirmedColumn
              key={col.id}
              column={col}
              deals={dealsByColumn[col.id]}
              orderNumbers={dailyOrderNumbers}
              busyDealId={busyDealId}
              onMoveStage={handleStageMove}
              onOpenChat={onOpenChat}
              onEditDeal={onEditDeal}
            />
          ))}
        </div>

        <DragOverlay dropAnimation={null}>
          {activeDeal ? (
            <OrderCard
              deal={activeDeal}
              orderNumber={dailyOrderNumbers.get(activeDeal.id)}
              columnId={deriveConfirmedOrderStage(activeDeal)}
              isDragging
              onMoveStage={async () => {}}
              onOpenChat={() => {}}
              onEditDeal={() => {}}
            />
          ) : null}
        </DragOverlay>
      </DndContext>
    </div>
  );
}

function ConfirmedColumn({
  column,
  deals,
  orderNumbers,
  busyDealId,
  onMoveStage,
  onOpenChat,
  onEditDeal,
}: {
  column: (typeof COLUMNS)[number];
  deals: Deal[];
  orderNumbers: Map<string, string>;
  busyDealId: string | null;
  onMoveStage: (deal: Deal, target: ConfirmedOrderStage) => Promise<void>;
  onOpenChat: (chatId: string) => void;
  onEditDeal: (deal: Deal) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: column.id });
  const totalGs = deals.reduce((sum, d) => sum + Number(d.value || 0), 0);
  const Icon = column.icon;

  return (
    <div
      ref={setNodeRef}
      className={`rounded-2xl border p-3 flex flex-col gap-3 min-h-[58vh] transition-colors ${
        isOver ? "border-violet-500 bg-violet-500/5" : "border-border"
      }`}
      style={{ background: isOver ? undefined : "var(--bg-panel)" }}
    >
      <div className="flex items-start justify-between gap-2 pb-2 border-b border-border">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span
              className="w-2.5 h-2.5 rounded-full flex-shrink-0"
              style={{ background: column.accentColor }}
            />
            <Icon size={14} style={{ color: column.accentColor }} className="flex-shrink-0" />
            <h3 className="text-[13px] font-[650] text-ink truncate">{column.title}</h3>
          </div>
          <p className="text-[11px] text-ink-3 mt-0.5">{column.subtitle}</p>
        </div>
        <div className="text-right flex-shrink-0">
          <span className={`inline-block text-[11px] font-bold px-2 py-0.5 rounded-full border ${column.badgeBg}`}>
            {deals.length}
          </span>
          <p className="text-[10.5px] font-medium text-ink-3 mt-0.5">{formatMoney(totalGs, "PYG")}</p>
        </div>
      </div>

      {deals.length === 0 ? (
        <div className="flex-1 flex items-center justify-center text-center py-10 px-3">
          <p className="text-xs text-ink-3">Sin pedidos en esta etapa</p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {deals.map((deal) => (
            <OrderCard
              key={deal.id}
              deal={deal}
              orderNumber={orderNumbers.get(deal.id)}
              columnId={column.id}
              isBusy={busyDealId === deal.id}
              onMoveStage={onMoveStage}
              onOpenChat={onOpenChat}
              onEditDeal={onEditDeal}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function OrderCard({
  deal,
  orderNumber,
  columnId,
  isDragging = false,
  isBusy = false,
  onMoveStage,
  onOpenChat,
  onEditDeal,
}: {
  deal: Deal;
  orderNumber?: string;
  columnId: ConfirmedOrderStage;
  isDragging?: boolean;
  isBusy?: boolean;
  onMoveStage: (deal: Deal, target: ConfirmedOrderStage) => Promise<void>;
  onOpenChat: (chatId: string) => void;
  onEditDeal: (deal: Deal) => void;
}) {
  const { attributes, listeners, setNodeRef, transform } = useDraggable({ id: deal.id });
  const [copied, setCopied] = useState(false);

  const isPending = columnId !== "delivered";
  const age = formatOrderAgeBadge(deal.createdAt, isPending, orderNumber);
  const missingGps = hasMissingGps(deal);
  const chatId = deal.contact?.conversations?.[0]?.id;
  const locationText = deal.contact?.locationName || deal.contact?.address || "";

  const style = transform
    ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` }
    : undefined;

  function handleCopyDispatch() {
    const text = buildDeliveryDispatchText({
      orderCode: age.code,
      clientName: deal.contact?.name,
      phone: deal.contact?.phone,
      summary: deal.name,
      value: deal.value,
      latitude: deal.contact?.latitude,
      longitude: deal.contact?.longitude,
      address: deal.contact?.address,
      locationName: deal.contact?.locationName,
      notes: deal.notes,
    });
    navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }).catch(() => {});
  }

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`rounded-xl border p-3 bg-[var(--bg-surface)] shadow-sm transition-all ${
        isDragging ? "opacity-80 shadow-lg ring-2 ring-violet-500" : ""
      } ${
        age.isOverdue
          ? "border-rose-500/50"
          : age.isToday && isPending
            ? "border-violet-500/40"
            : "border-border"
      } ${isBusy ? "opacity-60 pointer-events-none" : ""}`}
    >
      {/* Cabecera: fecha relativa + drag handle */}
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span
            className={`text-[10.5px] font-bold px-2 py-0.5 rounded-full ${
              age.isOverdue
                ? "bg-rose-500/15 text-rose-600 dark:text-rose-300"
                : age.isToday
                  ? "bg-violet-500/15 text-violet-600 dark:text-violet-300"
                  : "bg-zinc-500/15 text-ink-2"
            }`}
          >
            {age.label}
          </span>
          {isEncomiendaDeal(deal) && (
            <span
              className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-600 dark:text-indigo-300"
              title="Envío al interior por encomienda (no se mezcla con delivery local)"
            >
              Encomienda
            </span>
          )}
          {columnId === "bot_confirmed" && deal.orderTracking?.stateLabel === "awaiting_customer" && (
            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-600 dark:text-blue-300">
              Esperando cliente
            </span>
          )}
          {columnId === "bot_confirmed" && deal.orderTracking?.stateLabel !== "awaiting_customer" && (
            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-300">
              Sin contacto humano
            </span>
          )}
          {(deal.orderTracking?.stateLabel === "auto_reconfirmed" ||
            deal.orderTracking?.stateLabel === "auto_in_transit") && (
            <span
              className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-600 dark:text-violet-300"
              title="Detectado automáticamente"
            >
              Auto
            </span>
          )}
          {columnId === "human_reconfirmed" && deal.orderTracking?.scheduledForTomorrow && (
            <span
              className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300"
              title="El despacho de hoy ya cerró; este pedido queda para el próximo día hábil"
            >
              Despacho mañana
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 flex-shrink-0">
          <button
            type="button"
            onClick={() => onEditDeal(deal)}
            className="p-1 rounded text-ink-3 hover:text-ink"
            title="Editar pedido"
          >
            <Edit3 size={13} />
          </button>
          <button
            type="button"
            {...listeners}
            {...attributes}
            className="p-1 rounded text-ink-3 hover:text-ink cursor-grab active:cursor-grabbing"
            title="Arrastrar a otra columna"
          >
            <GripVertical size={14} />
          </button>
        </div>
      </div>

      {/* Cliente y producto */}
      <p className="text-[13px] font-[650] text-ink leading-snug mb-1">{deal.name}</p>
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <p className="text-[12px] text-ink-2 truncate">
          {deal.contact?.name || "Sin nombre"}
          {deal.contact?.phone ? ` · ${deal.contact.phone}` : ""}
        </p>
        <span className="text-[12.5px] font-bold text-emerald-600 dark:text-emerald-400 flex-shrink-0">
          {formatMoney(deal.value, deal.currency)}
        </span>
      </div>

      {/* Ubicación / GPS */}
      <div className="flex flex-wrap items-center gap-1.5 text-[11px] mb-2.5">
        {missingGps ? (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-300 font-medium">
            <MapPin size={11} /> Falta GPS
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-ink-3 truncate max-w-full">
            <MapPin size={11} className="text-emerald-500 flex-shrink-0" />
            <span className="truncate">{locationText || "GPS guardado"}</span>
          </span>
        )}
      </div>

      {/* Notas cortas si existen */}
      {deal.notes && (
        <p className="text-[11px] text-ink-3 line-clamp-2 mb-2.5 px-2 py-1 rounded bg-background border border-border/60">
          {deal.notes}
        </p>
      )}

      {/* Acciones rápidas en 1 clic */}
      <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-border/70">
        {chatId && (
          <button
            type="button"
            onClick={() => onOpenChat(chatId)}
            className="h-7 px-2.5 rounded-lg border border-border text-[11px] font-semibold text-ink hover:border-violet-500 inline-flex items-center gap-1"
            title="Abrir chat con el cliente"
          >
            <MessageSquare size={12} /> Chat
          </button>
        )}

        <button
          type="button"
          onClick={handleCopyDispatch}
          className="h-7 px-2 rounded-lg border border-border text-[11px] font-medium text-ink-2 hover:text-ink inline-flex items-center gap-1"
          title="Copiar datos para el delivery"
        >
          {copied ? <Check size={12} className="text-emerald-500" /> : <Copy size={12} />}
          {copied ? "Copiado" : "Delivery"}
        </button>

        {columnId === "bot_confirmed" && (
          <button
            type="button"
            onClick={() => onMoveStage(deal, "human_reconfirmed")}
            className="h-7 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 ml-auto"
          >
            <CheckCircle2 size={12} /> Reconfirmé
          </button>
        )}

        {columnId === "human_reconfirmed" && (
          <button
            type="button"
            onClick={() => onMoveStage(deal, "in_transit")}
            className="h-7 px-2.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 ml-auto"
          >
            <Truck size={12} /> En camino
          </button>
        )}

        {columnId === "in_transit" && (
          <button
            type="button"
            onClick={() => onMoveStage(deal, "delivered")}
            className="h-7 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 ml-auto"
          >
            <Trophy size={12} /> Entregado
          </button>
        )}

        {isPending && (
          <button
            type="button"
            onClick={() => onMoveStage(deal, "cancelled")}
            className="h-7 w-7 rounded-lg border border-border text-ink-3 hover:text-rose-500 hover:border-rose-500/40 inline-flex items-center justify-center"
            title="Marcar como cancelado / no recibió"
          >
            <XCircle size={13} />
          </button>
        )}
      </div>
    </div>
  );
}
