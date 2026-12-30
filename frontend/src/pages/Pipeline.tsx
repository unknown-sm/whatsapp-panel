import { useState, useEffect, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import {
  DndContext, DragOverlay, useDraggable, useDroppable,
  PointerSensor, TouchSensor, useSensor, useSensors, closestCorners, pointerWithin,
  type CollisionDetection, type DragStartEvent, type DragEndEvent,
} from "@dnd-kit/core";
import { usePipelineStore, Deal, PipelineStage } from "../store/pipelineStore";
import { useAuthStore } from "../store/authStore";
import api from "../services/api";
import { buildDeliveryDispatchText } from "../utils/whatsappFormat";
import {
  Plus, Filter, BarChart3, Loader2, Trophy, XCircle, GripVertical,
  DollarSign, Calendar, AlertCircle, MessageSquare, Copy, Check, Search, X,
  Send, Clock, Truck, MapPin,
} from "lucide-react";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import ConfirmedOrdersBoard, {
  deriveConfirmedOrderStage,
  extractDealCity,
  type DispatchWindowStatusInfo,
} from "../components/pipeline/ConfirmedOrdersBoard";

function formatMoney(value: number, currency?: string | null): string {
  const num = Number(value || 0);
  if (currency === "USD") return `$${num.toLocaleString("en-US")}`;
  return `Gs. ${Math.round(num).toLocaleString("es-PY")}`;
}

function getStageKind(stage: PipelineStage): "won" | "lost" | "open" {
  if (stage.kind === "won" || stage.kind === "lost" || stage.kind === "open") return stage.kind;
  const lower = stage.name.toLowerCase();
  if (/ganad|won/.test(lower)) return "won";
  if (/perdid|lost|cancelad/.test(lower)) return "lost";
  return "open";
}

const pointerFirstCollision: CollisionDetection = (args) => {
  const pointerHits = pointerWithin(args);
  if (pointerHits.length > 0) return pointerHits;
  return closestCorners(args);
};

export default function Pipeline() {
  const navigate = useNavigate();
  const { user } = useAuthStore();
  const isAdmin = user?.role === "ADMIN";
  const {
    pipelines, deals, isLoading, error, stats,
    fetchPipelines, fetchDeals, moveDeal, updateDealOrderStage, rescheduleDeal, createDeal, updateDeal, deleteDeal, fetchStats,
  } = usePipelineStore();

  const [activeView, setActiveView] = useState<"confirmed" | "pipeline">("confirmed");
  const [selectedPipelineId, setSelectedPipelineId] = useState<string>("");
  const [activeDealId, setActiveDealId] = useState<string | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [quickFilter, setQuickFilter] = useState<
    "all" | "new" | "delivery" | "encomienda" | "rescheduled" | "missing_gps" | "won" | "lost"
  >("all");
  const [pipelineSortBy, setPipelineSortBy] = useState<
    "newest" | "oldest" | "amount_desc" | "amount_asc"
  >("newest");
  const [showModal, setShowModal] = useState(false);
  const [editingDeal, setEditingDeal] = useState<Deal | null>(null);
  const [dealForm, setDealForm] = useState({
    name: "", value: "", stageId: "", pipelineId: "",
    priority: "MEDIUM" as Deal["priority"], expectedCloseDate: "", tags: "", notes: "",
  });

  const [dispatchOpen, setDispatchOpen] = useState(false);
  const [dispatchLoading, setDispatchLoading] = useState(false);
  const [dispatchSending, setDispatchSending] = useState(false);
  const [dispatchSavingCfg, setDispatchSavingCfg] = useState(false);
  const [dispatchCopied, setDispatchCopied] = useState(false);
  const [dispatchNotice, setDispatchNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [dispatchPreview, setDispatchPreview] = useState<{
    dateLabel: string;
    whatsappText: string;
    summary: {
      totalDeals: number;
      deliveryCount: number;
      deliveryTotalGs: number;
      encomiendaCount: number;
      encomiendaTotalGs: number;
      missingGpsCount: number;
    };
  } | null>(null);
  const [dispatchConfig, setDispatchConfig] = useState<{
    enabled: boolean;
    sendTime: string;
    cutoffTime?: string;
    autoTransitMinutes?: number;
    lastSentDate: string | null;
  }>({ enabled: true, sendTime: "13:05", cutoffTime: "13:00", autoTransitMinutes: 0, lastSentDate: null });
  const [dispatchStatus, setDispatchStatus] = useState<DispatchWindowStatusInfo | null>(null);
  const [dispatchActionLoading, setDispatchActionLoading] = useState(false);
  const [dispatchStatusNotice, setDispatchStatusNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [showDispatchModal, setShowDispatchModal] = useState(false);
  const [notifyOnDispatch, setNotifyOnDispatch] = useState(true);
  const [dispatchOutMessage, setDispatchOutMessage] = useState(
    "¡Hola {nombre}! 🚚 Te avisamos que tu pedido de *{producto}* ya salió en la ruta de hoy por la tarde. El repartidor hace recorrido por zonas y se va a comunicar contigo antes de llegar. ¡Gracias por tu paciencia!",
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 2000, tolerance: 8 } }),
  );

  useEffect(() => {
    fetchPipelines();
    api.get("/api/dispatch/status")
      .then(({ data }) => {
        if (data?.status) setDispatchStatus(data.status);
        if (data?.config) setDispatchConfig(data.config);
      })
      .catch(() => {});
  }, [fetchPipelines]);

  async function handleCloseDispatchToday() {
    if (dispatchActionLoading) return;
    setShowDispatchModal(true);
  }

  async function confirmCloseDispatchToday() {
    if (dispatchActionLoading) return;
    setDispatchActionLoading(true);
    setDispatchStatusNotice(null);
    try {
      const { data } = await api.post("/api/dispatch/close-today", {
        promoteReconfirmed: true,
        notifyCustomers: notifyOnDispatch,
        messageTemplate: dispatchOutMessage,
      });
      setShowDispatchModal(false);
      if (data?.status) setDispatchStatus(data.status);
      if (data?.config) setDispatchConfig(data.config);
      if (selectedPipelineId) {
        await fetchDeals({ pipelineId: selectedPipelineId });
      }
      const moved = Number(data?.promotedCount || 0);
      const notified = Number(data?.notifiedCount || 0);
      const skipped = Number(data?.skippedWindowCount || 0);
      const skippedBlacklist = Number(data?.skippedBlacklistCount || 0);
      const skippedParts: string[] = [];
      if (skipped > 0) skippedParts.push(`${skipped} fuera de ventana 24h`);
      if (skippedBlacklist > 0) skippedParts.push(`${skippedBlacklist} en Lista negra`);
      const notifySuffix = notifyOnDispatch
        ? ` · ${notified} aviso(s) enviado(s) por WhatsApp${skippedParts.length > 0 ? ` (${skippedParts.join(", ")})` : ""}.`
        : ".";
      setDispatchStatusNotice({
        ok: true,
        text: moved > 0
          ? `Despacho cerrado hoy: ${moved} pedido(s) pasaron a En camino y el bot ya agenda nuevos pedidos para mañana${notifySuffix}`
          : "Despacho cerrado hoy: el bot ya agenda los nuevos pedidos para mañana.",
      });
    } catch (err: any) {
      setDispatchStatusNotice({ ok: false, text: err?.response?.data?.error || "No se pudo cerrar el despacho de hoy." });
    } finally {
      setDispatchActionLoading(false);
    }
  }

  async function handleReopenDispatchToday() {
    if (dispatchActionLoading) return;
    setDispatchActionLoading(true);
    setDispatchStatusNotice(null);
    try {
      const { data } = await api.post("/api/dispatch/reopen-today");
      if (data?.status) setDispatchStatus(data.status);
      if (data?.config) setDispatchConfig(data.config);
      if (selectedPipelineId) {
        await fetchDeals({ pipelineId: selectedPipelineId });
      }
      setDispatchStatusNotice({ ok: true, text: "Despacho de hoy reabierto." });
    } catch (err: any) {
      setDispatchStatusNotice({ ok: false, text: err?.response?.data?.error || "No se pudo reabrir el despacho." });
    } finally {
      setDispatchActionLoading(false);
    }
  }
  useEffect(() => {
    if (pipelines.length > 0 && !selectedPipelineId) {
      const def = pipelines.find((p) => p.isDefault) || pipelines[0];
      setSelectedPipelineId(def.id);
    }
  }, [pipelines, selectedPipelineId]);
  useEffect(() => {
    if (selectedPipelineId) {
      fetchDeals({ pipelineId: selectedPipelineId });
      fetchStats(selectedPipelineId);
    }
  }, [selectedPipelineId, fetchDeals, fetchStats]);

  const stages = useMemo(() => {
    const p = pipelines.find((p) => p.id === selectedPipelineId);
    return p?.stages?.sort((a, b) => a.order - b.order) || [];
  }, [pipelines, selectedPipelineId]);

  const filteredDeals = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const encomiendaRe = /\b(encomienda|interior|agencia|concepci[oó]n|encarnaci[oó]n|ciudad\s+del\s+este|cde|pedro\s+juan|coronel\s+oviedo|caaguaz[uú]|villarrica|pilar|salto\s+del\s+guair[aá]|caacup[eé]|paraguar[ií]|san\s+pedro|horqueta|san\s+ignacio|santa\s+rita|hernandarias|minga\s+guaz[uú])\b/i;
    const filtered = deals.filter((deal) => {
      const lowerTags = (deal.tags || []).map((t) => t.toLowerCase());
      const hayText = [deal.name, deal.notes, deal.contact?.address, deal.contact?.locationName, ...lowerTags]
        .filter(Boolean)
        .join(" ");
      const isEncomienda = lowerTags.some((t) => /encomienda/i.test(t)) || encomiendaRe.test(hayText);
      const isRescheduled =
        lowerTags.includes("reprogramado") || lowerTags.includes("otro-dia-sin-fecha");

      if (quickFilter === "won" && deal.status !== "WON") return false;
      if (quickFilter === "lost" && deal.status !== "LOST") return false;
      if (quickFilter === "delivery" && isEncomienda) return false;
      if (quickFilter === "encomienda" && !isEncomienda) return false;
      if (quickFilter === "rescheduled" && !isRescheduled) return false;
      if (quickFilter === "missing_gps") {
        if (isEncomienda) return false;
        const hasMissingTag = lowerTags.some((t) => /falta-gps|falta gps/i.test(t));
        const hasGps = deal.contact?.latitude !== null && deal.contact?.latitude !== undefined;
        if (!hasMissingTag && !(deal.status === "OPEN" && !hasGps)) return false;
      }
      if (quickFilter === "new") {
        const stageName = (stages.find((s) => s.id === deal.stageId)?.name || "").toLowerCase();
        const isFirstOpen = stages.find((s) => getStageKind(s) === "open")?.id === deal.stageId;
        if (deal.status !== "OPEN" || (!/nuevo|pedido/i.test(stageName) && !isFirstOpen)) return false;
      }
      if (q) {
        const haystack = [
          deal.name,
          deal.contact?.name,
          deal.contact?.phone,
          deal.notes,
          ...(deal.tags || []),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
    return filtered.sort((a, b) => {
      if (pipelineSortBy === "oldest") {
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      }
      if (pipelineSortBy === "amount_desc") {
        return Number(b.value || 0) - Number(a.value || 0);
      }
      if (pipelineSortBy === "amount_asc") {
        return Number(a.value || 0) - Number(b.value || 0);
      }
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [deals, quickFilter, searchQuery, stages, pipelineSortBy]);

  const dealsByStage = useMemo(() => {
    const map: Record<string, Deal[]> = {};
    for (const stage of stages) map[stage.id] = [];
    for (const deal of filteredDeals) {
      if (map[deal.stageId]) map[deal.stageId].push(deal);
    }
    return map;
  }, [filteredDeals, stages]);

  const activeDeal = activeDealId ? deals.find((d) => d.id === activeDealId) : null;

  function handleDragStart(e: DragStartEvent) {
    setActiveDealId(String(e.active.id));
  }

  function handleDragEnd(e: DragEndEvent) {
    setActiveDealId(null);
    if (!e.over) return;
    const dealId = String(e.active.id);
    const newStageId = String(e.over.id);
    const deal = deals.find((d) => d.id === dealId);
    if (deal && deal.stageId !== newStageId) {
      const stage = stages.find((s) => s.id === newStageId);
      const kind = stage ? getStageKind(stage) : "open";
      if (kind === "won" || kind === "lost") {
        if (!confirm(`¿Mover a "${stage?.name}"?${kind === "won" ? " Se marcará como Venta Ganada." : " Se marcará como Venta Perdida."}`)) return;
      }
      moveDeal(dealId, newStageId).then(() => {
        if (selectedPipelineId) fetchStats(selectedPipelineId);
      });
    }
  }

  async function handleQuickOutcome(deal: Deal, outcome: "WON" | "LOST") {
    const targetStage = stages.find((s) => getStageKind(s) === (outcome === "WON" ? "won" : "lost"));
    if (!targetStage) return;
    const msg = outcome === "WON"
      ? `¿Confirmar "${deal.name}" como VENTA GANADA (${formatMoney(deal.value, deal.currency)})?`
      : `¿Marcar "${deal.name}" como VENTA PERDIDA / CANCELADA?`;
    if (!confirm(msg)) return;
    await moveDeal(deal.id, targetStage.id);
    if (selectedPipelineId) fetchStats(selectedPipelineId);
  }

  function openCreateModal(stageId?: string) {
    setEditingDeal(null);
    setDealForm({
      name: "", value: "", stageId: stageId || stages[0]?.id || "",
      pipelineId: selectedPipelineId, priority: "MEDIUM",
      expectedCloseDate: "", tags: "", notes: "",
    });
    setShowModal(true);
  }

  function openEditModal(deal: Deal) {
    setEditingDeal(deal);
    setDealForm({
      name: deal.name, value: String(deal.value || ""),
      stageId: deal.stageId, pipelineId: deal.pipelineId,
      priority: deal.priority,
      expectedCloseDate: deal.expectedCloseDate ? new Date(deal.expectedCloseDate).toISOString().split("T")[0] : "",
      tags: (deal.tags || []).join(", "),
      notes: deal.notes || "",
    });
    setShowModal(true);
  }

  async function handleSave() {
    const payload = {
      name: dealForm.name,
      value: parseFloat(dealForm.value) || 0,
      currency: "PYG",
      stageId: dealForm.stageId,
      pipelineId: dealForm.pipelineId,
      priority: dealForm.priority,
      expectedCloseDate: dealForm.expectedCloseDate ? new Date(dealForm.expectedCloseDate) : null,
      tags: dealForm.tags.split(",").map((t) => t.trim()).filter(Boolean),
      notes: dealForm.notes,
    };
    if (editingDeal) await updateDeal(editingDeal.id, payload);
    else await createDeal(payload);
    setShowModal(false);
  }

  async function handleDelete(id: string) {
    if (confirm("¿Eliminar este pedido?")) await deleteDeal(id);
  }

  async function handleMoveDealToStage(deal: Deal, newStageId: string) {
    if (!newStageId || deal.stageId === newStageId) return;
    const stage = stages.find((s) => s.id === newStageId);
    const kind = stage ? getStageKind(stage) : "open";
    if (kind === "won" || kind === "lost") {
      if (!confirm(`¿Mover a "${stage?.name}"?${kind === "won" ? " Se marcará como Venta Ganada." : " Se marcará como Venta Perdida."}`)) return;
    }
    await moveDeal(deal.id, newStageId);
    if (selectedPipelineId) fetchStats(selectedPipelineId);
  }

  async function openDispatchModal() {
    setDispatchOpen(true);
    setDispatchNotice(null);
    setDispatchLoading(true);
    try {
      const { data } = await api.get("/api/dispatch/preview");
      setDispatchPreview({
        dateLabel: data.dateLabel,
        whatsappText: data.whatsappText,
        summary: data.summary,
      });
      if (data.config) {
        setDispatchConfig({
          enabled: data.config.enabled !== false,
          sendTime: data.config.sendTime || "13:05",
          lastSentDate: data.config.lastSentDate || null,
        });
      }
    } catch (err: any) {
      setDispatchNotice({
        ok: false,
        text: err.response?.data?.error || "No se pudo cargar la planilla de reparto.",
      });
    } finally {
      setDispatchLoading(false);
    }
  }

  async function handleSendDispatchNow() {
    if (dispatchSending) return;
    setDispatchSending(true);
    setDispatchNotice(null);
    try {
      const { data } = await api.post("/api/dispatch/send-now");
      setDispatchNotice({
        ok: true,
        text: `Planilla enviada a Telegram (${data.sent} chat${data.sent === 1 ? "" : "s"}).`,
      });
    } catch (err: any) {
      setDispatchNotice({
        ok: false,
        text: err.response?.data?.error || "No se pudo enviar la planilla a Telegram.",
      });
    } finally {
      setDispatchSending(false);
    }
  }

  async function handleSaveDispatchConfig() {
    if (!isAdmin || dispatchSavingCfg) return;
    setDispatchSavingCfg(true);
    setDispatchNotice(null);
    try {
      const { data } = await api.put("/api/dispatch/config", {
        enabled: dispatchConfig.enabled,
        sendTime: dispatchConfig.sendTime,
      });
      setDispatchConfig({
        enabled: data.enabled !== false,
        sendTime: data.sendTime || dispatchConfig.sendTime,
        lastSentDate: data.lastSentDate || null,
      });
      setDispatchNotice({
        ok: true,
        text: data.enabled
          ? `Horario guardado: se enviará automáticamente a las ${data.sendTime} hs (Paraguay).`
          : "Envío automático pausado. Podés seguir pasándolo manual cuando necesites.",
      });
    } catch (err: any) {
      setDispatchNotice({
        ok: false,
        text: err.response?.data?.error || "No se pudo guardar el horario.",
      });
    } finally {
      setDispatchSavingCfg(false);
    }
  }

  return (
    <div>
      <div className="page-header flex-wrap gap-3">
        <div>
          <h1>Ventas y Pedidos</h1>
          <p>Seguí pedidos confirmados de los últimos 3 días, reconfirmación humana y entregas</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {pipelines.length > 1 && (
            <select value={selectedPipelineId} onChange={(e) => setSelectedPipelineId(e.target.value)}
              className="h-9 text-[13px] px-3 rounded-xl border border-border bg-background text-ink">
              {pipelines.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
          <Button
            variant="outline"
            size="sm"
            className="h-9 rounded-xl border-violet-500/40 text-violet-600 dark:text-violet-300"
            onClick={openDispatchModal}
          >
            <Truck size={14} />Planilla reparto
          </Button>
          {activeView === "pipeline" && (
            <Button
              variant={showFilters || quickFilter !== "all" || searchQuery ? "default" : "outline"}
              size="sm"
              className="h-9 rounded-xl"
              onClick={() => setShowFilters((v) => !v)}
            >
              <Filter size={14} />Filtros
            </Button>
          )}
          <Button onClick={() => openCreateModal()} size="sm" className="h-9 rounded-xl"><Plus size={14} />Nuevo pedido</Button>
        </div>
      </div>

      {/* Selector principal: Pedidos Confirmados vs Pipeline completo */}
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <button
          type="button"
          onClick={() => setActiveView("confirmed")}
          className={`h-10 px-4 rounded-xl text-[13px] font-semibold border transition-all inline-flex items-center gap-2 ${
            activeView === "confirmed"
              ? "bg-violet-600 text-white border-violet-600 shadow-sm"
              : "border-border bg-[var(--bg-surface)] text-ink-2 hover:text-ink"
          }`}
        >
          <Truck size={15} />
          Pedidos Confirmados
          {(() => {
            const pendingHuman = deals.filter(
              (d) => d.status === "OPEN" && deriveConfirmedOrderStage(d) === "bot_confirmed",
            ).length;
            return pendingHuman > 0 ? (
              <span
                className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                  activeView === "confirmed"
                    ? "bg-white/20 text-white"
                    : "bg-amber-500/20 text-amber-600 dark:text-amber-300"
                }`}
              >
                {pendingHuman} por coordinar
              </span>
            ) : null;
          })()}
        </button>
        <button
          type="button"
          onClick={() => setActiveView("pipeline")}
          className={`h-10 px-4 rounded-xl text-[13px] font-semibold border transition-all inline-flex items-center gap-2 ${
            activeView === "pipeline"
              ? "bg-violet-600 text-white border-violet-600 shadow-sm"
              : "border-border bg-[var(--bg-surface)] text-ink-2 hover:text-ink"
          }`}
        >
          <BarChart3 size={15} />
          Pipeline completo
        </button>
      </div>

      {activeView === "confirmed" ? (
        isLoading && !deals.length ? (
          <div className="flex items-center justify-center py-12 text-ink-3">
            <Loader2 className="animate-spin mr-2" size={20} />Cargando pedidos...
          </div>
        ) : (
          <ConfirmedOrdersBoard
            deals={deals}
            error={error}
            dispatchStatus={dispatchStatus}
            dispatchActionLoading={dispatchActionLoading}
            dispatchStatusNotice={dispatchStatusNotice}
            onCloseDispatchToday={handleCloseDispatchToday}
            onReopenDispatchToday={handleReopenDispatchToday}
            onChangeOrderStage={async (dealId, stage) => {
              await updateDealOrderStage(dealId, stage);
              if (selectedPipelineId) fetchStats(selectedPipelineId);
            }}
            onRescheduleDeal={async (dealId, date) => {
              await rescheduleDeal(dealId, date);
              if (selectedPipelineId) fetchStats(selectedPipelineId);
            }}
            onOpenChat={(chatId) => navigate(`/conversations?chat=${encodeURIComponent(chatId)}`)}
            onEditDeal={openEditModal}
            onRefreshDeals={() => {
              if (selectedPipelineId) fetchDeals({ pipelineId: selectedPipelineId });
            }}
          />
        )
      ) : (
        <>
      {(showFilters || quickFilter !== "all" || searchQuery) && (
        <div className="card mb-4 p-3 space-y-2.5">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar cliente, teléfono, producto o ciudad..."
                className="input pl-9 h-9 text-[13px]"
              />
            </div>
            {(quickFilter !== "all" || searchQuery) && (
              <button
                type="button"
                onClick={() => { setQuickFilter("all"); setSearchQuery(""); }}
                className="h-9 px-3 rounded-xl border border-border text-xs font-medium text-ink-2 hover:text-ink inline-flex items-center gap-1"
              >
                <X size={13} /> Limpiar
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {([
                ["all", "Todos"],
                ["new", "Pedidos nuevos"],
                ["delivery", "Delivery"],
                ["encomienda", "Encomienda"],
                ["rescheduled", "Reprogramados"],
                ["missing_gps", "Falta GPS"],
                ["won", "Ganados"],
                ["lost", "Perdidos"],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setQuickFilter(key)}
                  className={`h-8 px-3 rounded-full text-xs font-medium border transition-colors ${
                    quickFilter === key
                      ? "bg-violet-600 text-white border-violet-600"
                      : "border-border text-ink-2 hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <select
              value={pipelineSortBy}
              onChange={(e) => setPipelineSortBy(e.target.value as any)}
              className="h-8 text-xs px-2.5 rounded-lg border border-border bg-background text-ink"
              aria-label="Ordenar pedidos"
            >
              <option value="newest">Más recientes primero</option>
              <option value="oldest">Más antiguos primero</option>
              <option value="amount_desc">Mayor monto</option>
              <option value="amount_asc">Menor monto</option>
            </select>
          </div>
        </div>
      )}

      {stats && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5">
          {[
            { label: "Total pedidos", value: stats.totalDeals, icon: BarChart3 },
            { label: "Abiertos", value: stats.openDeals, icon: AlertCircle },
            { label: "Ganados", value: stats.wonDeals, icon: Trophy },
            { label: "Monto ganado", value: formatMoney(stats.wonValue || 0, "PYG"), icon: DollarSign },
          ].map((s, i) => (
            <div key={i} className="card flex items-center gap-3">
              <div className="w-9 h-9 rounded-md bg-atlas-panel flex items-center justify-center">
                <s.icon size={16} className="text-ink-2" />
              </div>
              <div>
                <p className="text-[18px] font-[650] text-ink tracking-tight leading-none">{s.value}</p>
                <p className="text-[11px] text-ink-3 uppercase tracking-wide mt-1">{s.label}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      {isLoading && !deals.length ? (
        <div className="flex items-center justify-center py-12 text-ink-3"><Loader2 className="animate-spin mr-2" size={20} />Cargando...</div>
      ) : (
        <DndContext sensors={sensors} collisionDetection={pointerFirstCollision} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
          <div className="flex gap-3 overflow-x-auto pb-3" style={{ minHeight: "60vh" }}>
            {stages.map((stage) => (
              <StageColumn
                key={stage.id}
                stage={stage}
                allStages={stages}
                deals={dealsByStage[stage.id] || []}
                onAddDeal={() => openCreateModal(stage.id)}
                onEditDeal={openEditModal}
                onDeleteDeal={handleDelete}
                onQuickOutcome={handleQuickOutcome}
                onMoveStage={handleMoveDealToStage}
                onOpenChat={(chatId) => navigate(`/conversations?chat=${encodeURIComponent(chatId)}`)}
              />
            ))}
          </div>
          <DragOverlay dropAnimation={null}>
            {activeDeal ? <DealCard deal={activeDeal} isDragging /> : null}
          </DragOverlay>
        </DndContext>
      )}
        </>
      )}

      {showDispatchModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="card w-full max-w-lg !p-5 space-y-4 shadow-2xl border border-border">
            <div>
              <h3 className="text-base font-semibold text-ink">Confirmar salida del delivery</h3>
              <p className="text-xs text-ink-3 mt-1">
                Todos los pedidos listos con GPS para HOY pasarán a <strong>En Camino / Despachado</strong> (inicia el contador de 24h para auto-ganado) y el bot empezará a agendar nuevos pedidos para mañana.
              </p>
            </div>

            <label className="flex items-start gap-2.5 rounded-xl border border-border p-3 cursor-pointer hover:bg-[var(--bg-hover)]">
              <input
                type="checkbox"
                checked={notifyOnDispatch}
                onChange={(e) => setNotifyOnDispatch(e.target.checked)}
                className="mt-0.5 rounded"
              />
              <span className="text-xs text-ink leading-relaxed">
                <strong>Enviar aviso de salida por WhatsApp</strong> a los clientes que pasan a En Camino (respeta ventana de 24h).
              </span>
            </label>

            {notifyOnDispatch && (
              <div className="space-y-1.5">
                <label className="block text-[11.5px] font-medium text-ink-2">
                  Mensaje (variables: <code>{"{nombre}"}</code> y <code>{"{producto}"}</code>)
                </label>
                <textarea
                  value={dispatchOutMessage}
                  onChange={(e) => setDispatchOutMessage(e.target.value)}
                  rows={4}
                  className="input w-full text-xs leading-relaxed resize-y"
                />
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={dispatchActionLoading}
                onClick={() => setShowDispatchModal(false)}
                className="btn-secondary text-xs px-3 py-2"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={dispatchActionLoading}
                onClick={confirmCloseDispatchToday}
                className="btn-primary text-xs px-3.5 py-2 disabled:opacity-50"
              >
                {dispatchActionLoading ? "Cerrando y avisando..." : "Confirmar salida del delivery"}
              </button>
            </div>
          </div>
        </div>
      )}

      {showModal && (
        <div className="modal-overlay" onClick={() => setShowModal(false)}>
          <div className="modal max-w-lg" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 className="text-[15px] font-[650] text-ink tracking-tight">{editingDeal ? "Editar pedido" : "Nuevo pedido"}</h3>
              <button onClick={() => setShowModal(false)} className="btn-icon"><XCircle size={14} /></button>
            </div>
            <div className="modal-body space-y-3">
              <div>
                <label className="block text-[12px] text-ink-2 mb-1">Nombre</label>
                <input value={dealForm.name} onChange={(e) => setDealForm({ ...dealForm, name: e.target.value })} className="input" placeholder="Ej. 2 Filtros - María (Luque)" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] text-ink-2 mb-1">Valor (Gs.)</label>
                  <input type="number" value={dealForm.value} onChange={(e) => setDealForm({ ...dealForm, value: e.target.value })} className="input" placeholder="0" />
                </div>
                <div>
                  <label className="block text-[12px] text-ink-2 mb-1">Prioridad</label>
                  <select value={dealForm.priority} onChange={(e) => setDealForm({ ...dealForm, priority: e.target.value as Deal["priority"] })} className="input">
                    <option value="LOW">Baja</option>
                    <option value="MEDIUM">Media</option>
                    <option value="HIGH">Alta</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-[12px] text-ink-2 mb-1">Etapa</label>
                <select value={dealForm.stageId} onChange={(e) => setDealForm({ ...dealForm, stageId: e.target.value })} className="input">
                  {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[12px] text-ink-2 mb-1">Fecha esperada de cierre</label>
                <input type="date" value={dealForm.expectedCloseDate} onChange={(e) => setDealForm({ ...dealForm, expectedCloseDate: e.target.value })} className="input" />
              </div>
              <div>
                <label className="block text-[12px] text-ink-2 mb-1">Etiquetas (separadas por coma)</label>
                <input value={dealForm.tags} onChange={(e) => setDealForm({ ...dealForm, tags: e.target.value })} className="input" placeholder="vip, urgente" />
              </div>
              <div>
                <label className="block text-[12px] text-ink-2 mb-1">Notas</label>
                <textarea value={dealForm.notes} onChange={(e) => setDealForm({ ...dealForm, notes: e.target.value })} className="input min-h-[80px]" />
              </div>
            </div>
            <div className="modal-footer">
              <Button variant="ghost" onClick={() => setShowModal(false)}>Cancelar</Button>
              <Button onClick={handleSave} disabled={!dealForm.name}>{editingDeal ? "Guardar" : "Crear"}</Button>
            </div>
          </div>
        </div>
      )}

      {dispatchOpen && (
        <div className="modal-overlay" onClick={() => setDispatchOpen(false)}>
          <div className="modal max-w-xl" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div className="flex items-center gap-2">
                <Truck size={18} className="text-brand-text" />
                <div>
                  <h3 className="text-[15px] font-[650] text-ink tracking-tight">
                    Planilla de reparto {dispatchPreview ? `— ${dispatchPreview.dateLabel}` : ""}
                  </h3>
                  <p className="text-[11.5px] text-ink-3">Lista automática de pedidos abiertos para el chofer</p>
                </div>
              </div>
              <button onClick={() => setDispatchOpen(false)} className="btn-icon" aria-label="Cerrar">
                <XCircle size={16} />
              </button>
            </div>

            <div className="modal-body space-y-4">
              {dispatchLoading ? (
                <div className="flex items-center justify-center py-8 text-xs text-ink-3 gap-2">
                  <Loader2 size={16} className="animate-spin" /> Armado de planilla...
                </div>
              ) : dispatchPreview ? (
                <>
                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded-xl border border-border bg-atlas-subtle p-2.5 text-center">
                      <p className="text-[18px] font-bold text-ink">{dispatchPreview.summary.deliveryCount}</p>
                      <p className="text-[11px] text-ink-3">Delivery c/ GPS</p>
                      <p className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 mt-0.5">
                        {formatMoney(dispatchPreview.summary.deliveryTotalGs, "PYG")}
                      </p>
                    </div>
                    <div className="rounded-xl border border-border bg-atlas-subtle p-2.5 text-center">
                      <p className="text-[18px] font-bold text-ink">{dispatchPreview.summary.encomiendaCount}</p>
                      <p className="text-[11px] text-ink-3">Encomiendas</p>
                      <p className="text-[11px] font-semibold text-ink-2 mt-0.5">
                        {formatMoney(dispatchPreview.summary.encomiendaTotalGs, "PYG")}
                      </p>
                    </div>
                    <div className="rounded-xl border border-border bg-atlas-subtle p-2.5 text-center">
                      <p className="text-[18px] font-bold text-amber-600 dark:text-amber-300">
                        {dispatchPreview.summary.missingGpsCount}
                      </p>
                      <p className="text-[11px] text-ink-3">Falta GPS</p>
                    </div>
                  </div>

                  <div className="rounded-xl border border-border bg-background p-3 max-h-56 overflow-y-auto">
                    <pre className="text-[12px] text-ink whitespace-pre-wrap font-sans leading-relaxed">
                      {dispatchPreview.whatsappText}
                    </pre>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(dispatchPreview.whatsappText).then(() => {
                          setDispatchCopied(true);
                          setTimeout(() => setDispatchCopied(false), 2000);
                        }).catch(() => {});
                      }}
                      className="h-11 px-3 rounded-xl border border-border bg-[var(--bg-surface)] hover:border-brand text-[13px] font-semibold text-ink inline-flex items-center justify-center gap-2"
                    >
                      {dispatchCopied ? <Check size={16} className="text-emerald-500" /> : <Copy size={16} />}
                      {dispatchCopied ? "¡Lista copiada!" : "Copiar lista para WhatsApp"}
                    </button>
                    <button
                      type="button"
                      onClick={handleSendDispatchNow}
                      disabled={dispatchSending}
                      className="h-11 px-3 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white text-[13px] font-semibold inline-flex items-center justify-center gap-2"
                    >
                      {dispatchSending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
                      {dispatchSending ? "Enviando..." : "Enviar a Telegram ahora"}
                    </button>
                  </div>

                  {isAdmin && (
                    <div className="rounded-xl border border-border bg-atlas-subtle p-3 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Clock size={15} className="text-brand-text" />
                          <div>
                            <p className="text-[13px] font-semibold text-ink">Envío automático diario (Paraguay)</p>
                            <p className="text-[11px] text-ink-3">Lunes a sábado (salta domingos y feriados)</p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setDispatchConfig((c) => ({ ...c, enabled: !c.enabled }))}
                          className="relative w-11 h-6 rounded-full transition-colors flex-shrink-0"
                          style={{ background: dispatchConfig.enabled ? "var(--accent)" : "var(--bg-hover)" }}
                          aria-label="Activar envío automático"
                        >
                          <span
                            className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow-sm transition-transform ${
                              dispatchConfig.enabled ? "translate-x-5" : "translate-x-0"
                            }`}
                          />
                        </button>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="text-xs text-ink-2">Hora de envío:</label>
                        <input
                          type="time"
                          value={dispatchConfig.sendTime}
                          onChange={(e) => setDispatchConfig((c) => ({ ...c, sendTime: e.target.value }))}
                          className="input h-10 w-32 text-sm font-mono"
                        />
                        <button
                          type="button"
                          onClick={handleSaveDispatchConfig}
                          disabled={dispatchSavingCfg}
                          className="h-10 px-4 rounded-xl border border-border bg-[var(--bg-surface)] hover:border-brand text-xs font-semibold text-ink disabled:opacity-50 ml-auto"
                        >
                          {dispatchSavingCfg ? "Guardando..." : "Guardar horario"}
                        </button>
                      </div>
                    </div>
                  )}
                </>
              ) : null}

              {dispatchNotice && (
                <div
                  role="alert"
                  className={`rounded-xl px-3 py-2.5 text-xs font-medium ${
                    dispatchNotice.ok
                      ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                      : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                  }`}
                >
                  {dispatchNotice.text}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Stage Column ─────────────────────────────────────── */

function StageColumn({ stage, allStages, deals, onAddDeal, onEditDeal, onDeleteDeal, onQuickOutcome, onMoveStage, onOpenChat }: {
  stage: PipelineStage;
  allStages: PipelineStage[];
  deals: Deal[];
  onAddDeal: () => void;
  onEditDeal: (d: Deal) => void;
  onDeleteDeal: (id: string) => void;
  onQuickOutcome: (d: Deal, outcome: "WON" | "LOST") => void;
  onMoveStage: (d: Deal, stageId: string) => void;
  onOpenChat: (chatId: string) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: stage.id });
  const stageKind = getStageKind(stage);
  const isWon = stageKind === "won";
  const isLost = stageKind === "lost";
  const stageValue = deals.reduce((s, d) => s + (d.value || 0), 0);
  const Icon = isWon ? Trophy : isLost ? XCircle : null;

  return (
    <div
      ref={setNodeRef}
      className={`w-72 flex-shrink-0 flex flex-col rounded-lg border ${isOver ? "border-brand bg-brand-tint" : "border-border"} bg-atlas-subtle transition-colors`}
      style={{ minHeight: "60vh" }}
    >
      <div className="px-3 py-2.5 border-b border-border flex items-center justify-between">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: stage.color || "var(--text-3)" }} />
          {Icon && <Icon size={13} className={isWon ? "text-success" : "text-danger"} />}
          <h3 className="text-[12.5px] font-[650] text-ink tracking-tight truncate">{stage.name}</h3>
          <Badge variant="default">{deals.length}</Badge>
        </div>
        <button onClick={onAddDeal} className="btn-icon !w-6 !h-6" title="Agregar pedido"><Plus size={12} /></button>
      </div>
      {stageValue > 0 && (
        <div className="px-3 py-1.5 text-[11px] text-ink-3 border-b border-border">
          {formatMoney(stageValue, "PYG")}
        </div>
      )}
      <div className="flex-1 p-2 space-y-2 overflow-y-auto">
        {deals.map((deal) => (
          <DraggableDealCard
            key={deal.id}
            deal={deal}
            allStages={allStages}
            onEdit={() => onEditDeal(deal)}
            onDelete={() => onDeleteDeal(deal.id)}
            onQuickOutcome={stageKind === "open" ? onQuickOutcome : undefined}
            onMoveStage={onMoveStage}
            onOpenChat={onOpenChat}
          />
        ))}
        {deals.length === 0 && (
          <div className="py-8 text-center text-[11.5px] text-ink-3">
            Arrastrá pedidos acá
          </div>
        )}
      </div>
    </div>
  );
}

/* ── Draggable Deal Card ──────────────────────────────── */

function DraggableDealCard({ deal, allStages, onEdit, onDelete, onQuickOutcome, onMoveStage, onOpenChat }: {
  deal: Deal;
  allStages?: PipelineStage[];
  onEdit: () => void;
  onDelete: () => void;
  onQuickOutcome?: (d: Deal, outcome: "WON" | "LOST") => void;
  onMoveStage?: (d: Deal, stageId: string) => void;
  onOpenChat?: (chatId: string) => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: deal.id });
  return (
    <div ref={setNodeRef} style={{ opacity: isDragging ? 0.4 : 1 }}>
      <DealCard
        deal={deal}
        allStages={allStages}
        dragHandle={{ ...attributes, ...listeners }}
        onEdit={onEdit}
        onDelete={onDelete}
        onQuickOutcome={onQuickOutcome}
        onMoveStage={onMoveStage}
        onOpenChat={onOpenChat}
      />
    </div>
  );
}

function DealCard({ deal, allStages, isDragging, dragHandle, onEdit, onQuickOutcome, onMoveStage, onOpenChat }: {
  deal: Deal;
  allStages?: PipelineStage[];
  isDragging?: boolean;
  dragHandle?: any;
  onEdit?: () => void;
  onDelete?: () => void;
  onQuickOutcome?: (d: Deal, outcome: "WON" | "LOST") => void;
  onMoveStage?: (d: Deal, stageId: string) => void;
  onOpenChat?: (chatId: string) => void;
}) {
  const [copiedDispatch, setCopiedDispatch] = useState(false);
  const priorityColors = { LOW: "var(--text-3)", MEDIUM: "var(--info)", HIGH: "var(--warning)" };
  const customerName = deal.contact?.name || deal.contact?.phone || null;
  const cityLabel = extractDealCity(deal);
  const chatId = deal.contact?.conversations?.[0]?.id;
  const missingGps = (deal.tags || []).some((t) => /falta-gps|falta gps/i.test(t));
  const metaBadge = deal.metaOutcomeEvent
    ? deal.metaOutcomeEvent === "Purchase"
      ? "Venta enviada a Meta"
      : "Cancelada en Meta"
    : deal.metaOrderEventSentAt
      ? "Pedido enviado a Meta"
      : null;

  return (
    <div
      className={`bg-background border border-border rounded-xl p-3 cursor-pointer hover:border-border-strong transition-all ${isDragging ? "rotate-2 shadow-pop" : ""}`}
      style={{ borderLeft: `3px solid ${priorityColors[deal.priority]}` }}
      onClick={onEdit}
    >
      <div className="flex items-start justify-between mb-1">
        <p className="text-[14px] font-bold text-ink leading-snug flex-1 pr-1 truncate" title={customerName || deal.name}>
          {customerName || deal.name}
        </p>
        {dragHandle && (
          <button {...dragHandle} className="text-ink-3 hover:text-ink-2 cursor-grab active:cursor-grabbing touch-none p-1" onClick={(e) => e.stopPropagation()} aria-label="Arrastrar">
            <GripVertical size={14} />
          </button>
        )}
      </div>
      {(deal.contact?.phone || cityLabel) && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mb-1 text-[11px] text-ink-3">
          {deal.contact?.name && deal.contact?.phone && <span className="tabular-nums">{deal.contact.phone}</span>}
          {cityLabel && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-500/12 text-sky-700 dark:text-sky-300 font-semibold text-[10.5px]">
              <MapPin size={10} className="flex-shrink-0" />
              {cityLabel}
            </span>
          )}
        </div>
      )}
      {customerName && (
        <p className="text-[12.5px] font-medium text-ink-2 leading-snug mb-1.5">{deal.name}</p>
      )}
      <div className="flex items-center justify-between text-[12px] text-ink-3">
        <span className="font-[650] text-ink">{formatMoney(deal.value || 0, deal.currency)}</span>
        {deal.expectedCloseDate && (
          <span className="flex items-center gap-1">
            <Calendar size={11} />
            {new Date(deal.expectedCloseDate).toLocaleDateString("es", { day: "2-digit", month: "short" })}
          </span>
        )}
      </div>
      {(deal.tags?.length > 0 || metaBadge || missingGps) && (
        <div className="flex flex-wrap gap-1 mt-2">
          {missingGps && (
            <span className="text-[10.5px] px-2 py-0.5 rounded-full font-semibold bg-amber-500/15 text-amber-600 dark:text-amber-300">
              Falta GPS
            </span>
          )}
          {metaBadge && (
            <span className={`text-[10.5px] px-2 py-0.5 rounded-full font-medium ${deal.status === "WON" ? "bg-[var(--success-muted)] text-success" : deal.status === "LOST" ? "bg-[var(--danger-muted)] text-danger" : "bg-brand-soft text-brand-text"}`}>
              {metaBadge}
            </span>
          )}
          {(deal.tags || []).filter((t) => !/falta-gps/i.test(t)).slice(0, 3).map((t, i) => (
            <span key={i} className="text-[10.5px] px-2 py-0.5 rounded-full bg-atlas-panel text-ink-2">{t}</span>
          ))}
        </div>
      )}

      {(chatId || deal.contact) && (
        <div className="mt-2 pt-2 border-t border-border flex flex-wrap items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-center gap-1.5">
            {chatId && onOpenChat && (
              <button
                type="button"
                onClick={() => onOpenChat(chatId)}
                className="h-8 px-2.5 rounded-lg border border-border bg-[var(--bg-surface)] text-[11.5px] font-medium text-ink inline-flex items-center gap-1 hover:border-brand"
                title="Abrir chat de WhatsApp"
              >
                <MessageSquare size={12} /> Ir al chat
              </button>
            )}
            {deal.contact && (
              <button
                type="button"
                onClick={() => {
                  const text = buildDeliveryDispatchText({
                    clientName: deal.contact?.name,
                    phone: deal.contact?.phone,
                    city: cityLabel,
                    summary: deal.name,
                    value: deal.value,
                    latitude: deal.contact?.latitude,
                    longitude: deal.contact?.longitude,
                    address: deal.contact?.address,
                    locationName: deal.contact?.locationName,
                    notes: deal.notes,
                  });
                  navigator.clipboard?.writeText(text).then(() => {
                    setCopiedDispatch(true);
                    setTimeout(() => setCopiedDispatch(false), 2000);
                  }).catch(() => {});
                }}
                className="h-8 px-2.5 rounded-lg border border-border bg-[var(--bg-surface)] text-[11.5px] font-medium text-ink inline-flex items-center gap-1 hover:border-brand"
                title="Copiar ficha para repartidor"
              >
                {copiedDispatch ? <Check size={12} className="text-emerald-500" /> : <Copy size={12} />}
                {copiedDispatch ? "Copiado" : "Reparto"}
              </button>
            )}
          </div>
        </div>
      )}

      {(onQuickOutcome || (allStages && allStages.length > 1 && onMoveStage)) && (
        <div className="mt-2 pt-2 border-t border-border flex flex-wrap items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
          {allStages && allStages.length > 1 && onMoveStage && (
            <select
              value={deal.stageId}
              onChange={(e) => onMoveStage(deal, e.target.value)}
              className="h-9 flex-1 min-w-[115px] text-xs font-medium px-2 rounded-lg border border-border bg-background text-ink"
              aria-label="Mover a etapa"
            >
              {allStages.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          )}
          {onQuickOutcome && deal.status === "OPEN" && (
            <div className="flex items-center gap-1.5 flex-shrink-0">
              <button
                type="button"
                onClick={() => onQuickOutcome(deal, "WON")}
                className="h-9 inline-flex items-center gap-1 px-2.5 rounded-lg text-xs font-semibold bg-[var(--success-muted)] text-success hover:opacity-85"
                title="Confirmar Venta Ganada"
              >
                <Trophy size={13} /> Ganada
              </button>
              <button
                type="button"
                onClick={() => onQuickOutcome(deal, "LOST")}
                className="h-9 inline-flex items-center gap-1 px-2.5 rounded-lg text-xs font-semibold bg-[var(--danger-muted)] text-danger hover:opacity-85"
                title="Marcar Perdida/Cancelada"
              >
                <XCircle size={13} /> Perdida
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}