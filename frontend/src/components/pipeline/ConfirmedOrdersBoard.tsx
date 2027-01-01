import { useEffect, useMemo, useRef, useState } from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  TouchSensor,
  closestCorners,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  AlertTriangle,
  Bot,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  GripVertical,
  LayoutGrid,
  Columns,
  MapPin,
  Maximize2,
  MessageSquare,
  Minimize2,
  Package,
  Phone,
  Search,
  Trophy,
  Truck,
  UserCheck,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from "lucide-react";
import type { Deal } from "../../store/pipelineStore";
import api from "../../services/api";
import { buildDeliveryDispatchText, cleanNotesForDelivery } from "../../utils/whatsappFormat";

export type ConfirmedOrderStage =
  | "bot_confirmed"
  | "human_reconfirmed"
  | "in_transit"
  | "delivered"
  | "cancelled";

type WindowRange = "today" | "today_yesterday" | "yesterday" | "3d" | "7d" | "30d" | "all_pending";
type UrgencyFilter = "all" | "needs_human" | "today_only" | "overdue" | "missing_gps";
type TypeFilter = "all" | "delivery" | "grouped" | "rescheduled" | "missing_gps" | "review";
type SortOption = "newest" | "oldest" | "priority" | "amount_desc" | "amount_asc";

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
  error?: string | null;
  dispatchStatus?: DispatchWindowStatusInfo | null;
  dispatchActionLoading?: boolean;
  dispatchStatusNotice?: { ok: boolean; text: string } | null;
  onCloseDispatchToday?: () => Promise<void>;
  onReopenDispatchToday?: () => Promise<void>;
  onChangeOrderStage: (dealId: string, stage: ConfirmedOrderStage | "curious") => Promise<void>;
  onRescheduleDeal?: (dealId: string, date: string) => Promise<void>;
  onOpenChat: (chatId: string) => void;
  onEditDeal: (deal: Deal) => void;
  onRefreshDeals?: () => Promise<void> | void;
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

function isDealForToday(deal: Deal, now = new Date()): boolean {
  if (getParaguayDaysDiff(deal.createdAt, now) === 0) return true;
  if (deal.status === "OPEN" && deal.expectedCloseDate) {
    const expectedKey = getParaguayDayKey(new Date(deal.expectedCloseDate));
    const todayKey = getParaguayDayKey(now);
    if (expectedKey === todayKey) return true;
  }
  return false;
}

function isDealOverdueOpen(deal: Deal, now = new Date()): boolean {
  if (deal.status !== "OPEN") return false;
  const diff = getParaguayDaysDiff(deal.createdAt, now);
  if (diff < 1) return false;
  // Si tiene fecha programada para hoy o futuro (ej. entró ayer post-corte para entregar hoy), NO es atrasado
  if (deal.expectedCloseDate) {
    const expectedKey = getParaguayDayKey(new Date(deal.expectedCloseDate));
    const todayKey = getParaguayDayKey(now);
    if (expectedKey >= todayKey) return false;
  }
  return true;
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

const PARAGUAY_CITY_MATCHERS: Array<{ label: string; patterns: string[] }> = [
  { label: "Fernando de la Mora", patterns: ["fernando de la mora"] },
  { label: "Mariano Roque Alonso", patterns: ["mariano roque alonso"] },
  { label: "J. Augusto Saldívar", patterns: ["j augusto saldivar", "julian augusto saldivar", "augusto saldivar"] },
  { label: "Pedro Juan Caballero", patterns: ["pedro juan caballero"] },
  { label: "Salto del Guairá", patterns: ["salto del guaira"] },
  { label: "Ciudad del Este", patterns: ["ciudad del este", "cde"] },
  { label: "Coronel Oviedo", patterns: ["coronel oviedo"] },
  { label: "Presidente Franco", patterns: ["presidente franco"] },
  { label: "Benjamín Aceval", patterns: ["benjamin aceval"] },
  { label: "San Bernardino", patterns: ["san bernardino"] },
  { label: "Minga Guazú", patterns: ["minga guazu"] },
  { label: "Eusebio Ayala", patterns: ["eusebio ayala"] },
  { label: "San Antonio", patterns: ["san antonio"] },
  { label: "San Lorenzo", patterns: ["san lorenzo"] },
  { label: "Villa Elisa", patterns: ["villa elisa"] },
  { label: "Villa Hayes", patterns: ["villa hayes"] },
  { label: "Nueva Italia", patterns: ["nueva italia"] },
  { label: "San Ignacio", patterns: ["san ignacio"] },
  { label: "Santa Rita", patterns: ["santa rita"] },
  { label: "Loma Plata", patterns: ["loma plata"] },
  { label: "San Pedro", patterns: ["san pedro"] },
  { label: "Asunción", patterns: ["asuncion"] },
  { label: "Hernandarias", patterns: ["hernandarias"] },
  { label: "Encarnación", patterns: ["encarnacion"] },
  { label: "Concepción", patterns: ["concepcion"] },
  { label: "Guarambaré", patterns: ["guarambare"] },
  { label: "Villarrica", patterns: ["villarrica"] },
  { label: "Carapeguá", patterns: ["carapegua"] },
  { label: "Emboscada", patterns: ["emboscada"] },
  { label: "Filadelfia", patterns: ["filadelfia"] },
  { label: "Piribebuy", patterns: ["piribebuy"] },
  { label: "Paraguarí", patterns: ["paraguari"] },
  { label: "Curuguaty", patterns: ["curuguaty"] },
  { label: "Ypacaraí", patterns: ["ypacarai"] },
  { label: "Caaguazú", patterns: ["caaguazu"] },
  { label: "Horqueta", patterns: ["horqueta"] },
  { label: "Itauguá", patterns: ["itaugua", "itagua"] },
  { label: "Lambaré", patterns: ["lambare"] },
  { label: "Capiatá", patterns: ["capiata"] },
  { label: "Caacupé", patterns: ["caacupe"] },
  { label: "Villeta", patterns: ["villeta"] },
  { label: "Santaní", patterns: ["santani"] },
  { label: "Tobatí", patterns: ["tobati"] },
  { label: "Limpio", patterns: ["limpio"] },
  { label: "Areguá", patterns: ["aregua"] },
  { label: "Ayolas", patterns: ["ayolas"] },
  { label: "Luque", patterns: ["luque"] },
  { label: "Ñemby", patterns: ["nemby"] },
  { label: "Ypané", patterns: ["ypane"] },
  { label: "Campo 9", patterns: ["campo 9"] },
  { label: "Caazapá", patterns: ["caazapa"] },
  { label: "San Juan Bautista", patterns: ["san juan bautista"] },
  { label: "Hohenau", patterns: ["hohenau"] },
  { label: "Obligado", patterns: ["obligado"] },
  { label: "Fram", patterns: ["fram"] },
  { label: "Coronel Bogado", patterns: ["coronel bogado"] },
  { label: "Yaguarón", patterns: ["yaguaron"] },
  { label: "Quiindy", patterns: ["quiindy"] },
  { label: "María Auxiliadora", patterns: ["maria auxiliadora"] },
  { label: "Pilar", patterns: ["pilar"] },
  { label: "Altos", patterns: ["altos"] },
  { label: "Itá", patterns: ["ita"] },
];

function normalizeForCityMatch(text: string): string {
  return String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[.,;:/\-()]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractDealCity(deal: Deal): string | null {
  const explicitCityMatch = String(deal.notes || "").match(/\bciudad\s*:\s*([^\n.;|]+)/i);
  if (explicitCityMatch?.[1]) {
    const rawCity = explicitCityMatch[1].trim();
    const normCity = normalizeForCityMatch(rawCity);
    for (const entry of PARAGUAY_CITY_MATCHERS) {
      for (const pat of entry.patterns) {
        const re = new RegExp(`(?:^|\\s)${pat}(?:\\s|$)`);
        if (re.test(normCity)) return entry.label;
      }
    }
    if (rawCity.length >= 2 && rawCity.length <= 40) return rawCity;
  }
  const fields = [deal.notes, deal.contact?.address, deal.contact?.locationName, deal.name];
  for (const raw of fields) {
    if (!raw) continue;
    const norm = normalizeForCityMatch(raw);
    if (!norm) continue;
    for (const entry of PARAGUAY_CITY_MATCHERS) {
      for (const pat of entry.patterns) {
        const re = new RegExp(`(?:^|\\s)${pat}(?:\\s|$)`);
        if (re.test(norm)) return entry.label;
      }
    }
  }
  const noteMatch = String(deal.notes || "").match(/\(([^()]{3,35})\):/);
  const candidate = noteMatch?.[1]?.trim();
  if (candidate && !/falta\s+ubicaci|rescatado|revisar/i.test(candidate)) {
    return candidate;
  }
  return null;
}

const LOCAL_DELIVERY_CITY_LABELS = new Set([
  "Asunción",
  "Luque",
  "San Lorenzo",
  "Fernando de la Mora",
  "Lambaré",
  "Capiatá",
  "J. Augusto Saldívar",
  "Mariano Roque Alonso",
  "Villa Elisa",
  "Ñemby",
  "San Antonio",
  "Ypané",
  "Areguá",
  "Itauguá",
  "Limpio",
]);

const INTERIOR_PARAGUAY_CITY_PATTERNS: string[] = [
  "ciudad del este", "cde", "hernandarias", "presidente franco", "minga guazu",
  "santa rita", "juan leon mallorquin", "mallorquin", "oleary", "san alberto",
  "santa fe del parana", "minga pora", "itakyry", "los cedrales", "naranjal", "tavapy",
  "nacunday", "san cristobal", "encarnacion", "cambyreta", "capitan miranda", "hohenau",
  "obligado", "bella vista", "fram", "coronel bogado", "carmen del parana", "natalio",
  "edelira", "maria auxiliadora", "tomas romero pereira", "san pedro del parana",
  "mayor otano", "yatytay", "general artigas", "itapua", "coronel oviedo", "caaguazu",
  "juan eulogio estigarribia", "eulogio estigarribia", "campo 9", "repatriacion",
  "san jose de los arroyos", "carayao", "cecilio baez", "juan manuel frutos", "pastoreo",
  "yhu", "vaqueria", "villarrica", "guaira", "independencia", "colonia independencia",
  "paso yobai", "mauricio jose troche", "coronel martinez", "iturbe", "borja", "caazapa",
  "san juan nepomuceno", "yuty", "abai", "buena vista", "maciel", "concepcion", "horqueta",
  "loreto", "yby yau", "vallemi", "san pedro", "san estanislao", "santani",
  "santa rosa del aguaray", "liberacion", "guayaibi", "capiibary", "chore",
  "general aquino", "itacurubi del rosario", "cordillera", "caacupe", "piribebuy",
  "eusebio ayala", "tobati", "altos", "san bernardino", "atyra", "emboscada",
  "arroyos y esteros", "caraguatay", "isla pucu", "itacurubi de la cordillera",
  "santa elena", "valenzuela", "misiones", "san juan bautista", "san ignacio", "ayolas",
  "santa rosa misiones", "santa maria", "santiago", "villa florida", "paraguari",
  "carapegua", "quiindy", "yaguaron", "pirayu", "acahay", "caapucu", "escobar",
  "la colmena", "mbuyapey", "quyquyho", "sapucai", "tebicuarymi", "ybycui", "ybytymi",
  "guarambare", "villeta", "ita", "ypacarai", "nueva italia", "neembucu", "pilar",
  "alberdi", "humaita", "paso de patria", "general diaz", "amambay",
  "pedro juan caballero", "pedro juan", "pjc", "bella vista norte", "capitan bado",
  "zanja pyta", "canindeyu", "salto del guaira", "curuguaty", "katuete", "la paloma",
  "puente kyjha", "corpus christi", "ypejhu", "villa ygatimi", "presidente hayes",
  "villa hayes", "benjamin aceval", "nanawa", "jose falcon", "pozo colorado", "boqueron",
  "filadelfia", "loma plata", "neuland", "lolita", "mariscal estigarribia",
  "alto paraguay", "fuerte olimpo", "bahia negra", "puerto casado", "carmelo peralta",
  "alto parana", "chaco",
];

function matchesInteriorCityInText(text: string): boolean {
  const norm = normalizeForCityMatch(text);
  if (!norm) return false;
  for (const term of INTERIOR_PARAGUAY_CITY_PATTERNS) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, "i").test(norm)) {
      return true;
    }
  }
  return false;
}

function isEncomiendaDeal(deal: Deal): boolean {
  if ((deal.tags || []).some((t) => /encomienda/i.test(t))) return true;
  const detectedCity = extractDealCity(deal);
  if (detectedCity && LOCAL_DELIVERY_CITY_LABELS.has(detectedCity)) return false;
  const text = [
    deal.name,
    deal.notes,
    deal.contact?.address,
    deal.contact?.locationName,
  ].filter(Boolean).join(" ");
  return ENCOMIENDA_RE.test(text) || matchesInteriorCityInText(text);
}

function isGroupedZoneDeal(deal: Deal): boolean {
  return (deal.tags || []).some((t) => /zona-alejada/i.test(t));
}

function isRescheduledDeal(deal: Deal): boolean {
  const lower = (deal.tags || []).map((t) => t.toLowerCase());
  return lower.includes("reprogramado") || lower.includes("otro-dia-sin-fecha");
}

function isUndatedDeferDeal(deal: Deal): boolean {
  return (deal.tags || []).some((t) => t.toLowerCase() === "otro-dia-sin-fecha");
}

function getTomorrowParaguayKey(): string {
  const todayKey = getParaguayDayKey(new Date());
  const [y, m, d] = todayKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + 1));
  if (dt.getUTCDay() === 0) dt.setUTCDate(dt.getUTCDate() + 1);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function formatScheduledDateLabel(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("es-PY", {
    timeZone: PY_TZ,
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
  }).format(d);
}

function extractProductGroupLabel(dealName: string): string {
  const clean = String(dealName || "")
    .replace(/^\s*\d+\s*x\s*/i, "")
    .split(/[—\-|+]/)[0]
    .trim();
  return clean || String(dealName || "").trim();
}

function computePackingSummary(deals: Deal[]): {
  totalOrders: number;
  totalUnits: number;
  items: Array<{ label: string; qty: number }>;
} {
  const counts = new Map<string, number>();
  let totalUnits = 0;
  for (const deal of deals) {
    const rawName = String(deal.name || "").trim();
    const qtyMatch = rawName.match(/^\s*(\d{1,3})\s*x\s*/i);
    const qty = qtyMatch ? Math.max(1, Number(qtyMatch[1]) || 1) : 1;
    const cleanLabel = extractProductGroupLabel(rawName.replace(/\s*\(revisar pedido\)\s*$/i, ""));
    if (!cleanLabel) continue;
    counts.set(cleanLabel, (counts.get(cleanLabel) || 0) + qty);
    totalUnits += qty;
  }
  const items = [...counts.entries()]
    .map(([label, qty]) => ({ label, qty }))
    .sort((a, b) => b.qty - a.qty || a.label.localeCompare(b.label, "es"));
  return { totalOrders: deals.length, totalUnits, items };
}

function playNewOrderChime() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = [660, 880];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.13);
      gain.gain.setValueAtTime(0.08, now + idx * 0.13);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.13 + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.13);
      osc.stop(now + idx * 0.13 + 0.2);
    });
    window.setTimeout(() => {
      ctx.close().catch(() => {});
    }, 600);
  } catch {}
}

function isReviewOrderDeal(deal: Deal): boolean {
  return (deal.tags || []).some((t) => t.toLowerCase() === "revisar-pedido");
}

function hasMissingGps(deal: Deal): boolean {
  if (isEncomiendaDeal(deal)) return false;
  const hasCoords = deal.contact?.latitude !== null && deal.contact?.latitude !== undefined;
  if (hasCoords) return false;
  const missingTag = (deal.tags || []).some((t) => /falta-gps|falta gps/i.test(t));
  return missingTag || deal.status === "OPEN";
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
    title: "Por coordinar",
    subtitle: "Falta GPS, otro día o revisar",
    accentColor: "#F59E0B",
    badgeBg: "bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/30",
    icon: Bot,
  },
  {
    id: "human_reconfirmed",
    title: "Listo para Despacho",
    subtitle: "Con GPS · listo para reparto",
    accentColor: "#3B82F6",
    badgeBg: "bg-blue-500/15 text-blue-600 dark:text-blue-300 border-blue-500/30",
    icon: UserCheck,
  },
  {
    id: "in_transit",
    title: "En Camino / Despachado",
    subtitle: "En reparto · auto-ganado 24h",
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

const pointerFirstCollision: CollisionDetection = (args) => {
  const pointerHits = pointerWithin(args);
  if (pointerHits.length > 0) return pointerHits;
  return closestCorners(args);
};

export default function ConfirmedOrdersBoard({
  deals,
  error,
  dispatchStatus,
  dispatchActionLoading = false,
  dispatchStatusNotice,
  onCloseDispatchToday,
  onReopenDispatchToday,
  onChangeOrderStage,
  onRescheduleDeal,
  onOpenChat,
  onEditDeal,
  onRefreshDeals,
}: ConfirmedOrdersBoardProps) {
  const [windowRange, setWindowRange] = useState<WindowRange>("3d");
  const [urgencyFilter, setUrgencyFilter] = useState<UrgencyFilter>("all");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [sortBy, setSortBy] = useState<SortOption>("newest");
  const [pageSize, setPageSize] = useState<5 | 10 | 20>(10);
  const [productFilter, setProductFilter] = useState<string>("all");
  const [showCancelled, setShowCancelled] = useState(false);
  const [focusedColumn, setFocusedColumn] = useState<ConfirmedOrderStage | "encomiendas" | null>(null);
  const [viewMode, setViewMode] = useState<"board" | "grid">(() => {
    try {
      return localStorage.getItem("ventas_view_mode") === "grid" ? "grid" : "board";
    } catch {
      return "board";
    }
  });
  const [gridTab, setGridTab] = useState<
    | "human_reconfirmed"
    | "bot_confirmed"
    | "in_transit"
    | "encomiendas"
    | "delivered"
    | "cancelled"
    | "all_active"
  >("human_reconfirmed");
  const [hideDelivered, setHideDelivered] = useState(() => {
    try {
      return localStorage.getItem("ventas_hide_delivered") === "true";
    } catch {
      return false;
    }
  });
  const [screenMode, setScreenMode] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(() => {
    try {
      return localStorage.getItem("ventas_screen_sound") !== "false";
    } catch {
      return true;
    }
  });
  const [clockLabel, setClockLabel] = useState(() =>
    new Intl.DateTimeFormat("es-PY", {
      timeZone: PY_TZ,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date()),
  );
  const prevReadyIdsRef = useRef<Set<string> | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeDealId, setActiveDealId] = useState<string | null>(null);
  const [detailDealId, setDetailDealId] = useState<string | null>(null);
  const [copiedGridDealId, setCopiedGridDealId] = useState<string | null>(null);
  const [busyDealId, setBusyDealId] = useState<string | null>(null);
  const [unlinkedGps, setUnlinkedGps] = useState<Array<{ contactId: string; name: string | null; phone: string }>>([]);
  const [recoveringGps, setRecoveringGps] = useState(false);
  const [notifyBanner, setNotifyBanner] = useState<{ ok: boolean; text: string } | null>(null);

  async function handleNotifyDealCustomer(
    dealId: string,
    kind: "apology" | "reschedule",
    scheduledDate?: string,
  ) {
    try {
      const { data } = await api.post(`/api/pipeline/deals/${dealId}/notify-customer`, {
        kind,
        ...(scheduledDate ? { scheduledDate } : {}),
      });
      if (data?.scheduled) {
        setNotifyBanner({
          ok: true,
          text: `✓ Disculpa agendada para enviarse ${data.scheduledLabel || "en unas horas"} por WhatsApp.`,
        });
      } else if (data?.sent) {
        setNotifyBanner({
          ok: true,
          text:
            kind === "apology"
              ? "✓ Disculpa enviada por WhatsApp al cliente."
              : "✓ Aviso de reprogramación enviado por WhatsApp al cliente.",
        });
      } else if (data?.skippedReason === "blacklisted") {
        setNotifyBanner({
          ok: false,
          text: "No se envió el mensaje: el cliente está en Lista negra.",
        });
      } else if (data?.skippedReason === "window_closed") {
        setNotifyBanner({
          ok: false,
          text: "No se envió el mensaje: la ventana de 24h de WhatsApp está cerrada para este cliente.",
        });
      } else {
        setNotifyBanner({ ok: false, text: "No se pudo enviar el aviso por WhatsApp." });
      }
    } catch (err: any) {
      setNotifyBanner({
        ok: false,
        text: err?.response?.data?.error || "Error enviando aviso por WhatsApp.",
      });
    }
    setTimeout(() => setNotifyBanner(null), 5000);
  }

  useEffect(() => {
    let cancelled = false;
    api
      .get("/api/pipeline/unlinked-gps")
      .then(({ data }) => {
        if (!cancelled && Array.isArray(data?.contacts)) {
          setUnlinkedGps(data.contacts);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [deals.length]);

  async function handleRecoverUnlinkedGps() {
    setRecoveringGps(true);
    try {
      await api.post("/api/pipeline/unlinked-gps/recover", { days: 3 });
      setUnlinkedGps([]);
      await onRefreshDeals?.();
    } catch {
      // silencioso
    } finally {
      setRecoveringGps(false);
    }
  }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 2000, tolerance: 8 } }),
  );

  // Número de orden diario (#01, #02...) calculado sobre TODOS los pedidos del día
  // para que si se cancela uno, los demás conserven su número original.
  const dailyOrderNumbers = useMemo(() => computeDailyOrderNumbers(deals), [deals]);

  // Pedidos dentro de la ventana de tiempo elegida (incluye cancelados solo si el usuario activa "Ver cancelados")
  const windowDeals = useMemo(() => {
    return deals.filter((deal) => {
      if (deal.status === "LOST" && !showCancelled) return false;
      const diff = getParaguayDaysDiff(deal.createdAt);
      if (windowRange === "today") return isDealForToday(deal);
      if (windowRange === "today_yesterday") return isDealForToday(deal) || diff === 1;
      if (windowRange === "yesterday") return diff === 1;
      if (windowRange === "3d") return diff <= 2; // Hoy, ayer y anteayer
      if (windowRange === "7d") return diff <= 6;
      if (windowRange === "30d") return diff <= 29;
      // all_pending: todos los pedidos abiertos sin entregar + entregados de últimos 3 días
      return deal.status === "OPEN" || diff <= 2;
    });
  }, [deals, windowRange, showCancelled]);

  const productOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const deal of windowDeals) {
      const label = extractProductGroupLabel(deal.name);
      if (!label) continue;
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "es"));
  }, [windowDeals]);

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
      const isPending = deal.status === "OPEN";
      if (stage === "bot_confirmed") {
        needsHuman++;
        needsHumanValue += Number(deal.value || 0);
      }
      if (isDealForToday(deal)) {
        todayCount++;
        todayValue += Number(deal.value || 0);
      }
      if (isPending && hasMissingGps(deal)) {
        missingGpsCount++;
      }
    }

    for (const deal of deals) {
      if (isDealOverdueOpen(deal)) {
        overdueCount++;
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
  }, [windowDeals, deals]);

  const filteredDeals = useMemo(() => {
    const normalizeSearchText = (s: string) =>
      String(s || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .trim();
    const q = normalizeSearchText(searchQuery);
    const qDigits = searchQuery.replace(/\D/g, "");
    const qDigitsNoZero = qDigits.startsWith("0") && qDigits.length >= 9 ? qDigits.slice(1) : "";
    const baseList = urgencyFilter === "overdue" || Boolean(q) ? deals : windowDeals;
    return baseList.filter((deal) => {
      if (deal.status === "LOST" && !showCancelled) return false;
      const stage = deriveConfirmedOrderStage(deal);

      if (urgencyFilter === "needs_human" && stage !== "bot_confirmed") return false;
      if (urgencyFilter === "today_only" && !isDealForToday(deal)) return false;
      if (urgencyFilter === "overdue" && !isDealOverdueOpen(deal)) return false;
      if (urgencyFilter === "missing_gps" && !(deal.status === "OPEN" && hasMissingGps(deal))) return false;

      if (typeFilter === "delivery" && (isEncomiendaDeal(deal) || isGroupedZoneDeal(deal))) return false;
      if (typeFilter === "grouped" && !isGroupedZoneDeal(deal)) return false;
      if (typeFilter === "rescheduled" && !isRescheduledDeal(deal)) return false;
      if (typeFilter === "missing_gps" && !(deal.status === "OPEN" && hasMissingGps(deal))) return false;
      if (typeFilter === "review" && !isReviewOrderDeal(deal)) return false;

      if (productFilter !== "all" && extractProductGroupLabel(deal.name) !== productFilter) {
        return false;
      }

      if (q) {
        const hay = normalizeSearchText(
          [
            deal.name,
            deal.contact?.name,
            deal.contact?.phone,
            deal.contact?.address,
            deal.contact?.locationName,
            deal.notes,
            ...(deal.tags || []).filter((t) => {
              const l = t.toLowerCase();
              return !l.startsWith("despachado-at:") && l !== "revision-manual";
            }),
          ]
            .filter(Boolean)
            .join(" "),
        );
        const phoneDigits = String(deal.contact?.phone || "").replace(/\D/g, "");
        const phoneMatch =
          qDigits.length >= 4 &&
          (phoneDigits.includes(qDigits) || (qDigitsNoZero ? phoneDigits.includes(qDigitsNoZero) : false));
        if (!hay.includes(q) && !phoneMatch) return false;
      }
      return true;
    });
  }, [windowDeals, deals, showCancelled, urgencyFilter, typeFilter, productFilter, searchQuery]);

  const { dealsByColumn, encomiendaDeals } = useMemo(() => {
    const map: Record<ConfirmedOrderStage, Deal[]> = {
      bot_confirmed: [],
      human_reconfirmed: [],
      in_transit: [],
      delivered: [],
      cancelled: [],
    };
    const encList: Deal[] = [];
    for (const deal of filteredDeals) {
      const stage = deriveConfirmedOrderStage(deal);
      if (
        isEncomiendaDeal(deal) &&
        (stage === "bot_confirmed" || stage === "human_reconfirmed" || stage === "in_transit")
      ) {
        continue;
      }
      map[stage].push(deal);
    }

    // Todas las encomiendas activas (OPEN), sin ocultarse por "Solo HOY" ni mezclarse con deliverys
    const normalizeEncSearch = (s: string) =>
      String(s || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .trim();
    const encQ = normalizeEncSearch(searchQuery);
    const encQDigits = searchQuery.replace(/\D/g, "");
    const encQDigitsNoZero = encQDigits.startsWith("0") && encQDigits.length >= 9 ? encQDigits.slice(1) : "";
    for (const deal of deals) {
      if (deal.status !== "OPEN" || !isEncomiendaDeal(deal)) continue;
      if (productFilter !== "all" && extractProductGroupLabel(deal.name) !== productFilter) continue;
      if (encQ) {
        const hay = normalizeEncSearch(
          [
            deal.name,
            deal.contact?.name,
            deal.contact?.phone,
            deal.contact?.address,
            deal.contact?.locationName,
            deal.notes,
            ...(deal.tags || []).filter((t) => {
              const l = t.toLowerCase();
              return !l.startsWith("despachado-at:") && l !== "revision-manual";
            }),
          ]
            .filter(Boolean)
            .join(" "),
        );
        const phoneDigits = String(deal.contact?.phone || "").replace(/\D/g, "");
        const phoneMatch =
          encQDigits.length >= 4 &&
          (phoneDigits.includes(encQDigits) || (encQDigitsNoZero ? phoneDigits.includes(encQDigitsNoZero) : false));
        if (!hay.includes(encQ) && !phoneMatch) continue;
      }
      encList.push(deal);
    }

    const comparator = (a: Deal, b: Deal) => {
      if (sortBy === "oldest") {
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      }
      if (sortBy === "amount_desc") {
        return Number(b.value || 0) - Number(a.value || 0);
      }
      if (sortBy === "amount_asc") {
        return Number(a.value || 0) - Number(b.value || 0);
      }
      if (sortBy === "priority") {
        const diffA = getParaguayDaysDiff(a.createdAt);
        const diffB = getParaguayDaysDiff(b.createdAt);
        const aOverdue = diffA >= 1 ? 1 : 0;
        const bOverdue = diffB >= 1 ? 1 : 0;
        if (aOverdue !== bOverdue) return bOverdue - aOverdue;
        if (aOverdue === 1) {
          return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        }
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
      // newest (default)
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    };

    map.bot_confirmed.sort(comparator);
    map.human_reconfirmed.sort(comparator);
    map.in_transit.sort(comparator);
    map.delivered.sort(comparator);
    map.cancelled.sort(comparator);
    encList.sort(comparator);

    return { dealsByColumn: map, encomiendaDeals: encList };
  }, [filteredDeals, deals, productFilter, searchQuery, sortBy]);

  const activeDeal = activeDealId ? deals.find((d) => d.id === activeDealId) || null : null;
  const detailDeal = detailDealId ? deals.find((d) => d.id === detailDealId) || null : null;

  const visibleColumns = useMemo(
    () => (hideDelivered ? COLUMNS.filter((c) => c.id !== "delivered") : COLUMNS),
    [hideDelivered],
  );

  const packingSummary = useMemo(
    () => computePackingSummary(dealsByColumn.human_reconfirmed),
    [dealsByColumn.human_reconfirmed],
  );

  useEffect(() => {
    try {
      localStorage.setItem("ventas_view_mode", viewMode);
    } catch {}
  }, [viewMode]);

  useEffect(() => {
    try {
      localStorage.setItem("ventas_hide_delivered", hideDelivered ? "true" : "false");
    } catch {}
  }, [hideDelivered]);

  useEffect(() => {
    try {
      localStorage.setItem("ventas_screen_sound", soundEnabled ? "true" : "false");
    } catch {}
  }, [soundEnabled]);

  useEffect(() => {
    const updateClock = () => {
      setClockLabel(
        new Intl.DateTimeFormat("es-PY", {
          timeZone: PY_TZ,
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        }).format(new Date()),
      );
    };
    const timer = window.setInterval(updateClock, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!screenMode) return;
    let wakeLockSentinel: any = null;
    const requestWakeLock = async () => {
      try {
        if ("wakeLock" in navigator) {
          wakeLockSentinel = await (navigator as any).wakeLock.request("screen");
        }
      } catch {}
    };
    requestWakeLock();
    document.documentElement.requestFullscreen?.().catch(() => {});

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        requestWakeLock();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !detailDealId) setScreenMode(false);
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("keydown", onKeyDown);

    const refreshTimer = window.setInterval(() => {
      onRefreshDeals?.();
    }, 30_000);

    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("keydown", onKeyDown);
      window.clearInterval(refreshTimer);
      try {
        wakeLockSentinel?.release?.();
      } catch {}
      if (document.fullscreenElement) {
        document.exitFullscreen?.().catch(() => {});
      }
    };
  }, [screenMode, onRefreshDeals, detailDealId]);

  useEffect(() => {
    if (!detailDealId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDetailDealId(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [detailDealId]);

  useEffect(() => {
    const currentIds = new Set(dealsByColumn.human_reconfirmed.map((d) => d.id));
    if (prevReadyIdsRef.current === null) {
      prevReadyIdsRef.current = currentIds;
      return;
    }
    let hasNew = false;
    for (const id of currentIds) {
      if (!prevReadyIdsRef.current.has(id)) {
        hasNew = true;
        break;
      }
    }
    prevReadyIdsRef.current = currentIds;
    if (hasNew && screenMode && soundEnabled) {
      playNewOrderChime();
    }
  }, [dealsByColumn.human_reconfirmed, screenMode, soundEnabled]);

  async function handleStageMove(deal: Deal, targetStage: ConfirmedOrderStage | "curious") {
    const current = deriveConfirmedOrderStage(deal);
    if (targetStage !== "curious" && current === targetStage) return;
    if (targetStage === "curious") {
      if (!window.confirm("¿Pasar este cliente a Curioso? Se quitará de pedidos activos, se agregará la etiqueta Curioso y el bot quedará activo (sin enviar disculpa de cancelación).")) {
        return;
      }
    }
    setBusyDealId(deal.id);
    try {
      await onChangeOrderStage(deal.id, targetStage);
    } catch {
      // El error se muestra en el banner superior desde el store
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

  const handleToggleDelivered = () => {
    const nextHide = !hideDelivered;
    setHideDelivered(nextHide);
    if (viewMode === "grid") {
      if (!nextHide) {
        setGridTab("delivered");
      } else if (gridTab === "delivered") {
        setGridTab("human_reconfirmed");
      }
    }
  };

  const handleToggleCancelled = () => {
    const nextShow = !showCancelled;
    setShowCancelled(nextShow);
    if (viewMode === "grid") {
      if (nextShow) {
        setGridTab("cancelled");
      } else if (gridTab === "cancelled") {
        setGridTab("human_reconfirmed");
      }
    }
  };

  const handleToggleEncomiendas = () => {
    if (viewMode === "grid") {
      setGridTab((cur) => (cur === "encomiendas" ? "human_reconfirmed" : "encomiendas"));
      return;
    }
    setFocusedColumn((cur) => (cur === "encomiendas" ? null : "encomiendas"));
  };

  const isEncomiendasActive =
    viewMode === "grid" ? gridTab === "encomiendas" : focusedColumn === "encomiendas";

  return (
    <div
      className={
        screenMode
          ? "fixed inset-0 z-50 bg-background overflow-y-auto p-3 sm:p-4 space-y-3"
          : "space-y-4"
      }
    >
      {screenMode && (
        <div className="rounded-xl border border-violet-500/35 bg-violet-500/8 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-ink">
              <Maximize2 size={13} className="text-violet-500" />
              Modo Pantalla · Despacho 24/7
            </span>
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[var(--bg-surface)] border border-border text-ink tabular-nums">
              {clockLabel} hs
            </span>
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
              Auto 30s
            </span>
            <span className="hidden sm:inline text-[11px] text-ink-2">
              Por coordinar ({dealsByColumn.bot_confirmed.length}) · Listo ({dealsByColumn.human_reconfirmed.length}) · En camino ({dealsByColumn.in_transit.length})
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setViewMode((m) => (m === "grid" ? "board" : "grid"))}
              className={`h-7 px-2.5 rounded-lg text-[11.5px] font-semibold border inline-flex items-center gap-1 transition-colors ${
                viewMode === "grid"
                  ? "border-violet-500/60 bg-violet-600 text-white"
                  : "border-border bg-[var(--bg-surface)] text-ink-2 hover:text-ink"
              }`}
              title="Cambiar entre Tablero Kanban y Cuadrícula de Comandas"
            >
              {viewMode === "grid" ? <Columns size={12} /> : <LayoutGrid size={12} />}
              {viewMode === "grid" ? "Tablero" : "Cuadrícula"}
            </button>
            <button
              type="button"
              onClick={handleToggleEncomiendas}
              className={`h-7 px-2.5 rounded-lg text-[11.5px] font-semibold border inline-flex items-center gap-1.5 transition-colors ${
                isEncomiendasActive
                  ? "border-indigo-600 bg-indigo-600 text-white"
                  : encomiendaDeals.length > 0
                    ? "border-indigo-500/50 bg-indigo-500/12 text-indigo-700 dark:text-indigo-200 hover:bg-indigo-500/20"
                    : "border-border bg-[var(--bg-surface)] text-ink-2 hover:text-ink"
              }`}
              title="Ver únicamente pedidos de Encomienda (aparte de los deliverys)"
            >
              <Package size={12} />
              <span>Encomiendas</span>
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10.5px] font-bold tabular-nums ${
                  isEncomiendasActive
                    ? "bg-white/25 text-white"
                    : encomiendaDeals.length > 0
                      ? "bg-amber-500 text-white"
                      : "bg-zinc-500/20 text-ink-3"
                }`}
              >
                {encomiendaDeals.length}
              </span>
            </button>
            <button
              type="button"
              onClick={handleToggleDelivered}
              className={`h-7 px-2.5 rounded-lg text-[11.5px] font-semibold border inline-flex items-center gap-1 transition-colors ${
                hideDelivered
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "border-border bg-[var(--bg-surface)] text-ink-2 hover:text-ink"
              }`}
              title="Mostrar u ocultar columna Entregado / Cobrado"
            >
              {hideDelivered ? <Eye size={12} /> : <EyeOff size={12} />}
              Entregados ({dealsByColumn.delivered.length})
            </button>
            <button
              type="button"
              onClick={() => setSoundEnabled((v) => !v)}
              className={`h-7 px-2.5 rounded-lg text-[11.5px] font-semibold border inline-flex items-center gap-1 transition-colors ${
                soundEnabled
                  ? "border-violet-500/40 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                  : "border-border bg-[var(--bg-surface)] text-ink-3"
              }`}
              title="Alerta sonora suave cuando entra un pedido a Listo para Despacho"
            >
              {soundEnabled ? <Volume2 size={12} /> : <VolumeX size={12} />}
              {soundEnabled ? "Sonido" : "Silencio"}
            </button>
            <button
              type="button"
              onClick={() => setScreenMode(false)}
              className="h-7 px-2.5 rounded-lg text-[11.5px] font-semibold border border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-300 hover:bg-rose-500/20 inline-flex items-center gap-1"
            >
              <Minimize2 size={12} />
              Salir
            </button>
          </div>
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-rose-600 dark:text-rose-300 flex items-center gap-2"
        >
          <AlertTriangle size={14} className="flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}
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
                  ? "Los pedidos con GPS entran directo a Listo para Despacho. Al cerrar despacho o enviar planilla pasan a En Camino y se ganan en 24h hábiles."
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

      {/* ── Aviso de envío de disculpa / reprogramación por WhatsApp ── */}
      {notifyBanner && (
        <div
          className={`rounded-xl px-4 py-2 text-xs font-medium flex items-center justify-between gap-2 ${
            notifyBanner.ok
              ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30"
              : "bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30"
          }`}
        >
          <span>{notifyBanner.text}</span>
          <button type="button" onClick={() => setNotifyBanner(null)} className="opacity-70 hover:opacity-100">
            <X size={13} />
          </button>
        </div>
      )}

      {/* ── Alerta de clientes que enviaron GPS sin ficha en Ventas ── */}
      {unlinkedGps.length > 0 && (
        <div className="rounded-xl border border-orange-500/40 bg-orange-500/10 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-[12.5px] text-orange-700 dark:text-orange-200 min-w-0">
            <MapPin size={15} className="text-orange-500 flex-shrink-0" />
            <span>
              <strong>
                {unlinkedGps.length} {unlinkedGps.length === 1 ? "cliente envió GPS" : "clientes enviaron GPS"}
              </strong>{" "}
              en los últimos 3 días sin ficha en Ventas (
              {unlinkedGps
                .slice(0, 2)
                .map((c) => c.name || c.phone)
                .join(", ")}
              {unlinkedGps.length > 2 ? ` y ${unlinkedGps.length - 2} más` : ""}).
            </span>
          </div>
          <button
            type="button"
            disabled={recoveringGps}
            onClick={handleRecoverUnlinkedGps}
            className="h-8 px-3 rounded-lg bg-orange-600 hover:bg-orange-500 text-white text-xs font-semibold transition-colors disabled:opacity-60 flex-shrink-0"
          >
            {recoveringGps ? "Rescatando..." : "Traer a Por coordinar"}
          </button>
        </div>
      )}

      {/* ── Tarjetas de urgencia clicables ── */}
      {!screenMode && (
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
              Por coordinar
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
      )}

      {/* ── Barra de ventana de tiempo, filtros, orden y buscador ── */}
      {!screenMode && (
      <div className="card p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ["today", "Solo HOY"],
                ["today_yesterday", "Hoy y ayer"],
                ["yesterday", "Ayer"],
                ["3d", "Últimos 3 días"],
                ["7d", "Últimos 7 días"],
                ["30d", "30 días"],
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

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/60">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ["all", "Todos"],
                ["delivery", "Delivery"],
                ["grouped", "Zona alejada"],
                ["rescheduled", "Reprogramados"],
                ["missing_gps", "Falta GPS"],
                ["review", "Revisar"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTypeFilter((cur) => (cur === key && key !== "all" ? "all" : key))}
                className={`h-7 px-2.5 rounded-full text-[11.5px] font-medium border transition-colors ${
                  typeFilter === key
                    ? "bg-blue-600 text-white border-blue-600"
                    : "border-border text-ink-2 hover:text-ink hover:bg-[var(--bg-hover)]"
                }`}
              >
                {label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setViewMode((m) => (m === "grid" ? "board" : "grid"))}
              className={`h-7 px-2.5 rounded-full text-[11.5px] font-semibold border inline-flex items-center gap-1 transition-colors ${
                viewMode === "grid"
                  ? "bg-violet-600 text-white border-violet-600"
                  : "border-violet-500/40 text-violet-600 dark:text-violet-300 hover:bg-violet-500/10"
              }`}
              title="Modo Comandas en cuadrícula (ideal para preparar pedidos en tablet)"
            >
              {viewMode === "grid" ? <Columns size={12} /> : <LayoutGrid size={12} />}
              {viewMode === "grid" ? "Tablero" : "Cuadrícula"}
            </button>
            <button
              type="button"
              onClick={handleToggleEncomiendas}
              className={`h-7 px-2.5 rounded-full text-[11.5px] font-semibold border inline-flex items-center gap-1.5 transition-colors ${
                isEncomiendasActive
                  ? "bg-indigo-600 text-white border-indigo-600"
                  : encomiendaDeals.length > 0
                    ? "border-indigo-500/55 bg-indigo-500/12 text-indigo-700 dark:text-indigo-200 hover:bg-indigo-500/20"
                    : "border-indigo-500/40 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-500/10"
              }`}
              title="Las encomiendas están aparte para no mezclarse con los deliverys del día a día"
            >
              <Package size={12} />
              <span>Encomiendas</span>
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10.5px] font-bold tabular-nums ${
                  isEncomiendasActive
                    ? "bg-white/25 text-white"
                    : encomiendaDeals.length > 0
                      ? "bg-amber-500 text-white"
                      : "bg-zinc-500/20 text-ink-3"
                }`}
              >
                {encomiendaDeals.length}
              </span>
            </button>
            <button
              type="button"
              onClick={handleToggleCancelled}
              className={`h-7 px-2.5 rounded-full text-[11.5px] font-medium border transition-colors ${
                showCancelled
                  ? "bg-rose-600 text-white border-rose-600"
                  : "border-border text-ink-3 hover:text-rose-500 hover:border-rose-500/40"
              }`}
            >
              {showCancelled ? "Ocultar cancelados" : "Ver cancelados"}
            </button>
            <button
              type="button"
              onClick={handleToggleDelivered}
              className={`h-7 px-2.5 rounded-full text-[11.5px] font-medium border inline-flex items-center gap-1 transition-colors ${
                hideDelivered
                  ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                  : "border-border text-ink-2 hover:text-ink hover:bg-[var(--bg-hover)]"
              }`}
              title="Ocultar la columna Entregado / Cobrado para ampliar las 3 columnas operativas"
            >
              {hideDelivered ? <Eye size={12} /> : <EyeOff size={12} />}
              {hideDelivered ? `Entregados (${dealsByColumn.delivered.length})` : "Ocultar entregados"}
            </button>
            <button
              type="button"
              onClick={() => setScreenMode(true)}
              className="h-7 px-2.5 rounded-full text-[11.5px] font-semibold border border-violet-500/45 bg-violet-500/10 text-violet-700 dark:text-violet-300 hover:bg-violet-500/20 inline-flex items-center gap-1 transition-colors"
              title="Abrir en pantalla completa para tablet 24/7 con auto-refresco cada 30s"
            >
              <Maximize2 size={12} />
              Modo Pantalla
            </button>
            {(urgencyFilter !== "all" || typeFilter !== "all" || productFilter !== "all") && (
              <button
                type="button"
                onClick={() => {
                  setUrgencyFilter("all");
                  setTypeFilter("all");
                  setProductFilter("all");
                }}
                className="h-7 px-2.5 rounded-full text-[11.5px] font-medium border border-border text-ink-2 hover:text-ink inline-flex items-center gap-1"
              >
                <X size={12} /> Limpiar filtros
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {productOptions.length > 1 && (
              <select
                value={productFilter}
                onChange={(e) => setProductFilter(e.target.value)}
                className="h-7 text-[11.5px] px-2 rounded-lg border border-border bg-background text-ink max-w-[200px]"
                aria-label="Filtrar por producto"
              >
                <option value="all">Todos los productos</option>
                {productOptions.map(([label, count]) => (
                  <option key={label} value={label}>
                    {label} ({count})
                  </option>
                ))}
              </select>
            )}
            <label className="inline-flex items-center gap-1.5 text-[11.5px] text-ink-3">
              <span>Ordenar:</span>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortOption)}
                className="h-7 text-[11.5px] px-2 rounded-lg border border-border bg-background text-ink font-medium"
              >
                <option value="newest">Más recientes primero</option>
                <option value="oldest">Más antiguos primero</option>
                <option value="priority">Prioridad (atrasados)</option>
                <option value="amount_desc">Mayor monto (Gs.)</option>
                <option value="amount_asc">Menor monto (Gs.)</option>
              </select>
            </label>
            <label className="inline-flex items-center gap-1.5 text-[11.5px] text-ink-3">
              <span>Mostrar:</span>
              <select
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value) as 5 | 10 | 20)}
                className="h-7 text-[11.5px] px-2 rounded-lg border border-border bg-background text-ink font-medium"
                aria-label="Tarjetas por columna"
              >
                <option value={5}>5 / col.</option>
                <option value={10}>10 / col.</option>
                <option value={20}>20 / col.</option>
              </select>
            </label>
          </div>
        </div>
      </div>
      )}

      {/* ── Resumen automático "Para armar ahora" (Listo para Despacho) ── */}
      {packingSummary.totalOrders > 0 && (
        <div className="rounded-xl border border-blue-500/35 bg-blue-500/8 px-3.5 py-2.5 flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-700 dark:text-blue-300 flex-shrink-0">
            <Package size={14} />
            Para armar ahora ({packingSummary.totalOrders} pedidos · {packingSummary.totalUnits} u.):
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {packingSummary.items.map((item) => (
              <span
                key={item.label}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-surface)] border border-blue-500/30 text-[11.5px] font-semibold text-ink"
              >
                <span className="text-blue-600 dark:text-blue-400 tabular-nums">{item.qty}×</span>
                <span>{item.label}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* ── Barra de vista enfocada (1 sola columna) o Modo Cuadrícula (Comandas) ── */}
      {viewMode === "grid" ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ["human_reconfirmed", "Listo para Despacho", dealsByColumn.human_reconfirmed.length, "bg-blue-600 border-blue-600"],
                ["bot_confirmed", "Por coordinar", dealsByColumn.bot_confirmed.length, "bg-amber-600 border-amber-600"],
                ["in_transit", "En Camino", dealsByColumn.in_transit.length, "bg-violet-600 border-violet-600"],
                ["encomiendas", "Encomiendas", encomiendaDeals.length, "bg-indigo-600 border-indigo-600"],
                ...(!hideDelivered || gridTab === "delivered"
                  ? ([["delivered", "Entregados", dealsByColumn.delivered.length, "bg-emerald-600 border-emerald-600"]] as Array<[typeof gridTab, string, number, string]>)
                  : []),
                ...(showCancelled || gridTab === "cancelled"
                  ? ([["cancelled", "Cancelados", dealsByColumn.cancelled.length, "bg-rose-600 border-rose-600"]] as Array<[typeof gridTab, string, number, string]>)
                  : []),
                [
                  "all_active",
                  "Todos deliverys",
                  dealsByColumn.human_reconfirmed.length +
                    dealsByColumn.bot_confirmed.length +
                    dealsByColumn.in_transit.length,
                  "bg-emerald-600 border-emerald-600",
                ],
              ] as Array<[typeof gridTab, string, number, string]>
            ).map(([key, label, count, activeCls]) => {
              const isEncomiendaTab = key === "encomiendas";
              const isSelected = gridTab === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setGridTab(key)}
                  className={`h-8 px-3 rounded-full text-xs font-semibold border inline-flex items-center gap-1.5 transition-colors ${
                    isSelected
                      ? `${activeCls} text-white`
                      : isEncomiendaTab && count > 0
                        ? "border-indigo-500/55 bg-indigo-500/12 text-indigo-700 dark:text-indigo-200 hover:bg-indigo-500/20"
                        : "border-border bg-[var(--bg-surface)] text-ink-2 hover:text-ink"
                  }`}
                >
                  {isEncomiendaTab && !isSelected && count > 0 && (
                    <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                  )}
                  <span>{label}</span>
                  {isEncomiendaTab ? (
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10.5px] font-bold tabular-nums ${
                        isSelected
                          ? "bg-white/25 text-white"
                          : count > 0
                            ? "bg-amber-500 text-white"
                            : "bg-zinc-500/20 text-ink-3"
                      }`}
                    >
                      {count}
                    </span>
                  ) : (
                    <span>({count})</span>
                  )}
                </button>
              );
            })}
          </div>

          {(() => {
            const items =
              gridTab === "human_reconfirmed"
                ? dealsByColumn.human_reconfirmed
                : gridTab === "bot_confirmed"
                  ? dealsByColumn.bot_confirmed
                  : gridTab === "in_transit"
                    ? dealsByColumn.in_transit
                    : gridTab === "encomiendas"
                      ? encomiendaDeals
                      : gridTab === "delivered"
                        ? dealsByColumn.delivered
                        : gridTab === "cancelled"
                          ? dealsByColumn.cancelled
                          : [
                              ...dealsByColumn.human_reconfirmed,
                              ...dealsByColumn.bot_confirmed,
                              ...dealsByColumn.in_transit,
                            ];
            if (items.length === 0) {
              return (
                <div className="card py-12 text-center text-xs text-ink-3">
                  Sin pedidos en esta vista
                </div>
              );
            }
            return (
              <div className="grid grid-cols-1 min-[480px]:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-2 sm:gap-2.5">
                {items.map((deal) => {
                  const colId = deriveConfirmedOrderStage(deal);
                  const isEnc = isEncomiendaDeal(deal) && deal.status === "OPEN";
                  const city = extractDealCity(deal);
                  const ageInfo = formatOrderAgeBadge(deal.createdAt, deal.status === "OPEN", dailyOrderNumbers.get(deal.id));
                  const cleanNote = cleanNotesForDelivery(deal.notes);
                  const chatId = deal.contact?.conversations?.[0]?.id;
                  const topBarColor = isEnc
                    ? "border-t-indigo-500"
                    : colId === "human_reconfirmed"
                      ? "border-t-blue-500"
                      : colId === "in_transit"
                        ? "border-t-violet-500"
                        : colId === "delivered"
                          ? "border-t-emerald-500"
                          : colId === "cancelled"
                            ? "border-t-rose-500"
                            : "border-t-amber-500";
                  const nextAction: { label: string; target: ConfirmedOrderStage; cls: string } | null =
                    colId === "bot_confirmed"
                      ? { label: "A despacho", target: "human_reconfirmed", cls: "bg-blue-600 hover:bg-blue-700 text-white" }
                      : colId === "human_reconfirmed"
                        ? { label: "En camino", target: "in_transit", cls: "bg-violet-600 hover:bg-violet-700 text-white" }
                        : colId === "in_transit"
                          ? { label: "Entregado", target: "delivered", cls: "bg-emerald-600 hover:bg-emerald-700 text-white" }
                          : null;
                  return (
                    <div
                      key={deal.id}
                      className={`min-w-0 rounded-xl border border-border border-t-4 ${topBarColor} bg-[var(--bg-surface)] p-2.5 flex flex-col justify-between gap-2 shadow-sm ${
                        busyDealId === deal.id ? "opacity-60 pointer-events-none" : ""
                      }`}
                    >
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex items-center justify-between gap-1.5 text-[10.5px]">
                          <span className="font-bold text-ink-2 tabular-nums truncate">{ageInfo.label}</span>
                          <span className="font-bold text-emerald-600 dark:text-emerald-400 tabular-nums flex-shrink-0">
                            {formatMoney(deal.value, deal.currency)}
                          </span>
                        </div>
                        <p
                          className="text-[15px] font-bold text-ink leading-tight truncate"
                          title={deal.contact?.name || "Sin nombre"}
                        >
                          {deal.contact?.name || "Sin nombre"}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {city ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-500/12 text-sky-700 dark:text-sky-300 font-semibold text-[12.5px]">
                              <MapPin size={11} className="flex-shrink-0" /> {city}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/12 text-amber-700 dark:text-amber-300 font-semibold text-[12.5px]">
                              <MapPin size={11} className="flex-shrink-0" /> Sin ciudad
                            </span>
                          )}
                          {isEnc && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 font-semibold text-[10.5px]">
                              Encomienda
                            </span>
                          )}
                        </div>
                        <p className="text-[11.5px] font-medium text-ink-2 leading-snug line-clamp-2">
                          {deal.name}
                        </p>
                        {cleanNote && (
                          <p className="text-[10.5px] text-ink-3 line-clamp-2 px-1.5 py-1 rounded bg-background border border-border/60">
                            {cleanNote}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1 pt-1.5 border-t border-border/60">
                        {chatId && (
                          <button
                            type="button"
                            onClick={() => onOpenChat(chatId)}
                            className="h-7 px-2 rounded-lg border border-border text-[10.5px] font-semibold text-ink hover:border-violet-500 inline-flex items-center gap-1"
                            title="Abrir chat"
                          >
                            <MessageSquare size={11} />
                            Chat
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            const txt = buildDeliveryDispatchText({
                              orderCode: ageInfo.code,
                              clientName: deal.contact?.name,
                              phone: deal.contact?.phone,
                              city,
                              summary: deal.name,
                              value: deal.value,
                              latitude: deal.contact?.latitude,
                              longitude: deal.contact?.longitude,
                              address: deal.contact?.address,
                              locationName: deal.contact?.locationName,
                              notes: deal.notes,
                            });
                            navigator.clipboard?.writeText(txt).then(() => {
                              setCopiedGridDealId(deal.id);
                              setTimeout(() => {
                                setCopiedGridDealId((cur) => (cur === deal.id ? null : cur));
                              }, 1800);
                            }).catch(() => {});
                          }}
                          className="h-7 px-2 rounded-lg border border-border text-[10.5px] font-semibold text-ink hover:border-violet-500 inline-flex items-center gap-1"
                          title="Copiar pedido limpio para delivery"
                        >
                          {copiedGridDealId === deal.id ? (
                            <Check size={11} className="text-emerald-500" />
                          ) : (
                            <Copy size={11} />
                          )}
                          {copiedGridDealId === deal.id ? "Copiado" : "Delivery"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setDetailDealId(deal.id)}
                          className="h-7 px-2 rounded-lg border border-violet-500/40 bg-violet-500/10 text-violet-700 dark:text-violet-300 hover:bg-violet-500/20 text-[10.5px] font-semibold inline-flex items-center gap-1 flex-shrink-0"
                          title="Abrir pedido completo y ver todos los datos y opciones"
                        >
                          <Eye size={11} />
                          Ver
                        </button>
                        <button
                          type="button"
                          onClick={() => onEditDeal(deal)}
                          className="h-7 w-7 rounded-lg border border-border text-ink-3 hover:text-ink inline-flex items-center justify-center flex-shrink-0"
                          title="Editar pedido"
                        >
                          <Edit3 size={11} />
                        </button>
                        {nextAction && (
                          <button
                            type="button"
                            onClick={() => handleStageMove(deal, nextAction.target)}
                            className={`ml-auto h-7 px-2.5 rounded-lg text-[10.5px] font-semibold ${nextAction.cls} truncate`}
                          >
                            {nextAction.label}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </div>
      ) : (
      <>
      {focusedColumn !== null && (
        <div className="rounded-xl border border-violet-500/40 bg-violet-500/8 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setFocusedColumn(null)}
            className="h-7 px-2.5 rounded-lg text-xs font-semibold border border-border bg-[var(--bg-surface)] text-ink hover:border-violet-500 inline-flex items-center gap-1"
          >
            <ChevronLeft size={13} />
            Ver todas las columnas
          </button>
          <div className="flex flex-wrap items-center gap-1.5">
            {COLUMNS.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setFocusedColumn(c.id)}
                className={`h-7 px-2.5 rounded-full text-[11.5px] font-semibold border transition-colors ${
                  focusedColumn === c.id
                    ? "bg-violet-600 text-white border-violet-600"
                    : "border-border bg-[var(--bg-surface)] text-ink-2 hover:text-ink"
                }`}
              >
                {c.title} ({dealsByColumn[c.id].length})
              </button>
            ))}
            <button
              type="button"
              onClick={() => setFocusedColumn((cur) => (cur === "encomiendas" ? null : "encomiendas"))}
              className={`h-7 px-2.5 rounded-full text-[11.5px] font-semibold border inline-flex items-center gap-1.5 transition-colors ${
                focusedColumn === "encomiendas"
                  ? "bg-indigo-600 text-white border-indigo-600"
                  : "border-indigo-500/40 bg-[var(--bg-surface)] text-indigo-600 dark:text-indigo-300"
              }`}
            >
              <span>Encomiendas</span>
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10.5px] font-bold tabular-nums ${
                  focusedColumn === "encomiendas"
                    ? "bg-white/25 text-white"
                    : encomiendaDeals.length > 0
                      ? "bg-amber-500 text-white"
                      : "bg-zinc-500/20 text-ink-3"
                }`}
              >
                {encomiendaDeals.length}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* ── Tablero Kanban Amplio (3 o 4 columnas, o 1 columna enfocada) ── */}
      <DndContext
        sensors={sensors}
        collisionDetection={pointerFirstCollision}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        {focusedColumn === "encomiendas" ? (
          <div className="rounded-2xl border border-indigo-500/35 p-3 bg-indigo-500/5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-indigo-500/25">
              <div className="flex items-center gap-2">
                <Package size={15} className="text-indigo-500" />
                <div>
                  <h3 className="text-[13.5px] font-bold text-indigo-700 dark:text-indigo-200">
                    Encomiendas activas ({encomiendaDeals.length})
                  </h3>
                  <p className="text-[11px] text-ink-3">Interior del país · pago previo antes del despacho</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setFocusedColumn(null)}
                className="h-7 px-3 rounded-lg text-[11.5px] font-semibold border border-border bg-[var(--bg-surface)] text-ink hover:border-violet-500 inline-flex items-center gap-1"
              >
                <ChevronLeft size={13} /> Volver a Deliverys
              </button>
            </div>
            {encomiendaDeals.length === 0 ? (
              <p className="text-xs text-ink-3 py-8 text-center">Sin encomiendas activas</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {encomiendaDeals.map((deal) => (
                  <OrderCard
                    key={deal.id}
                    deal={deal}
                    orderNumber={dailyOrderNumbers.get(deal.id)}
                    columnId={deriveConfirmedOrderStage(deal)}
                    isBusy={busyDealId === deal.id}
                    onMoveStage={handleStageMove}
                    onRescheduleDeal={onRescheduleDeal}
                    onNotifyDealCustomer={handleNotifyDealCustomer}
                    onOpenChat={onOpenChat}
                    onEditDeal={onEditDeal}
                    onOpenDetail={(d) => setDetailDealId(d.id)}
                  />
                ))}
              </div>
            )}
          </div>
        ) : (
          <div
            className={`grid grid-cols-1 ${
              focusedColumn !== null
                ? ""
                : `md:grid-cols-2 ${visibleColumns.length === 3 ? "lg:grid-cols-3" : "xl:grid-cols-4"}`
            } gap-4 items-start`}
          >
            {(focusedColumn !== null
              ? COLUMNS.filter((c) => c.id === focusedColumn)
              : visibleColumns
            ).map((col) => (
              <ConfirmedColumn
                key={col.id}
                column={col}
                deals={dealsByColumn[col.id]}
                orderNumbers={dailyOrderNumbers}
                busyDealId={busyDealId}
                pageSize={focusedColumn !== null ? Math.max(pageSize, 50) : pageSize}
                isFocused={focusedColumn === col.id}
                onToggleFocus={() => setFocusedColumn((prev) => (prev === col.id ? null : col.id))}
                resetKey={`${windowRange}|${urgencyFilter}|${typeFilter}|${productFilter}|${sortBy}|${searchQuery}|${pageSize}|${focusedColumn || "all"}`}
                onMoveStage={handleStageMove}
                onRescheduleDeal={onRescheduleDeal}
                onNotifyDealCustomer={handleNotifyDealCustomer}
                onOpenChat={onOpenChat}
                onEditDeal={onEditDeal}
                onOpenDetail={(d) => setDetailDealId(d.id)}
              />
            ))}
          </div>
        )}

        {showCancelled && dealsByColumn.cancelled.length > 0 && (
          <div className="mt-4 rounded-2xl border border-rose-500/30 p-3 bg-rose-500/5 space-y-2.5">
            <h4 className="text-[12.5px] font-semibold text-rose-600 dark:text-rose-300">
              Cancelados / No recibió ({dealsByColumn.cancelled.length})
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2.5">
              {dealsByColumn.cancelled.map((deal) => (
                <OrderCard
                  key={deal.id}
                  deal={deal}
                  orderNumber={dailyOrderNumbers.get(deal.id)}
                  columnId="cancelled"
                  isBusy={busyDealId === deal.id}
                  onMoveStage={handleStageMove}
                  onRescheduleDeal={onRescheduleDeal}
                  onOpenChat={onOpenChat}
                  onEditDeal={onEditDeal}
                  onOpenDetail={(d) => setDetailDealId(d.id)}
                />
              ))}
            </div>
          </div>
        )}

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
      </>
      )}

      {detailDeal && (
        <OrderDetailModal
          deal={detailDeal}
          orderNumber={dailyOrderNumbers.get(detailDeal.id)}
          columnId={deriveConfirmedOrderStage(detailDeal)}
          isBusy={busyDealId === detailDeal.id}
          onClose={() => setDetailDealId(null)}
          onMoveStage={async (deal, target) => {
            await handleStageMove(deal, target);
            if (target === "curious") {
              setDetailDealId(null);
            }
          }}
          onRescheduleDeal={onRescheduleDeal}
          onNotifyDealCustomer={handleNotifyDealCustomer}
          onOpenChat={(chatId) => {
            setDetailDealId(null);
            onOpenChat(chatId);
          }}
          onEditDeal={(deal) => {
            setDetailDealId(null);
            onEditDeal(deal);
          }}
        />
      )}
    </div>
  );
}

function ConfirmedColumn({
  column,
  deals,
  orderNumbers,
  busyDealId,
  pageSize,
  isFocused = false,
  onToggleFocus,
  resetKey,
  onMoveStage,
  onRescheduleDeal,
  onNotifyDealCustomer,
  onOpenChat,
  onEditDeal,
  onOpenDetail,
}: {
  column: (typeof COLUMNS)[number];
  deals: Deal[];
  orderNumbers: Map<string, string>;
  busyDealId: string | null;
  pageSize: number;
  isFocused?: boolean;
  onToggleFocus?: () => void;
  resetKey: string;
  onMoveStage: (deal: Deal, target: ConfirmedOrderStage | "curious") => Promise<void>;
  onRescheduleDeal?: (dealId: string, date: string) => Promise<void>;
  onNotifyDealCustomer?: (dealId: string, kind: "apology" | "reschedule", scheduledDate?: string) => Promise<void>;
  onOpenChat: (chatId: string) => void;
  onEditDeal: (deal: Deal) => void;
  onOpenDetail?: (deal: Deal) => void;
  onRefreshDeals?: () => Promise<void> | void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: column.id });
  const [page, setPage] = useState(1);
  useEffect(() => {
    setPage(1);
  }, [resetKey]);
  const totalPages = Math.max(1, Math.ceil(deals.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * pageSize;
  const visibleDeals = deals.slice(startIdx, startIdx + pageSize);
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
        <div className="text-right flex-shrink-0 flex flex-col items-end gap-1">
          <div className="flex items-center gap-1.5">
            {onToggleFocus && (
              <button
                type="button"
                onClick={onToggleFocus}
                className={`h-6 px-2 rounded-md text-[10.5px] font-semibold border inline-flex items-center gap-1 transition-colors ${
                  isFocused
                    ? "border-violet-500/50 bg-violet-500/15 text-violet-700 dark:text-violet-300"
                    : "border-border bg-[var(--bg-surface)] text-ink-2 hover:text-ink hover:border-violet-500/50"
                }`}
                title={isFocused ? "Volver a ver todas las columnas" : "Ver únicamente esta columna"}
              >
                {isFocused ? <Minimize2 size={10} /> : <Maximize2 size={10} />}
                <span>{isFocused ? "Ver todas" : "Solo esta"}</span>
              </button>
            )}
            <span className={`inline-block text-[11px] font-bold px-2 py-0.5 rounded-full border ${column.badgeBg}`}>
              {deals.length}
            </span>
          </div>
          <p className="text-[10.5px] font-medium text-ink-3">{formatMoney(totalGs, "PYG")}</p>
        </div>
      </div>

      {deals.length === 0 ? (
        <div className="flex-1 flex items-center justify-center text-center py-10 px-3">
          <p className="text-xs text-ink-3">Sin pedidos en esta etapa</p>
        </div>
      ) : (
        <>
          <div className={isFocused ? "grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3" : "space-y-2.5"}>
            {visibleDeals.map((deal) => (
              <DraggableOrderCard
                key={deal.id}
                deal={deal}
                orderNumber={orderNumbers.get(deal.id)}
                columnId={column.id}
                isBusy={busyDealId === deal.id}
                onMoveStage={onMoveStage}
                onRescheduleDeal={onRescheduleDeal}
                onNotifyDealCustomer={onNotifyDealCustomer}
                onOpenChat={onOpenChat}
                onEditDeal={onEditDeal}
                onOpenDetail={onOpenDetail}
              />
            ))}
          </div>
          {totalPages > 1 && (
            <div className="flex items-center justify-between gap-2 pt-2 mt-1 border-t border-border/70 text-[11px] text-ink-3">
              <span>
                {startIdx + 1}–{Math.min(startIdx + pageSize, deals.length)} de {deals.length}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="h-7 w-7 rounded-lg border border-border flex items-center justify-center text-ink-2 hover:text-ink hover:bg-[var(--bg-hover)] disabled:opacity-40 disabled:pointer-events-none"
                  aria-label="Página anterior"
                >
                  <ChevronLeft size={14} />
                </button>
                <span className="px-1.5 font-semibold text-ink tabular-nums">
                  {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="h-7 w-7 rounded-lg border border-border flex items-center justify-center text-ink-2 hover:text-ink hover:bg-[var(--bg-hover)] disabled:opacity-40 disabled:pointer-events-none"
                  aria-label="Página siguiente"
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function DraggableOrderCard({
  deal,
  orderNumber,
  columnId,
  isBusy = false,
  onMoveStage,
  onRescheduleDeal,
  onNotifyDealCustomer,
  onOpenChat,
  onEditDeal,
  onOpenDetail,
}: {
  deal: Deal;
  orderNumber?: string;
  columnId: ConfirmedOrderStage;
  isBusy?: boolean;
  onMoveStage: (deal: Deal, target: ConfirmedOrderStage | "curious") => Promise<void>;
  onRescheduleDeal?: (dealId: string, date: string) => Promise<void>;
  onNotifyDealCustomer?: (dealId: string, kind: "apology" | "reschedule", scheduledDate?: string) => Promise<void>;
  onOpenChat: (chatId: string) => void;
  onEditDeal: (deal: Deal) => void;
  onOpenDetail?: (deal: Deal) => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: deal.id });
  return (
    <div ref={setNodeRef} style={{ opacity: isDragging ? 0.35 : 1 }}>
      <OrderCard
        deal={deal}
        orderNumber={orderNumber}
        columnId={columnId}
        isBusy={isBusy}
        dragHandleProps={{ ...attributes, ...listeners }}
        onMoveStage={onMoveStage}
        onRescheduleDeal={onRescheduleDeal}
        onNotifyDealCustomer={onNotifyDealCustomer}
        onOpenChat={onOpenChat}
        onEditDeal={onEditDeal}
        onOpenDetail={onOpenDetail}
      />
    </div>
  );
}

function OrderCard({
  deal,
  orderNumber,
  columnId,
  isDragging = false,
  isBusy = false,
  dragHandleProps,
  onMoveStage,
  onRescheduleDeal,
  onNotifyDealCustomer,
  onOpenChat,
  onEditDeal,
  onOpenDetail,
}: {
  deal: Deal;
  orderNumber?: string;
  columnId: ConfirmedOrderStage;
  isDragging?: boolean;
  isBusy?: boolean;
  dragHandleProps?: Record<string, any>;
  onMoveStage: (deal: Deal, target: ConfirmedOrderStage | "curious") => Promise<void>;
  onRescheduleDeal?: (dealId: string, date: string) => Promise<void>;
  onNotifyDealCustomer?: (dealId: string, kind: "apology" | "reschedule", scheduledDate?: string) => Promise<void>;
  onOpenChat: (chatId: string) => void;
  onEditDeal: (deal: Deal) => void;
  onOpenDetail?: (deal: Deal) => void;
  onRefreshDeals?: () => Promise<void> | void;
}) {
  const [copied, setCopied] = useState(false);
  const [showReschedule, setShowReschedule] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [confirmNotDelivered, setConfirmNotDelivered] = useState(false);
  const [rescheduleDate, setRescheduleDate] = useState("");
  const [notifyReschedule, setNotifyReschedule] = useState(true);
  const [savingReschedule, setSavingReschedule] = useState(false);

  const isPending = columnId !== "delivered" && columnId !== "cancelled";
  const age = formatOrderAgeBadge(deal.createdAt, isPending, orderNumber);
  const missingGps = hasMissingGps(deal);
  const paymentReceived = (deal.tags || []).some((t) => t.toLowerCase() === "pago-recibido");
  const rescheduled = isRescheduledDeal(deal);
  const undatedDefer = isUndatedDeferDeal(deal);
  const tomorrowKey = getTomorrowParaguayKey();
  const chatId = deal.contact?.conversations?.[0]?.id;
  const locationText = deal.contact?.locationName || deal.contact?.address || "";
  const cityLabel = extractDealCity(deal);

  async function handleSaveReschedule(dateValue: string) {
    if (!onRescheduleDeal || !dateValue) return;
    setSavingReschedule(true);
    try {
      await onRescheduleDeal(deal.id, dateValue);
      if (notifyReschedule && onNotifyDealCustomer) {
        await onNotifyDealCustomer(deal.id, "reschedule", dateValue);
      }
      setShowReschedule(false);
      setRescheduleDate("");
    } catch {
      // error mostrado por el store
    } finally {
      setSavingReschedule(false);
    }
  }

  function handleCopyDispatch() {
    const text = buildDeliveryDispatchText({
      orderCode: age.code,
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
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }).catch(() => {});
  }

  return (
    <div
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
      {/* Cabecera: arrastrable completa + botones protegidos */}
      <div
        {...(dragHandleProps || {})}
        className="flex items-center justify-between gap-2 mb-2 cursor-grab active:cursor-grabbing select-none touch-pan-y"
        title="Mantené presionado 2 segundos para mover de columna"
      >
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
          {paymentReceived && (
            <span
              className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-300"
              title="El cliente envió comprobante de transferencia / pago"
            >
              Pagado / Comprobante
            </span>
          )}
          {isReviewOrderDeal(deal) && (
            <span
              className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-orange-500/15 text-orange-600 dark:text-orange-300"
              title="Cliente envió ubicación GPS (pedido cerrado por humana o sin monto registrado): revisá o editá el monto con el lápiz"
            >
              {Number(deal.value || 0) > 0 ? "👤 Pasó GPS · Verificar monto" : "👤 Pasó GPS · Cargar monto"}
            </span>
          )}
          {columnId === "bot_confirmed" && deal.orderTracking?.stateLabel === "awaiting_customer" && (
            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-600 dark:text-blue-300">
              Esperando cliente
            </span>
          )}
          {columnId === "bot_confirmed" && !isReviewOrderDeal(deal) && !(rescheduled && !undatedDefer) && deal.orderTracking?.stateLabel === "no_contact" && !deal.orderTracking?.humanContacted && (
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
          {rescheduled && !undatedDefer && deal.expectedCloseDate && (
            <span
              className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-600 dark:text-sky-300 inline-flex items-center gap-1"
              title="Pedido reprogramado para fecha concreta"
            >
              <CalendarClock size={10} /> Para {formatScheduledDateLabel(deal.expectedCloseDate)}
            </span>
          )}
          {undatedDefer && (
            <span
              className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-600 dark:text-rose-300"
              title="El cliente dijo otro día sin dar fecha — pedir fecha concreta o cancelar"
            >
              Otro día sin fecha
            </span>
          )}
          {!rescheduled && columnId === "human_reconfirmed" && deal.orderTracking?.scheduledForTomorrow && (
            <span
              className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300"
              title="El despacho de hoy ya cerró; este pedido queda para el próximo día hábil"
            >
              Despacho mañana
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 flex-shrink-0">
          {onOpenDetail && (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => onOpenDetail(deal)}
              className="p-1 rounded text-violet-600 dark:text-violet-400 hover:bg-violet-500/15"
              title="Abrir pedido completo y ver todos los datos y opciones"
            >
              <Eye size={13} />
            </button>
          )}
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => onEditDeal(deal)}
            className="p-1 rounded text-ink-3 hover:text-ink"
            title="Editar pedido"
          >
            <Edit3 size={13} />
          </button>
          <span
            className="p-1 rounded text-ink-3 hover:text-ink cursor-grab active:cursor-grabbing touch-none"
            title="Arrastrar a otra columna"
          >
            <GripVertical size={14} />
          </span>
        </div>
      </div>

      {/* Cliente (destacado), monto, teléfono/ciudad y producto */}
      <div className="flex items-start justify-between gap-2 mb-0.5">
        <p className="text-[14.5px] font-bold text-ink leading-snug truncate" title={deal.contact?.name || "Sin nombre"}>
          {deal.contact?.name || "Sin nombre"}
        </p>
        <span className="text-[13px] font-bold text-emerald-600 dark:text-emerald-400 flex-shrink-0">
          {formatMoney(deal.value, deal.currency)}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mb-1.5 text-[11.5px] text-ink-3">
        {deal.contact?.phone && <span className="tabular-nums">{deal.contact.phone}</span>}
        {cityLabel ? (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-500/12 text-sky-700 dark:text-sky-300 font-semibold text-[10.5px]">
            <MapPin size={10} className="flex-shrink-0" />
            {cityLabel}
          </span>
        ) : (
          <span
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/12 text-amber-700 dark:text-amber-300 font-semibold text-[10.5px]"
            title="Falta ciudad en la ficha — revisá el chat"
          >
            <MapPin size={10} className="flex-shrink-0" />
            Sin ciudad
          </span>
        )}
      </div>
      <p className="text-[12.5px] font-medium text-ink-2 leading-snug mb-1.5">{deal.name}</p>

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

        {isPending && onRescheduleDeal && (
          <button
            type="button"
            onClick={() => setShowReschedule((v) => !v)}
            className={`h-7 px-2 rounded-lg border text-[11px] font-medium inline-flex items-center gap-1 ${
              showReschedule
                ? "border-sky-500 text-sky-600 bg-sky-500/10"
                : "border-border text-ink-2 hover:text-ink"
            }`}
            title="Reprogramar con fecha obligatoria"
          >
            <CalendarClock size={12} /> Fecha
          </button>
        )}

        {columnId === "bot_confirmed" && (
          <button
            type="button"
            onClick={() => onMoveStage(deal, "human_reconfirmed")}
            className="h-7 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 ml-auto"
          >
            <CheckCircle2 size={12} /> A despacho
          </button>
        )}

        {columnId === "human_reconfirmed" && (
          <div className="flex items-center gap-1 ml-auto">
            <button
              type="button"
              onClick={() => onMoveStage(deal, "in_transit")}
              className="h-7 px-2 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-[11px] font-semibold inline-flex items-center gap-1"
            >
              <Truck size={12} /> En camino
            </button>
            <button
              type="button"
              onClick={() => onMoveStage(deal, "delivered")}
              className="h-7 px-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold inline-flex items-center gap-1"
              title="Marcar entregado directamente"
            >
              <Trophy size={12} /> Entregado
            </button>
          </div>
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

        {columnId === "delivered" && (
          confirmNotDelivered ? (
            <div className="inline-flex flex-wrap items-center gap-1 ml-auto">
              <button
                type="button"
                onClick={async () => {
                  setConfirmNotDelivered(false);
                  await onMoveStage(deal, "cancelled");
                  await onNotifyDealCustomer?.(deal.id, "apology");
                }}
                className="h-7 px-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[10.5px] font-semibold"
                title="Cancela y agenda disculpa por WhatsApp (sale en ~3 h, sin descuento ni prioridad)"
              >
                + Disculpa
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmNotDelivered(false);
                  onMoveStage(deal, "cancelled");
                }}
                className="h-7 px-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[10.5px] font-semibold"
              >
                Solo cancelar
              </button>
              <button
                type="button"
                onClick={() => setConfirmNotDelivered(false)}
                className="h-7 w-6 rounded-lg border border-border text-ink-3 hover:text-ink inline-flex items-center justify-center"
                title="Cancelar acción"
              >
                <X size={12} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmNotDelivered(true)}
              className="h-7 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 ml-auto"
              title="Marcar este pedido como NO entregado / perdido"
            >
              <XCircle size={12} /> No entregado
            </button>
          )
        )}

        {isPending && (
          confirmCancel ? (
            <div className="inline-flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={async () => {
                  setConfirmCancel(false);
                  await onMoveStage(deal, "cancelled");
                  await onNotifyDealCustomer?.(deal.id, "apology");
                }}
                className="h-7 px-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[10.5px] font-semibold"
                title="Cancela y agenda disculpa por WhatsApp (sale en ~3 h, sin descuento ni prioridad)"
              >
                Cancelar + disculpa
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmCancel(false);
                  onMoveStage(deal, "cancelled");
                }}
                className="h-7 px-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[10.5px] font-semibold"
              >
                Solo cancelar
              </button>
              <button
                type="button"
                onClick={() => setConfirmCancel(false)}
                className="h-7 w-6 rounded-lg border border-border text-ink-3 hover:text-ink inline-flex items-center justify-center"
                title="No cancelar"
              >
                <X size={12} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmCancel(true)}
              className="h-7 w-7 rounded-lg border border-border text-ink-3 hover:text-rose-500 hover:border-rose-500/40 inline-flex items-center justify-center"
              title="Marcar como cancelado / no recibió"
            >
              <XCircle size={13} />
            </button>
          )
        )}
      </div>

      {/* Selector directo de etapa (siempre visible, ideal en PWA/móvil) */}
      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="text-[10.5px] text-ink-3">Etapa:</span>
        <select
          value={columnId}
          onChange={(e) => {
            const next = e.target.value as ConfirmedOrderStage | "curious";
            if (next !== columnId) onMoveStage(deal, next);
          }}
          className="h-7 text-[11px] px-2 rounded-lg border border-border bg-background text-ink flex-1 min-w-0"
          aria-label="Cambiar etapa del pedido"
        >
          <option value="bot_confirmed">Por coordinar</option>
          <option value="human_reconfirmed">Listo para Despacho</option>
          <option value="in_transit">En Camino / Despachado</option>
          <option value="delivered">Entregado / Cobrado</option>
          <option value="cancelled">Cancelado / No recibió</option>
          <option value="curious">Curioso (quitar de pedidos)</option>
        </select>
      </div>

      {isPending && showReschedule && onRescheduleDeal && (
        <div className="mt-2 p-2 rounded-lg border border-sky-500/30 bg-sky-500/5 space-y-2">
          <p className="text-[11px] font-medium text-ink-2">
            Elegí una fecha concreta (obligatoria):
          </p>
          <label className="flex items-center gap-1.5 text-[10.5px] text-ink-2 cursor-pointer">
            <input
              type="checkbox"
              checked={notifyReschedule}
              onChange={(e) => setNotifyReschedule(e.target.checked)}
              className="rounded"
            />
            Avisar al cliente por WhatsApp (por la tarde)
          </label>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={savingReschedule}
              onClick={() => handleSaveReschedule(tomorrowKey)}
              className="h-7 px-2 rounded-md border border-sky-500/40 bg-background text-[11px] font-semibold text-sky-700 dark:text-sky-300 hover:bg-sky-500/10 disabled:opacity-50"
            >
              Mañana
            </button>
            <input
              type="date"
              min={tomorrowKey}
              required
              value={rescheduleDate}
              onChange={(e) => setRescheduleDate(e.target.value)}
              className="h-7 px-2 rounded-md border border-border bg-background text-[11px] text-ink flex-1 min-w-0"
            />
          </div>
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => { setShowReschedule(false); setRescheduleDate(""); }}
              className="h-6 px-2 rounded text-[11px] text-ink-3 hover:text-ink"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={!rescheduleDate || savingReschedule}
              onClick={() => handleSaveReschedule(rescheduleDate)}
              className="h-6 px-2.5 rounded bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-semibold disabled:opacity-40"
            >
              {savingReschedule ? "Guardando..." : "Guardar"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const STAGE_LABEL_MAP: Record<ConfirmedOrderStage, { label: string; cls: string }> = {
  bot_confirmed: {
    label: "Por coordinar",
    cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/35",
  },
  human_reconfirmed: {
    label: "Listo para Despacho",
    cls: "bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/35",
  },
  in_transit: {
    label: "En Camino / Despachado",
    cls: "bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/35",
  },
  delivered: {
    label: "Entregado / Cobrado",
    cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35",
  },
  cancelled: {
    label: "Cancelado / No recibió",
    cls: "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/35",
  },
};

function OrderDetailModal({
  deal,
  orderNumber,
  columnId,
  isBusy = false,
  onClose,
  onMoveStage,
  onRescheduleDeal,
  onNotifyDealCustomer,
  onOpenChat,
  onEditDeal,
}: {
  deal: Deal;
  orderNumber?: string;
  columnId: ConfirmedOrderStage;
  isBusy?: boolean;
  onClose: () => void;
  onMoveStage: (deal: Deal, target: ConfirmedOrderStage | "curious") => Promise<void>;
  onRescheduleDeal?: (dealId: string, date: string) => Promise<void>;
  onNotifyDealCustomer?: (dealId: string, kind: "apology" | "reschedule", scheduledDate?: string) => Promise<void>;
  onOpenChat: (chatId: string) => void;
  onEditDeal: (deal: Deal) => void;
}) {
  const [copiedDispatch, setCopiedDispatch] = useState(false);
  const [copiedPhone, setCopiedPhone] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [confirmNotDelivered, setConfirmNotDelivered] = useState(false);
  const [rescheduleDate, setRescheduleDate] = useState("");
  const [notifyReschedule, setNotifyReschedule] = useState(true);
  const [savingReschedule, setSavingReschedule] = useState(false);

  useEffect(() => {
    setCopiedDispatch(false);
    setCopiedPhone(false);
    setConfirmCancel(false);
    setConfirmNotDelivered(false);
    setRescheduleDate("");
    setNotifyReschedule(true);
    setSavingReschedule(false);
  }, [deal.id]);

  const isPending = columnId !== "delivered" && columnId !== "cancelled";
  const age = formatOrderAgeBadge(deal.createdAt, isPending, orderNumber);
  const isEnc = isEncomiendaDeal(deal);
  const missingGps = hasMissingGps(deal);
  const paymentReceived = (deal.tags || []).some((t) => t.toLowerCase() === "pago-recibido");
  const rescheduled = isRescheduledDeal(deal);
  const undatedDefer = isUndatedDeferDeal(deal);
  const tomorrowKey = getTomorrowParaguayKey();
  const chatId = deal.contact?.conversations?.[0]?.id;
  const cityLabel = extractDealCity(deal);
  const hasCoords =
    deal.contact?.latitude !== null &&
    deal.contact?.latitude !== undefined &&
    deal.contact?.longitude !== null &&
    deal.contact?.longitude !== undefined;
  const mapsUrl = hasCoords
    ? `https://www.google.com/maps?q=${deal.contact!.latitude},${deal.contact!.longitude}`
    : null;
  const locationText = deal.contact?.locationName || deal.contact?.address || "";
  const createdFull = new Intl.DateTimeFormat("es-PY", {
    timeZone: PY_TZ,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(deal.createdAt));
  const stageMeta = STAGE_LABEL_MAP[columnId];

  function handleCopyDispatch() {
    const text = buildDeliveryDispatchText({
      orderCode: age.code,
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
    navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopiedDispatch(true);
        setTimeout(() => setCopiedDispatch(false), 1800);
      })
      .catch(() => {});
  }

  function handleCopyPhone() {
    if (!deal.contact?.phone) return;
    navigator.clipboard
      ?.writeText(deal.contact.phone)
      .then(() => {
        setCopiedPhone(true);
        setTimeout(() => setCopiedPhone(false), 1800);
      })
      .catch(() => {});
  }

  async function handleSaveReschedule(dateValue: string) {
    if (!onRescheduleDeal || !dateValue) return;
    setSavingReschedule(true);
    try {
      await onRescheduleDeal(deal.id, dateValue);
      if (notifyReschedule && onNotifyDealCustomer) {
        await onNotifyDealCustomer(deal.id, "reschedule", dateValue);
      }
      setRescheduleDate("");
    } catch {
      // error mostrado por el store
    } finally {
      setSavingReschedule(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/55 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Detalle del pedido"
    >
      <div
        className={`max-w-lg w-full max-h-[90vh] overflow-y-auto rounded-2xl border border-border bg-[var(--bg-surface)] shadow-2xl ${
          isBusy ? "opacity-75 pointer-events-none" : ""
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-start justify-between gap-2 px-4 py-3 border-b border-border bg-[var(--bg-surface)]">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <span
              className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                age.isOverdue
                  ? "bg-rose-500/15 text-rose-600 dark:text-rose-300"
                  : age.isToday
                    ? "bg-violet-500/15 text-violet-600 dark:text-violet-300"
                    : "bg-zinc-500/15 text-ink-2"
              }`}
            >
              {age.label}
            </span>
            <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${stageMeta.cls}`}>
              {stageMeta.label}
            </span>
            {isEnc && (
              <span className="text-[10.5px] font-semibold px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-600 dark:text-indigo-300">
                Encomienda
              </span>
            )}
            {paymentReceived && (
              <span className="text-[10.5px] font-semibold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                Pagado
              </span>
            )}
            {isReviewOrderDeal(deal) && (
              <span className="text-[10.5px] font-semibold px-1.5 py-0.5 rounded bg-orange-500/15 text-orange-600 dark:text-orange-300">
                {Number(deal.value || 0) > 0 ? "Pasó GPS · Verificar monto" : "Pasó GPS · Cargar monto"}
              </span>
            )}
            {rescheduled && !undatedDefer && deal.expectedCloseDate && (
              <span className="text-[10.5px] font-semibold px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-600 dark:text-sky-300 inline-flex items-center gap-1">
                <CalendarClock size={10} /> Para {formatScheduledDateLabel(deal.expectedCloseDate)}
              </span>
            )}
            {!rescheduled && columnId === "human_reconfirmed" && deal.orderTracking?.scheduledForTomorrow && (
              <span className="text-[10.5px] font-semibold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300">
                Despacho mañana
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-7 w-7 rounded-lg border border-border text-ink-3 hover:text-ink inline-flex items-center justify-center flex-shrink-0"
            aria-label="Cerrar"
          >
            <X size={15} />
          </button>
        </div>

        <div className="p-4 space-y-4">
          {/* Resumen del pedido */}
          <div className="space-y-1">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-[15.5px] font-bold text-ink leading-snug break-words">
                {deal.name}
              </h3>
              <span className="text-[16px] font-bold text-emerald-600 dark:text-emerald-400 tabular-nums flex-shrink-0">
                {formatMoney(deal.value, deal.currency)}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-ink-3">
              <span className="inline-flex items-center gap-1">
                <Clock size={11} /> Creado: {createdFull} hs
              </span>
              {deal.expectedCloseDate && (
                <span className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 font-medium">
                  <CalendarClock size={11} /> Programado: {formatScheduledDateLabel(deal.expectedCloseDate)}
                </span>
              )}
            </div>
          </div>

          {/* Datos del cliente y ubicación */}
          <div className="rounded-xl border border-border bg-background/60 p-3 space-y-2">
            <p className="text-[10.5px] font-bold uppercase tracking-wide text-ink-3">
              Cliente y ubicación
            </p>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[14px] font-bold text-ink">
                {deal.contact?.name || "Sin nombre"}
              </span>
              {cityLabel ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-500/12 text-sky-700 dark:text-sky-300 font-semibold text-[11px]">
                  <MapPin size={11} /> {cityLabel}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/12 text-amber-700 dark:text-amber-300 font-semibold text-[11px]">
                  <MapPin size={11} /> Sin ciudad
                </span>
              )}
            </div>

            {deal.contact?.phone && (
              <div className="flex items-center gap-2 text-[12.5px] text-ink-2">
                <Phone size={12} className="text-ink-3 flex-shrink-0" />
                <span className="tabular-nums font-medium">{deal.contact.phone}</span>
                <button
                  type="button"
                  onClick={handleCopyPhone}
                  className="h-6 px-1.5 rounded border border-border text-[10.5px] text-ink-2 hover:text-ink inline-flex items-center gap-1"
                  title="Copiar teléfono"
                >
                  {copiedPhone ? <Check size={10} className="text-emerald-500" /> : <Copy size={10} />}
                  {copiedPhone ? "Copiado" : "Copiar"}
                </button>
              </div>
            )}

            <div className="pt-1 space-y-1.5">
              {hasCoords ? (
                <div className="space-y-1">
                  {locationText && (
                    <p className="text-[12px] text-ink-2 break-words">{locationText}</p>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-3">
                    <span className="tabular-nums">
                      GPS: {Number(deal.contact!.latitude).toFixed(6)}, {Number(deal.contact!.longitude).toFixed(6)}
                    </span>
                    {mapsUrl && (
                      <a
                        href={mapsUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-violet-600 dark:text-violet-400 font-semibold hover:underline"
                      >
                        <ExternalLink size={11} /> Abrir en Google Maps
                      </a>
                    )}
                  </div>
                </div>
              ) : isEnc ? (
                <p className="text-[12px] text-indigo-600 dark:text-indigo-300 font-medium">
                  Envío por encomienda al interior{locationText ? ` · ${locationText}` : ""}
                </p>
              ) : missingGps ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-300 text-[11px] font-semibold">
                  <MapPin size={11} /> Falta GPS
                </span>
              ) : locationText ? (
                <p className="text-[12px] text-ink-2 break-words">{locationText}</p>
              ) : (
                <p className="text-[12px] text-ink-3">Sin ubicación registrada</p>
              )}
            </div>
          </div>

          {/* Etiquetas */}
          {deal.tags && deal.tags.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[10.5px] font-bold uppercase tracking-wide text-ink-3">
                Etiquetas
              </p>
              <div className="flex flex-wrap gap-1.5">
                {deal.tags.map((tag) => (
                  <span
                    key={tag}
                    className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-background border border-border text-ink-2"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Notas completas */}
          {deal.notes && (
            <div className="space-y-1.5">
              <p className="text-[10.5px] font-bold uppercase tracking-wide text-ink-3">
                Notas
              </p>
              <div className="rounded-xl border border-border bg-background/60 p-2.5 text-[12px] text-ink-2 whitespace-pre-wrap break-words leading-relaxed">
                {deal.notes}
              </div>
            </div>
          )}

          {/* Acciones principales */}
          <div className="space-y-3 pt-2 border-t border-border">
            <div className="flex flex-wrap items-center gap-2">
              {chatId && (
                <button
                  type="button"
                  onClick={() => onOpenChat(chatId)}
                  className="h-8 px-3 rounded-lg border border-border text-xs font-semibold text-ink hover:border-violet-500 inline-flex items-center gap-1.5"
                >
                  <MessageSquare size={13} /> Abrir chat
                </button>
              )}
              <button
                type="button"
                onClick={handleCopyDispatch}
                className="h-8 px-3 rounded-lg border border-border text-xs font-semibold text-ink hover:border-violet-500 inline-flex items-center gap-1.5"
              >
                {copiedDispatch ? (
                  <Check size={13} className="text-emerald-500" />
                ) : (
                  <Copy size={13} />
                )}
                {copiedDispatch ? "Copiado" : "Copiar para Delivery"}
              </button>
              <button
                type="button"
                onClick={() => onEditDeal(deal)}
                className="h-8 px-3 rounded-lg border border-border text-xs font-semibold text-ink hover:border-violet-500 inline-flex items-center gap-1.5"
              >
                <Edit3 size={13} /> Editar pedido
              </button>
            </div>

            {/* Avanzar etapa rápido */}
            <div className="flex flex-wrap items-center gap-2">
              {columnId === "bot_confirmed" && (
                <button
                  type="button"
                  onClick={() => onMoveStage(deal, "human_reconfirmed")}
                  className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <CheckCircle2 size={13} /> A despacho
                </button>
              )}
              {columnId === "human_reconfirmed" && (
                <>
                  <button
                    type="button"
                    onClick={() => onMoveStage(deal, "in_transit")}
                    className="h-8 px-3 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Truck size={13} /> En camino
                  </button>
                  <button
                    type="button"
                    onClick={() => onMoveStage(deal, "delivered")}
                    className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Trophy size={13} /> Entregado
                  </button>
                </>
              )}
              {columnId === "in_transit" && (
                <button
                  type="button"
                  onClick={() => onMoveStage(deal, "delivered")}
                  className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Trophy size={13} /> Entregado
                </button>
              )}
            </div>

            {/* Selector completo de etapa */}
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-ink-3 flex-shrink-0">Etapa:</span>
              <select
                value={columnId}
                onChange={(e) => {
                  const next = e.target.value as ConfirmedOrderStage | "curious";
                  if (next !== columnId) onMoveStage(deal, next);
                }}
                className="h-8 text-xs px-2.5 rounded-lg border border-border bg-background text-ink flex-1 min-w-0"
                aria-label="Cambiar etapa del pedido"
              >
                <option value="bot_confirmed">Por coordinar</option>
                <option value="human_reconfirmed">Listo para Despacho</option>
                <option value="in_transit">En Camino / Despachado</option>
                <option value="delivered">Entregado / Cobrado</option>
                <option value="cancelled">Cancelado / No recibió</option>
                <option value="curious">Curioso (quitar de pedidos)</option>
              </select>
            </div>

            {/* Reprogramar fecha */}
            {isPending && onRescheduleDeal && (
              <div className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-3 space-y-2">
                <p className="text-[11.5px] font-semibold text-sky-700 dark:text-sky-300 flex items-center gap-1.5">
                  <CalendarClock size={13} /> Reprogramar fecha
                </p>
                <label className="flex items-center gap-1.5 text-[11px] text-ink-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={notifyReschedule}
                    onChange={(e) => setNotifyReschedule(e.target.checked)}
                    className="rounded"
                  />
                  Avisar al cliente por WhatsApp (por la tarde)
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={savingReschedule}
                    onClick={() => handleSaveReschedule(tomorrowKey)}
                    className="h-8 px-2.5 rounded-lg border border-sky-500/40 bg-background text-xs font-semibold text-sky-700 dark:text-sky-300 hover:bg-sky-500/10 disabled:opacity-50"
                  >
                    Mañana
                  </button>
                  <input
                    type="date"
                    min={tomorrowKey}
                    value={rescheduleDate}
                    onChange={(e) => setRescheduleDate(e.target.value)}
                    className="h-8 px-2 rounded-lg border border-border bg-background text-xs text-ink flex-1 min-w-[140px]"
                  />
                  <button
                    type="button"
                    disabled={!rescheduleDate || savingReschedule}
                    onClick={() => handleSaveReschedule(rescheduleDate)}
                    className="h-8 px-3 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold disabled:opacity-40"
                  >
                    {savingReschedule ? "Guardando..." : "Guardar fecha"}
                  </button>
                </div>
              </div>
            )}

            {/* Cancelar / No entregado */}
            {isPending && (
              <div className="pt-1 flex flex-wrap items-center gap-2">
                {confirmCancel ? (
                  <>
                    <button
                      type="button"
                      onClick={async () => {
                        setConfirmCancel(false);
                        await onMoveStage(deal, "cancelled");
                        await onNotifyDealCustomer?.(deal.id, "apology");
                      }}
                      className="h-8 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold"
                    >
                      Cancelar + disculpa (~3 h)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmCancel(false);
                        onMoveStage(deal, "cancelled");
                      }}
                      className="h-8 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold"
                    >
                      Solo cancelar
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmCancel(false)}
                      className="h-8 px-2.5 rounded-lg border border-border text-xs text-ink-3 hover:text-ink"
                    >
                      No
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmCancel(true)}
                    className="h-8 px-3 rounded-lg border border-rose-500/40 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <XCircle size={13} /> Cancelar pedido
                  </button>
                )}
              </div>
            )}

            {columnId === "delivered" && (
              <div className="pt-1 flex flex-wrap items-center gap-2">
                {confirmNotDelivered ? (
                  <>
                    <button
                      type="button"
                      onClick={async () => {
                        setConfirmNotDelivered(false);
                        await onMoveStage(deal, "cancelled");
                        await onNotifyDealCustomer?.(deal.id, "apology");
                      }}
                      className="h-8 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold"
                    >
                      + Disculpa (~3 h)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmNotDelivered(false);
                        onMoveStage(deal, "cancelled");
                      }}
                      className="h-8 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold"
                    >
                      Solo cancelar
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmNotDelivered(false)}
                      className="h-8 px-2.5 rounded-lg border border-border text-xs text-ink-3 hover:text-ink"
                    >
                      No
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmNotDelivered(true)}
                    className="h-8 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <XCircle size={13} /> No entregado
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
