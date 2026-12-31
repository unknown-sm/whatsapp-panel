import prisma from "../lib/prisma";
import { getIo } from "../lib/socket";
import { addScoreByCondition } from "./leadscore.service";
import { emitN8nEvent } from "./n8n.service";
import { markContactConversion } from "./playbook.service";
import * as attributionService from "./attribution.service";
import { schedulePostSaleForWonDeal } from "./post-sale.service";
import {
  isExcludedTestContact,
  sendOrderCreatedEvent,
  sendPurchaseEvent,
  sendOrderCanceledEvent,
  type MetaEventResult,
} from "./meta-conversions.service";
import { getDispatchConfig, getDispatchWindowStatus, getParaguayClockNow, isEncomiendaText, type DispatchWindowStatus } from "./dispatch.service";
import { extractPromoPricingOverrides, formatActivePromoPrompt } from "./promo.service";
import {
  DEFAULT_DELIVERY_ZONES_CONFIG,
  detectParaguayCityLabel,
  getDeliveryZonesConfig,
  matchDeliveryZone,
  reverseGeocodeParaguayCity,
} from "./delivery-zones.service";
import {
  extractCustomerNameFromMessage,
  isGenericOrEmojiContactName,
  shouldUpgradeContactName,
} from "./bot-response.service";

export function inferStageKind(stage: { name?: string | null; kind?: string | null }): "won" | "lost" | "open" {
  if (stage.kind === "won" || stage.kind === "lost" || stage.kind === "open") {
    return stage.kind;
  }
  const normalized = (stage.name || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  if (/\b(ganad[oa]?|won)\b/.test(normalized)) return "won";
  if (/\b(perdid[oa]?|lost|cancelad[oa]?)\b/.test(normalized)) return "lost";
  return "open";
}

export async function createPipeline(data: { name: string; description?: string }, orgId?: string) {
  return prisma.pipeline.create({
    data: { name: data.name, description: data.description, orgId: orgId || null },
    include: { stages: true, deals: true },
  });
}

export async function getPipelines(orgId?: string) {
  return prisma.pipeline.findMany({
    where: orgId ? { orgId } : undefined,
    include: {
      stages: { orderBy: { order: "asc" } },
      _count: { select: { deals: true } },
    },
    orderBy: { createdAt: "desc" },
  });
}

export async function getPipelineById(id: string, orgId?: string) {
  return prisma.pipeline.findFirst({
    where: { id, ...(orgId ? { orgId } : {}) },
    include: {
      stages: { orderBy: { order: "asc" } },
      deals: {
        include: { contact: true, assignedTo: { select: { id: true, name: true, email: true } } },
      },
    },
  });
}

export async function updatePipeline(id: string, data: Partial<{ name: string; description: string; isDefault: boolean }>) {
  if (data.isDefault) {
    await prisma.pipeline.updateMany({ where: {}, data: { isDefault: false } });
  }
  return prisma.pipeline.update({
    where: { id },
    data,
    include: { stages: { orderBy: { order: "asc" } } },
  });
}

export async function deletePipeline(id: string) {
  return prisma.pipeline.delete({ where: { id } });
}

// ─── Stages ────────────────────────────────────────

export async function createStage(data: { name: string; pipelineId: string; order?: number; color?: string; kind?: string }) {
  const order = data.order ?? (await prisma.pipelineStage.count({ where: { pipelineId: data.pipelineId } }));
  const kind = data.kind || inferStageKind({ name: data.name });
  return prisma.pipelineStage.create({
    data: { name: data.name, pipelineId: data.pipelineId, order, color: data.color || "#3B82F6", kind },
    include: { pipeline: true },
  });
}

export async function updateStage(id: string, data: Partial<{ name: string; order: number; color: string; kind: string }>) {
  return prisma.pipelineStage.update({ where: { id }, data });
}

export async function deleteStage(id: string) {
  return prisma.pipelineStage.delete({ where: { id } });
}

// ─── Deals ─────────────────────────────────────────

export async function createDeal(data: {
  name: string;
  value?: number;
  currency?: string;
  contactId?: string;
  stageId: string;
  pipelineId: string;
  priority?: string;
  assignedToId?: string;
  expectedCloseDate?: string;
  source?: string;
  tags?: string[];
  notes?: string;
  orgId?: string;
}) {
  return prisma.deal.create({
    data: {
      name: data.name,
      value: data.value || 0,
      currency: data.currency || "PYG",
      contactId: data.contactId || null,
      stageId: data.stageId,
      pipelineId: data.pipelineId,
      priority: (data.priority as any) || "MEDIUM",
      assignedToId: data.assignedToId || null,
      expectedCloseDate: data.expectedCloseDate ? new Date(data.expectedCloseDate) : null,
      source: data.source || null,
      tags: data.tags || [],
      notes: data.notes || null,
      orgId: data.orgId || null,
    },
    include: {
      contact: true,
      assignedTo: { select: { id: true, name: true, email: true } },
      stage: true,
      pipeline: true,
    },
  });
}

export async function getDeals(filters?: { pipelineId?: string; stageId?: string; status?: string; assignedToId?: string }, orgId?: string) {
  const where: any = {};
  if (orgId) where.orgId = orgId;
  if (filters?.pipelineId) where.pipelineId = filters.pipelineId;
  if (filters?.stageId) where.stageId = filters.stageId;
  if (filters?.status) where.status = filters.status;
  if (filters?.assignedToId) where.assignedToId = filters.assignedToId;

  const deals = await prisma.deal.findMany({
    where,
    include: {
      contact: {
        include: {
          conversations: {
            select: {
              id: true,
              humanTakeover: true,
              contextVars: true,
              messages: {
                select: { direction: true, content: true, timestamp: true },
                orderBy: { timestamp: "desc" },
                take: 12,
              },
            },
            orderBy: { updatedAt: "desc" },
            take: 1,
          },
        },
      },
      assignedTo: { select: { id: true, name: true, email: true } },
      stage: true,
      pipeline: true,
    },
    orderBy: { createdAt: "desc" },
  });

  const dispatchCfg = orgId ? await getDispatchConfig(orgId).catch(() => null) : null;
  const dispatchStatus = dispatchCfg ? getDispatchWindowStatus(dispatchCfg) : undefined;

  return deals.map((deal) => {
    const conv = deal.contact?.conversations?.[0];
    const lowerTags = (deal.tags || []).map((t) => t.toLowerCase());
    const hasGps =
      deal.contact?.latitude !== null &&
      deal.contact?.latitude !== undefined;
    const isEncomienda =
      lowerTags.some((t) => /encomienda/i.test(t)) ||
      isEncomiendaText(`${deal.name || ""} ${deal.notes || ""} ${deal.contact?.address || ""} ${deal.contact?.locationName || ""}`);
    const orderTracking = detectHumanOrderFollowUpState({
      dealCreatedAt: deal.createdAt,
      dealUpdatedAt: deal.updatedAt,
      expectedCloseDate: deal.expectedCloseDate,
      status: deal.status,
      tags: deal.tags,
      hasGps,
      isEncomienda,
      humanTakeover: Boolean(conv?.humanTakeover),
      humanTakeoverAt: (conv?.contextVars as any)?.humanTakeoverAt || null,
      lastHumanReplyAt: (conv?.contextVars as any)?.lastHumanReplyAt || null,
      messages: conv?.messages || [],
      dispatchStatus,
    });

    return {
      ...deal,
      orderTracking,
      contact: deal.contact
        ? {
            ...deal.contact,
            conversations: conv ? [{ id: conv.id }] : [],
          }
        : null,
    };
  });
}

export async function getDealById(id: string, orgId?: string) {
  return prisma.deal.findFirst({
    where: { id, ...(orgId ? { orgId } : {}) },
    include: {
      contact: true,
      assignedTo: { select: { id: true, name: true, email: true } },
      stage: true,
      pipeline: true,
    },
  });
}

export async function updateDeal(id: string, data: Partial<{
  name: string; value: number; currency: string; contactId: string;
  stageId: string; pipelineId: string; status: string; priority: string;
  assignedToId: string; expectedCloseDate: string; source: string;
  tags: string[]; notes: string;
}>) {
  const updateData: any = { ...data };
  if (data.expectedCloseDate) updateData.expectedCloseDate = new Date(data.expectedCloseDate);
  if (data.stageId && !data.status) {
    const stage = await prisma.pipelineStage.findUnique({ where: { id: data.stageId } });
    if (stage) {
      const kind = inferStageKind(stage);
      updateData.status = kind === "won" ? "WON" : kind === "lost" ? "LOST" : "OPEN";
    }
  }
  return prisma.deal.update({
    where: { id },
    data: updateData,
    include: {
      contact: true,
      assignedTo: { select: { id: true, name: true, email: true } },
      stage: true,
      pipeline: true,
    },
  });
}

export async function moveDeal(dealId: string, stageId: string) {
  const stage = await prisma.pipelineStage.findUnique({ where: { id: stageId } });
  if (!stage) throw new Error("Etapa no encontrada");
  const kind = inferStageKind(stage);
  const status = kind === "won" ? "WON" : kind === "lost" ? "LOST" : "OPEN";

  return prisma.deal.update({
    where: { id: dealId },
    data: { stageId, status },
    include: {
      contact: true,
      assignedTo: { select: { id: true, name: true, email: true } },
      stage: true,
    },
  });
}

export type ConfirmedOrderStage =
  | "bot_confirmed"
  | "human_reconfirmed"
  | "in_transit"
  | "delivered"
  | "cancelled";

export const TAG_HUMAN_RECONFIRMED = "reconfirmado-humano";
export const TAG_IN_TRANSIT = "en-camino";
export const TAG_RESCHEDULED = "reprogramado";
export const TAG_UNDATED_DEFER = "otro-dia-sin-fecha";
export const TAG_MANUAL_REVIEW = "revision-manual";
export const TAG_REVIEW_ORDER = "revisar-pedido";
export const TAG_PAYMENT_RECEIVED = "pago-recibido";
export const DISPATCH_AT_PREFIX = "despachado-at:";

const PAYMENT_RECEIPT_RE =
  /\b(comprobante(?:\s+de\s+(?:pago|transferencia))?|transferencia\s+(?:realizada|exitosa|enviada|hecha)|monto\s+de\s+la\s+transaccion|ya\s+transferi|te\s+paso\s+el\s+comprobante|envio\s+comprobante|boleta\s+de\s+pago)\b/i;

export function isPaymentReceiptMessage(text?: string | null): boolean {
  const normalized = String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  return PAYMENT_RECEIPT_RE.test(normalized);
}

export function isDispatchAtTag(tag: string): boolean {
  return String(tag || "").toLowerCase().startsWith(DISPATCH_AT_PREFIX);
}

export function extractInTransitTimestamp(tags?: string[] | null): Date | null {
  if (!Array.isArray(tags)) return null;
  for (const tag of tags) {
    if (isDispatchAtTag(tag)) {
      const iso = tag.slice(DISPATCH_AT_PREFIX.length).trim();
      const parsed = new Date(iso);
      if (!Number.isNaN(parsed.getTime())) return parsed;
    }
  }
  return null;
}

export function stripDispatchTimestamp(tags: string[]): string[] {
  return (tags || []).filter((t) => !isDispatchAtTag(t));
}

export function withDispatchTimestamp(tags: string[], now = new Date()): string[] {
  return [...stripDispatchTimestamp(tags), `${DISPATCH_AT_PREFIX}${now.toISOString()}`];
}

export function getParaguayDateKey(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Asuncion",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const y = parts.find((p) => p.type === "year")?.value || "2026";
  const m = parts.find((p) => p.type === "month")?.value || "01";
  const d = parts.find((p) => p.type === "day")?.value || "01";
  return `${y}-${m}-${d}`;
}

function dateFromParaguayKey(dateKey: string): Date {
  // Mediodía en Paraguay (UTC-3) para evitar saltos de fecha por huso horario
  return new Date(`${dateKey}T15:00:00.000Z`);
}

function addDaysToDateKey(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

function getWeekdayFromDateKey(dateKey: string): number {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

const PY_FIXED_HOLIDAY_KEYS = new Set([
  "01-01", "03-01", "05-01", "05-14", "05-15", "06-12", "08-15", "09-29", "12-08", "12-25",
]);

export function computeNextDeliveryDate(
  isOpenForToday: boolean,
  now = new Date(),
  extraHolidays?: string[],
): Date {
  const envRaw = process.env.DELIVERY_HOLIDAYS || "";
  const holidaySet = new Set<string>(PY_FIXED_HOLIDAY_KEYS);
  for (const part of envRaw.split(/[,;\s]+/)) {
    const clean = part.trim();
    if (clean) holidaySet.add(clean);
  }
  for (const h of extraHolidays || []) {
    const clean = String(h || "").trim();
    if (clean) holidaySet.add(clean);
  }

  let key = getParaguayDateKey(now);
  if (!isOpenForToday) {
    key = addDaysToDateKey(key, 1);
  }
  for (let i = 0; i < 45; i++) {
    const mmDd = key.slice(5, 10);
    const isHoliday = holidaySet.has(mmDd) || holidaySet.has(key);
    if (getWeekdayFromDateKey(key) !== 0 && !isHoliday) break;
    key = addDaysToDateKey(key, 1);
  }
  return dateFromParaguayKey(key);
}

const WEEKDAY_MAP_ES: Record<string, number> = {
  domingo: 0,
  lunes: 1,
  martes: 2,
  miercoles: 3,
  jueves: 4,
  viernes: 5,
  sabado: 6,
};

const MONTH_MAP_ES: Record<string, number> = {
  enero: 1,
  febrero: 2,
  marzo: 3,
  abril: 4,
  mayo: 5,
  junio: 6,
  julio: 7,
  agosto: 8,
  septiembre: 9,
  setiembre: 9,
  octubre: 10,
  noviembre: 11,
  diciembre: 12,
};

export type RescheduleSignal =
  | { kind: "dated"; date: Date; dateKey: string }
  | { kind: "undated" };

function buildValidDateKey(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return null;
  }
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Detecta si el cliente (o una confirmación humana) reprograma la entrega para otro día.
 * Si hay fecha concreta ("para el jueves", "pasado mañana", "el 26/12") devuelve `dated`.
 * Si el cliente dice algo vago sin fecha ("otro día", "la semana que viene", "cuando cobre"),
 * devuelve `undated` para frenar el despacho y exigir una fecha real.
 */
export function parseRescheduleSignal(
  text: string,
  options?: { fromCustomer?: boolean; now?: Date },
): RescheduleSignal | null {
  const raw = String(text || "").trim();
  if (!raw) return null;
  const fromCustomer = options?.fromCustomer ?? true;
  const now = options?.now || new Date();
  const todayKey = getParaguayDateKey(now);
  const [todayY, todayM] = todayKey.split("-").map(Number);

  const normalized = raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

  // 1) "pasado mañana"
  if (/\bpasado\s+manana\b/.test(normalized)) {
    let key = addDaysToDateKey(todayKey, 2);
    if (getWeekdayFromDateKey(key) === 0) key = addDaysToDateKey(key, 1);
    return { kind: "dated", date: dateFromParaguayKey(key), dateKey: key };
  }

  // 2) Fecha explícita: "para el 26/12", "el 26 de diciembre", "para el 26"
  const explicitDateMonthMatch = normalized.match(
    /(?:para\s+(?:el\s+)?|recien\s+(?:el\s+)?|entreg\w*\s+(?:el\s+)?|mand\w*\s+(?:el\s+)?|pas\w*\s+(?:el\s+)?|el\s+)(\d{1,2})\s*(?:\/|-|\s+de\s+)(\d{1,2}|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\b/,
  );
  if (explicitDateMonthMatch) {
    const day = Number(explicitDateMonthMatch[1]);
    const monthToken = explicitDateMonthMatch[2];
    const month = /^\d+$/.test(monthToken) ? Number(monthToken) : MONTH_MAP_ES[monthToken];
    if (month) {
      let year = todayY;
      let candidate = buildValidDateKey(year, month, day);
      if (candidate && candidate < todayKey) {
        year += 1;
        candidate = buildValidDateKey(year, month, day);
      }
      if (candidate) {
        return { kind: "dated", date: dateFromParaguayKey(candidate), dateKey: candidate };
      }
    }
  }

  const explicitDayOnlyMatch = normalized.match(
    /(?:para\s+el|recien\s+el|entreg\w*\s+el|mand\w*\s+el)\s+(\d{1,2})\b(?!\s*(?:hs|hora|am|pm|gs|mil|unidad|frasco|filtro|cap))/,
  );
  if (explicitDayOnlyMatch) {
    const day = Number(explicitDayOnlyMatch[1]);
    let year = todayY;
    let month = todayM;
    let candidate = buildValidDateKey(year, month, day);
    if (!candidate || candidate <= todayKey) {
      month += 1;
      if (month > 12) {
        month = 1;
        year += 1;
      }
      candidate = buildValidDateKey(year, month, day);
    }
    if (candidate) {
      return { kind: "dated", date: dateFromParaguayKey(candidate), dateKey: candidate };
    }
  }

  // 3) Día de la semana explícito (próxima ocurrencia estrictamente posterior a hoy)
  const weekdayMatch = normalized.match(
    /(?:para\s+(?:el\s+)?|recien\s+(?:el\s+)?|entreg\w*\s+(?:el\s+)?|mand\w*\s+(?:el\s+)?|el\s+)(lunes|martes|miercoles|jueves|viernes|sabado)\b/,
  );
  if (weekdayMatch) {
    const targetDay = WEEKDAY_MAP_ES[weekdayMatch[1]];
    const currentDay = getWeekdayFromDateKey(todayKey);
    let delta = (targetDay - currentDay + 7) % 7;
    if (delta === 0) delta = 7;
    const key = addDaysToDateKey(todayKey, delta);
    return { kind: "dated", date: dateFromParaguayKey(key), dateKey: key };
  }

  // 4) "para mañana" / "recién mañana" (solo cuando lo dice el cliente)
  if (fromCustomer && /\b(?:para|recien)\s+manana\b/.test(normalized)) {
    let key = addDaysToDateKey(todayKey, 1);
    if (getWeekdayFromDateKey(key) === 0) key = addDaysToDateKey(key, 1);
    return { kind: "dated", date: dateFromParaguayKey(key), dateKey: key };
  }

  // 5) Postergación vaga sin fecha (solo cliente)
  if (
    fromCustomer &&
    /\b(otro\s+dia|despues\s+te\s+aviso|mas\s+adelante|la\s+proxima\s+semana|la\s+semana\s+que\s+viene|cuando\s+cobre|fin\s+de\s+mes|te\s+aviso\s+cuando|otro\s+momento)\b/.test(
      normalized,
    )
  ) {
    return { kind: "undated" };
  }

  return null;
}

export interface OrderTrackingInfo {
  humanContacted: boolean;
  autoStage: "human_reconfirmed" | "in_transit" | null;
  stateLabel:
    | "no_contact"
    | "awaiting_customer"
    | "auto_reconfirmed"
    | "auto_in_transit"
    | "manual";
  scheduledForTomorrow?: boolean;
}

const HUMAN_IN_TRANSIT_RE =
  /\b(en\s+camino|ya\s+sali[oó]|sali[oó]\s+el\s+delivery|sali[oó]\s+tu\s+pedido|va\s+en\s+camino|ya\s+despachamos|ya\s+enviamos\s+por\s+encomienda|motoboy\s+en\s+camino|chofer\s+en\s+camino)\b/i;

const HUMAN_RECONFIRMED_RE =
  /\b(pedido\s+confirmado|reconfirmad[oa]|coordinad[oa]|sale\s+hoy|te\s+enviamos\s+hoy|te\s+entregamos|llega\s+hoy|llega\s+ma[ñn]ana|te\s+llega\s+entre|agendad[oa]\s+para)\b/i;

const CUSTOMER_CONFIRM_RE =
  /\b(s[ií]|dale|ok|okay|okey|perfecto|listo|genial|confirmo|confirmado|te\s+espero|espero|pas[aá]\s+nom[aá]s|excelente|bueno|de\s+acuerdo|todo\s+bien|gracias)\b/i;

const CUSTOMER_REJECT_RE =
  /\b(cancelar|cancel[oó]|no\s+quiero|ya\s+no|no\s+puedo|otro\s+d[ií]a|la\s+pr[oó]xima|sin\s+efecto|no\s+voy\s+a\s+recibir)\b/i;

/**
 * Detecta automáticamente desde los mensajes posteriores al pedido si una humana
 * ya escribió, si está esperando respuesta del cliente, si se reconfirmó o si ya
 * salió en camino (sin depender de que toquen el botón manual).
 */
export function detectHumanOrderFollowUpState(params: {
  dealCreatedAt: Date;
  dealUpdatedAt?: Date;
  expectedCloseDate?: Date | string | null;
  status?: string | null;
  tags?: string[] | null;
  hasGps?: boolean;
  isEncomienda?: boolean;
  humanTakeover: boolean;
  humanTakeoverAt?: string | null;
  lastHumanReplyAt?: string | null;
  messages: Array<{ direction: string; content: string; timestamp: Date }>;
  dispatchStatus?: Pick<DispatchWindowStatus, "isOpenForToday" | "autoTransitMinutes"> &
    Partial<Pick<DispatchWindowStatus, "isWorkingDay" | "isCutoffPassed" | "cutoffMinutes" | "closedManuallyToday" | "closedAt">>;
  now?: Date;
}): OrderTrackingInfo {
  const now = params.now || new Date();
  const nowMs = now.getTime();
  const lowerTags = (params.tags || []).map((t) => t.toLowerCase());
  const todayKey = getParaguayDateKey(now);
  const expectedKey = params.expectedCloseDate
    ? getParaguayDateKey(new Date(params.expectedCloseDate))
    : null;
  const isFutureScheduled = Boolean(expectedKey && expectedKey > todayKey);

  const createdMs = new Date(params.dealCreatedAt).getTime();
  const takeoverMs = params.humanTakeoverAt ? new Date(params.humanTakeoverAt).getTime() : NaN;
  const lastHumanReplyMs = params.lastHumanReplyAt ? new Date(params.lastHumanReplyAt).getTime() : NaN;
  const hasHistoricalHumanReply = Number.isFinite(lastHumanReplyMs) && lastHumanReplyMs >= createdMs;
  const hasHumanTakeoverAfterOrder =
    params.humanTakeover && Number.isFinite(takeoverMs) && takeoverMs >= createdMs;

  // Pedidos reprogramados o diferidos sin fecha jamás se autopromueven a En Camino
  if (lowerTags.includes(TAG_RESCHEDULED) || lowerTags.includes(TAG_UNDATED_DEFER)) {
    return {
      humanContacted: Boolean(params.humanTakeover || hasHistoricalHumanReply || hasHumanTakeoverAfterOrder),
      autoStage: null,
      stateLabel: "manual",
      scheduledForTomorrow: false,
    };
  }

  const maybeAutoTransit = (base: OrderTrackingInfo): OrderTrackingInfo => {
    if (isFutureScheduled) {
      return { ...base, scheduledForTomorrow: true };
    }
    const ds = params.dispatchStatus;
    if (!ds) return base;

    // Antes de la hora de corte (despacho abierto): NUNCA pasar solo a En Camino por minutos.
    if (ds.isOpenForToday) {
      return base;
    }

    const createdDate = new Date(params.dealCreatedAt);
    const createdKey = getParaguayDateKey(createdDate);
    const createdClock = getParaguayClockNow(createdDate);
    const cutoffMinutes = typeof ds.cutoffMinutes === "number" ? ds.cutoffMinutes : 13 * 60;
    const closedAtMs = ds.closedAt ? new Date(ds.closedAt).getTime() : NaN;
    const createdAfterManualClose =
      Boolean(ds.closedManuallyToday) && Number.isFinite(closedAtMs) && createdDate.getTime() >= closedAtMs;
    const createdAfterCutoffToday =
      createdKey === todayKey && (createdAfterManualClose || createdClock.totalMinutes >= cutoffMinutes);

    if (createdAfterCutoffToday) {
      return { ...base, scheduledForTomorrow: true };
    }

    // Respaldo post-corte (Opción 2): si ya pasó la hora de corte de un día hábil
    // (sin cierre manual previo) y el pedido de hoy/anteriores tiene GPS, pasa a En Camino.
    if (
      ds.isWorkingDay !== false &&
      ds.isCutoffPassed === true &&
      !ds.closedManuallyToday &&
      params.hasGps !== false
    ) {
      return { humanContacted: true, autoStage: "in_transit", stateLabel: "auto_in_transit" };
    }

    return base;
  };

  if (
    params.status === "WON" ||
    params.status === "LOST" ||
    lowerTags.includes(TAG_IN_TRANSIT)
  ) {
    return { humanContacted: true, autoStage: null, stateLabel: "manual" };
  }

  if (lowerTags.includes(TAG_HUMAN_RECONFIRMED)) {
    return maybeAutoTransit({ humanContacted: true, autoStage: null, stateLabel: "manual" });
  }

  const afterOrder = [...(params.messages || [])]
    .filter((m) => new Date(m.timestamp).getTime() > createdMs)
    .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

  const humanStartMs = Number.isFinite(takeoverMs)
    ? Math.max(createdMs, takeoverMs - 5000)
    : createdMs;

  const humanOutbound = params.humanTakeover
    ? afterOrder.filter((m) => m.direction === "outbound" && new Date(m.timestamp).getTime() >= humanStartMs)
    : [];

  const humanContacted = hasHistoricalHumanReply || hasHumanTakeoverAfterOrder || humanOutbound.length > 0;

  // Respaldo optimista sin conflictos: si es delivery normal con GPS ya guardado y no fue
  // marcado manualmente para revisión/reprogramación, mostrarlo directo en "Listo para Despacho".
  const isBlockedFromAutoReady =
    Boolean(params.isEncomienda) ||
    lowerTags.some((t) => /encomienda|zona-alejada/i.test(t)) ||
    (params.hasGps !== true && lowerTags.some((t) => /falta[- ]?gps/i.test(t))) ||
    lowerTags.includes(TAG_MANUAL_REVIEW) ||
    lowerTags.includes(TAG_RESCHEDULED) ||
    lowerTags.includes(TAG_UNDATED_DEFER);
  if (params.hasGps === true && !isBlockedFromAutoReady) {
    return maybeAutoTransit({ humanContacted, autoStage: "human_reconfirmed", stateLabel: "auto_reconfirmed" });
  }

  if (!humanContacted) {
    return { humanContacted: false, autoStage: null, stateLabel: "no_contact" };
  }

  if (humanOutbound.some((m) => HUMAN_IN_TRANSIT_RE.test(m.content || ""))) {
    return { humanContacted: true, autoStage: "in_transit", stateLabel: "auto_in_transit" };
  }

  const reconfirmedMsg = humanOutbound.find((m) => HUMAN_RECONFIRMED_RE.test(m.content || ""));
  if (reconfirmedMsg) {
    return maybeAutoTransit({ humanContacted: true, autoStage: "human_reconfirmed", stateLabel: "auto_reconfirmed" });
  }

  const firstHumanMs =
    humanOutbound.length > 0
      ? new Date(humanOutbound[0].timestamp).getTime()
      : takeoverMs;
  const customerRepliesAfterHuman = Number.isFinite(firstHumanMs)
    ? afterOrder.filter((m) => m.direction === "inbound" && new Date(m.timestamp).getTime() > firstHumanMs)
    : [];

  const customerConfirmMsg = !customerRepliesAfterHuman.some((m) => CUSTOMER_REJECT_RE.test(m.content || ""))
    ? customerRepliesAfterHuman.find((m) => CUSTOMER_CONFIRM_RE.test(m.content || ""))
    : undefined;

  if (customerConfirmMsg) {
    return maybeAutoTransit({ humanContacted: true, autoStage: "human_reconfirmed", stateLabel: "auto_reconfirmed" });
  }

  return { humanContacted: true, autoStage: null, stateLabel: "awaiting_customer" };
}

/**
 * Calcula las etiquetas resultantes al mover un pedido confirmado entre etapas
 * de reconfirmación humana y entrega, preservando el resto de etiquetas (ej. falta-gps).
 */
export function applyConfirmedOrderStageTransition(
  currentTags: string[] | null | undefined,
  targetStage: ConfirmedOrderStage,
): string[] {
  const cleaned = (currentTags || []).filter((t) => {
    const lower = t.toLowerCase();
    return (
      lower !== TAG_HUMAN_RECONFIRMED &&
      lower !== TAG_IN_TRANSIT &&
      lower !== TAG_RESCHEDULED &&
      lower !== TAG_UNDATED_DEFER &&
      lower !== TAG_MANUAL_REVIEW &&
      (targetStage === "bot_confirmed" || lower !== TAG_REVIEW_ORDER) &&
      !isDispatchAtTag(t)
    );
  });
  if (targetStage === "human_reconfirmed") {
    return [...cleaned, TAG_HUMAN_RECONFIRMED];
  }
  if (targetStage === "in_transit") {
    return [...cleaned, TAG_HUMAN_RECONFIRMED, TAG_IN_TRANSIT];
  }
  if (targetStage === "delivered") {
    return [...cleaned, TAG_HUMAN_RECONFIRMED];
  }
  // bot_confirmed o cancelled: sin marcas de reconfirmado/en-camino
  return cleaned;
}

export async function updateDealOrderStage(
  dealId: string,
  targetStage: ConfirmedOrderStage | "curious",
  orgId?: string,
) {
  const existing = await prisma.deal.findFirst({
    where: { id: dealId, ...(orgId ? { orgId } : {}) },
    include: {
      pipeline: { include: { stages: { orderBy: { order: "asc" } } } },
    },
  });
  if (!existing) throw new Error("Pedido no encontrado");

  const stages = existing.pipeline?.stages || [];

  if (targetStage === "curious") {
    const cleaned = (existing.tags || []).filter((t) => {
      const l = t.toLowerCase();
      return (
        l !== TAG_HUMAN_RECONFIRMED &&
        l !== TAG_IN_TRANSIT &&
        l !== TAG_MANUAL_REVIEW &&
        l !== TAG_REVIEW_ORDER &&
        !/^falta[- ]?gps$/i.test(l) &&
        !l.startsWith(DISPATCH_AT_PREFIX)
      );
    });
    const nextTags = cleaned.some((t) => t.toLowerCase() === "curioso")
      ? cleaned
      : [...cleaned, "curioso"];
    const lostStage = stages.find((s) => inferStageKind(s) === "lost");
    const updated = await prisma.deal.update({
      where: { id: existing.id },
      data: {
        tags: nextTags,
        stageId: lostStage ? lostStage.id : existing.stageId,
        status: "LOST",
      },
      include: {
        contact: {
          select: {
            id: true,
            name: true,
            phone: true,
            latitude: true,
            longitude: true,
            address: true,
            locationName: true,
            conversations: {
              select: { id: true, status: true, humanTakeover: true },
              orderBy: { updatedAt: "desc" },
              take: 1,
            },
          },
        },
        stage: true,
      },
    });

    if (existing.contactId) {
      try {
        const curiousTag = await prisma.tag.upsert({
          where: { name: "Curioso" },
          create: { name: "Curioso", color: "#06B6D4" },
          update: {},
        });
        await prisma.contactTags.upsert({
          where: { contactId_tagId: { contactId: existing.contactId, tagId: curiousTag.id } },
          create: { contactId: existing.contactId, tagId: curiousTag.id },
          update: {},
        });
        await prisma.contactTags
          .deleteMany({
            where: {
              contactId: existing.contactId,
              tag: {
                name: {
                  in: [
                    "Atender humano",
                    "Cliente desatendido",
                    "Revisar pedido",
                    "Pedido confirmado",
                    "Falta GPS",
                  ],
                },
              },
            },
          })
          .catch(() => {});
        const latestConv = await prisma.conversation.findFirst({
          where: { contactId: existing.contactId },
          orderBy: { updatedAt: "desc" },
          select: { id: true },
        });
        if (latestConv) {
          await prisma.conversation.update({
            where: { id: latestConv.id },
            data: { status: "active", humanTakeover: false },
          });
          getIo().emit("conversation:updated", {
            id: latestConv.id,
            status: "active",
            humanTakeover: false,
            contactId: existing.contactId,
          });
        }
      } catch {}
    }

    try {
      getIo().emit("deal:updated", { contactId: existing.contactId, dealId: updated.id });
    } catch {}
    return updated;
  }

  let nextTags = applyConfirmedOrderStageTransition(existing.tags, targetStage);
  let nextExpectedCloseDate: Date | null | undefined = undefined;

  if (targetStage === "in_transit") {
    nextTags = withDispatchTimestamp(nextTags, new Date());
  } else if (targetStage === "bot_confirmed") {
    if (!nextTags.some((t) => t.toLowerCase() === TAG_MANUAL_REVIEW)) {
      nextTags = [...nextTags, TAG_MANUAL_REVIEW];
    }
  } else if (targetStage === "human_reconfirmed") {
    const effectiveOrgId = orgId || existing.orgId || "";
    const { expandVacationHolidayDates, getHandoffPolicyConfig } = await import("./ai.service");
    const [dispatchCfg, handoffPolicy] = await Promise.all([
      effectiveOrgId ? getDispatchConfig(effectiveOrgId).catch(() => null) : Promise.resolve(null),
      effectiveOrgId ? getHandoffPolicyConfig(effectiveOrgId).catch(() => null) : Promise.resolve(null),
    ]);
    const vacHolidays = handoffPolicy ? expandVacationHolidayDates(handoffPolicy) : [];
    const isOpenForToday = dispatchCfg ? getDispatchWindowStatus(dispatchCfg, new Date(), vacHolidays).isOpenForToday : true;
    nextExpectedCloseDate = computeNextDeliveryDate(isOpenForToday, new Date(), vacHolidays);
  }

  let nextStageId = existing.stageId;
  let nextStatus: "OPEN" | "WON" | "LOST" = existing.status as any;

  if (targetStage === "delivered") {
    const wonStage = stages.find((s) => inferStageKind(s) === "won");
    if (wonStage) nextStageId = wonStage.id;
    nextStatus = "WON";
  } else if (targetStage === "cancelled") {
    const lostStage = stages.find((s) => inferStageKind(s) === "lost");
    if (lostStage) nextStageId = lostStage.id;
    nextStatus = "LOST";
  } else {
    nextStatus = "OPEN";
    const currentStage = stages.find((s) => s.id === existing.stageId);
    if (!currentStage || inferStageKind(currentStage) !== "open") {
      const openStages = stages.filter((s) => inferStageKind(s) === "open");
      const deliveryStage =
        openStages.find((s) => /entregar|pedido|confirmad/i.test(s.name)) ||
        openStages[openStages.length - 1];
      if (deliveryStage) nextStageId = deliveryStage.id;
    }
  }

  return prisma.deal.update({
    where: { id: existing.id },
    data: {
      tags: nextTags,
      stageId: nextStageId,
      status: nextStatus,
      ...(nextExpectedCloseDate !== undefined ? { expectedCloseDate: nextExpectedCloseDate } : {}),
    },
    include: {
      contact: {
        include: {
          conversations: {
            select: { id: true },
            orderBy: { updatedAt: "desc" },
            take: 1,
          },
        },
      },
      assignedTo: { select: { id: true, name: true, email: true } },
      stage: true,
      pipeline: true,
    },
  });
}

export async function rescheduleDeal(dealId: string, dateStr: string, orgId?: string) {
  const cleanDate = String(dateStr || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    throw new Error("Debés elegir una fecha concreta para reprogramar el pedido.");
  }
  const [y, m, d] = cleanDate.split("-").map(Number);
  const validKey = buildValidDateKey(y, m, d);
  if (!validKey) {
    throw new Error("Debés elegir una fecha concreta válida para reprogramar el pedido.");
  }

  const existing = await prisma.deal.findFirst({
    where: { id: dealId, ...(orgId ? { orgId } : {}) },
    include: {
      pipeline: { include: { stages: { orderBy: { order: "asc" } } } },
    },
  });
  if (!existing) throw new Error("Pedido no encontrado");

  const cleanedTags = (existing.tags || []).filter((t) => {
    const lower = t.toLowerCase();
    return (
      lower !== TAG_HUMAN_RECONFIRMED &&
      lower !== TAG_IN_TRANSIT &&
      lower !== TAG_RESCHEDULED &&
      lower !== TAG_UNDATED_DEFER &&
      !isDispatchAtTag(t)
    );
  });
  const nextTags = [...cleanedTags, TAG_RESCHEDULED];
  const targetDate = dateFromParaguayKey(validKey);

  const stages = existing.pipeline?.stages || [];
  let nextStageId = existing.stageId;
  const currentStage = stages.find((s) => s.id === existing.stageId);
  if (!currentStage || inferStageKind(currentStage) !== "open") {
    const openStages = stages.filter((s) => inferStageKind(s) === "open");
    const deliveryStage =
      openStages.find((s) => /entregar|pedido|confirmad/i.test(s.name)) ||
      openStages[openStages.length - 1];
    if (deliveryStage) nextStageId = deliveryStage.id;
  }

  return prisma.deal.update({
    where: { id: existing.id },
    data: {
      status: "OPEN",
      stageId: nextStageId,
      expectedCloseDate: targetDate,
      tags: nextTags,
    },
    include: {
      contact: {
        include: {
          conversations: {
            select: { id: true },
            orderBy: { updatedAt: "desc" },
            take: 1,
          },
        },
      },
      assignedTo: { select: { id: true, name: true, email: true } },
      stage: true,
      pipeline: true,
    },
  });
}

async function ensureDefaultPipelineWithStages(orgId?: string | null) {
  let pipeline = await prisma.pipeline.findFirst({
    where: orgId ? { orgId } : undefined,
    orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
    include: { stages: { orderBy: { order: "asc" } } },
  });
  if (!pipeline && orgId) {
    pipeline = await prisma.pipeline.findFirst({
      orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
      include: { stages: { orderBy: { order: "asc" } } },
    });
  }
  if (pipeline && pipeline.stages.length > 0) return pipeline;

  if (!pipeline) {
    pipeline = await prisma.pipeline.create({
      data: {
        name: "Ventas WhatsApp",
        description: "Pipeline de ventas por WhatsApp",
        isDefault: true,
        orgId: orgId || null,
      },
      include: { stages: true },
    });
  }

  await prisma.pipelineStage.createMany({
    data: [
      { name: "Nuevo Contacto", pipelineId: pipeline.id, order: 0, color: "#3B82F6", kind: "open" },
      { name: "Calificacion", pipelineId: pipeline.id, order: 1, color: "#8B5CF6", kind: "open" },
      { name: "Propuesta", pipelineId: pipeline.id, order: 2, color: "#F59E0B", kind: "open" },
      { name: "Pedido por Entregar", pipelineId: pipeline.id, order: 3, color: "#EC4899", kind: "open" },
      { name: "Cerrado Ganado", pipelineId: pipeline.id, order: 4, color: "#10B981", kind: "won" },
      { name: "Cerrado Perdido", pipelineId: pipeline.id, order: 5, color: "#6B7280", kind: "lost" },
    ],
  });

  return prisma.pipeline.findUniqueOrThrow({
    where: { id: pipeline.id },
    include: { stages: { orderBy: { order: "asc" } } },
  });
}

export async function createOrUpdateOrderDealForContact(params: {
  contactId: string;
  contactName?: string | null;
  contactPhone?: string;
  orgId?: string | null;
  summary: string;
  value: number;
  city?: string;
  extraTags?: string[];
  notePrefix?: string;
  hasGps?: boolean;
  reschedule?: RescheduleSignal | null;
  dispatchOpenForToday?: boolean;
}) {
  const pipeline = await ensureDefaultPipelineWithStages(params.orgId);
  const openStages = pipeline.stages.filter((s) => inferStageKind(s) === "open");
  const targetStage =
    openStages.find((s) => /pedido\s*nuevo|pedido|entreg/i.test(s.name)) ||
    openStages.find((s) => /\bnuevo\b/i.test(s.name)) ||
    openStages.find((s) => /negociac|propuesta/i.test(s.name)) ||
    openStages[0] ||
    pipeline.stages[0];

  const dealTitle = params.summary.trim() || `Pedido WhatsApp — ${params.contactName || params.contactPhone || "Cliente"}`;
  let resolvedCity = params.city?.trim() || "";
  if (!resolvedCity) {
    try {
      const inferredMeta = await resolveInferredOrderForContact(params.contactId, dealTitle);
      const contactInfo = await prisma.contact.findUnique({
        where: { id: params.contactId },
        select: { name: true, address: true, locationName: true, latitude: true, longitude: true },
      });
      const enriched = await enrichContactAndCityForDeal({
        contactId: params.contactId,
        currentName: contactInfo?.name || params.contactName,
        address: contactInfo?.address,
        locationName: contactInfo?.locationName,
        latitude: contactInfo?.latitude,
        longitude: contactInfo?.longitude,
        inferredCity: inferredMeta.city,
        inferredCustomerName: inferredMeta.customerName,
        allowReverseGeocode: true,
      });
      if (enriched.city) resolvedCity = enriched.city;
    } catch {}
  }
  const prefix = params.notePrefix?.trim() || "Pedido detectado por IA";
  const noteText = `${prefix}${resolvedCity ? ` (${resolvedCity})` : ""}: ${params.summary}`;
  const incomingTags = params.extraTags || [];
  const isEncomienda = incomingTags.some((t) => /encomienda/i.test(t));
  const isGrouped = incomingTags.some((t) => /zona-alejada/i.test(t));
  const isMissingGps = incomingTags.some((t) => /falta[- ]?gps/i.test(t));
  const readyForDispatch =
    !isEncomienda &&
    !isGrouped &&
    !isMissingGps &&
    params.hasGps === true &&
    !params.reschedule;

  const autoTags: string[] = [];
  let expectedCloseDate: Date | null | undefined = undefined;
  if (params.reschedule?.kind === "dated") {
    autoTags.push(TAG_RESCHEDULED);
    expectedCloseDate = params.reschedule.date;
  } else if (params.reschedule?.kind === "undated") {
    autoTags.push(TAG_UNDATED_DEFER);
    expectedCloseDate = null;
  } else if (readyForDispatch) {
    autoTags.push(TAG_HUMAN_RECONFIRMED);
    const { expandVacationHolidayDates, getHandoffPolicyConfig } = await import("./ai.service");
    const handoffPolicy = params.orgId ? await getHandoffPolicyConfig(params.orgId).catch(() => null) : null;
    const vacHolidays = handoffPolicy ? expandVacationHolidayDates(handoffPolicy) : [];
    expectedCloseDate = computeNextDeliveryDate(params.dispatchOpenForToday ?? true, new Date(), vacHolidays);
  }

  const baseTags = Array.from(
    new Set(["pedido-bot", ...(resolvedCity ? [resolvedCity] : []), ...incomingTags, ...autoTags]),
  );

  const twelveHoursAgo = new Date(Date.now() - 12 * 60 * 60 * 1000);
  const recentOpenDeal = await prisma.deal.findFirst({
    where: {
      contactId: params.contactId,
      status: "OPEN",
      createdAt: { gte: twelveHoursAgo },
    },
    include: { contact: true, stage: true },
    orderBy: { createdAt: "desc" },
  });

  if (recentOpenDeal) {
    const recentHasCoords =
      recentOpenDeal.contact?.latitude !== null && recentOpenDeal.contact?.latitude !== undefined;
    const recentAlreadyConfirmed = !(recentOpenDeal.tags || []).some((t) => /falta[- ]?gps/i.test(t));
    if (isMissingGps && (recentHasCoords || recentAlreadyConfirmed)) {
      return { deal: recentOpenDeal, created: false };
    }

    let mergedTags = incomingTags.length
      ? Array.from(new Set([...(recentOpenDeal.tags || []), ...incomingTags]))
      : (recentOpenDeal.tags || []).filter((t) => !/falta[- ]?gps/i.test(t));

    if (params.reschedule?.kind === "dated") {
      mergedTags = mergedTags.filter((t) => {
        const lower = t.toLowerCase();
        return (
          lower !== TAG_HUMAN_RECONFIRMED &&
          lower !== TAG_IN_TRANSIT &&
          lower !== TAG_UNDATED_DEFER &&
          !isDispatchAtTag(t)
        );
      });
      if (!mergedTags.some((t) => t.toLowerCase() === TAG_RESCHEDULED)) {
        mergedTags.push(TAG_RESCHEDULED);
      }
    } else if (params.reschedule?.kind === "undated") {
      mergedTags = mergedTags.filter((t) => {
        const lower = t.toLowerCase();
        return lower !== TAG_HUMAN_RECONFIRMED && lower !== TAG_IN_TRANSIT && !isDispatchAtTag(t);
      });
      if (!mergedTags.some((t) => t.toLowerCase() === TAG_UNDATED_DEFER)) {
        mergedTags.push(TAG_UNDATED_DEFER);
      }
    } else if (readyForDispatch) {
      mergedTags = mergedTags.filter(
        (t) => t.toLowerCase() !== TAG_RESCHEDULED && t.toLowerCase() !== TAG_UNDATED_DEFER,
      );
      if (!mergedTags.some((t) => t.toLowerCase() === TAG_HUMAN_RECONFIRMED)) {
        mergedTags.push(TAG_HUMAN_RECONFIRMED);
      }
    }

    const deal = await prisma.deal.update({
      where: { id: recentOpenDeal.id },
      data: {
        name: dealTitle,
        ...(params.value > 0 ? { value: params.value } : {}),
        currency: recentOpenDeal.currency || "PYG",
        tags: mergedTags,
        notes: noteText,
        ...(expectedCloseDate !== undefined ? { expectedCloseDate } : {}),
      },
      include: { contact: true, stage: true },
    });
    return { deal, created: false };
  }

  const deal = await prisma.deal.create({
    data: {
      orgId: params.orgId || null,
      name: dealTitle,
      value: params.value > 0 ? params.value : 0,
      currency: "PYG",
      contactId: params.contactId,
      stageId: targetStage.id,
      pipelineId: pipeline.id,
      status: "OPEN",
      priority: "HIGH",
      source: "whatsapp_bot",
      tags: baseTags,
      notes: noteText,
      ...(expectedCloseDate !== undefined ? { expectedCloseDate } : {}),
    },
    include: { contact: true, stage: true },
  });

  addScoreByCondition(deal.orgId || "", params.contactId, "DEAL_CREATED", `Pedido IA: ${deal.name}`).catch(() => {});
  return { deal, created: true };
}

/**
 * Promueve automáticamente a "Listo para Despacho" (reconfirmado-humano) los pedidos
 * abiertos de delivery cuando llega el GPS (o se asigna la etiqueta GPS recibido),
 * respetando cualquier señal previa de reprogramación ("para otro día").
 */
export async function promoteGpsReceivedDealsForContact(
  contactId: string,
  orgId?: string | null,
): Promise<number> {
  const openDeals = await prisma.deal.findMany({
    where: { contactId, status: "OPEN" },
    select: {
      id: true,
      orgId: true,
      name: true,
      notes: true,
      tags: true,
      createdAt: true,
      expectedCloseDate: true,
    },
  });
  if (!openDeals.length) return 0;

  const latestConv = await prisma.conversation
    .findFirst({
      where: { contactId },
      orderBy: { updatedAt: "desc" },
      select: {
        messages: {
          where: { direction: "inbound" },
          orderBy: { timestamp: "desc" },
          take: 12,
          select: { content: true, timestamp: true },
        },
      },
    })
    .catch(() => null);

  const inboundMessages = latestConv?.messages || [];
  const effectiveOrgId = orgId || openDeals[0].orgId || "";
  const dispatchCfg = effectiveOrgId ? await getDispatchConfig(effectiveOrgId).catch(() => null) : null;
  const isOpenForToday = dispatchCfg ? getDispatchWindowStatus(dispatchCfg).isOpenForToday : true;
  const todayKey = getParaguayDateKey(new Date());

  let updatedCount = 0;
  for (const deal of openDeals) {
    const prevTags = deal.tags || [];
    let nextTags = prevTags.filter((t) => !/falta[- ]?gps/i.test(t));
    const lower = nextTags.map((t) => t.toLowerCase());
    const isEncomienda = lower.some((t) => /encomienda/i.test(t));
    const isGrouped = lower.some((t) => /zona-alejada/i.test(t));
    const alreadyInTransit = lower.includes(TAG_IN_TRANSIT);

    let signal: RescheduleSignal | null = null;
    for (const msg of inboundMessages) {
      if (new Date(msg.timestamp).getTime() >= deal.createdAt.getTime() - 60_000) {
        const s = parseRescheduleSignal(msg.content, { fromCustomer: true });
        if (s) {
          signal = s;
          break;
        }
      }
    }

    let nextExpectedCloseDate: Date | null | undefined = undefined;
    if (signal?.kind === "dated" && !alreadyInTransit) {
      nextTags = nextTags.filter((t) => {
        const l = t.toLowerCase();
        return l !== TAG_HUMAN_RECONFIRMED && l !== TAG_UNDATED_DEFER && !isDispatchAtTag(t);
      });
      if (!nextTags.some((t) => t.toLowerCase() === TAG_RESCHEDULED)) {
        nextTags.push(TAG_RESCHEDULED);
      }
      nextExpectedCloseDate = signal.date;
    } else if (signal?.kind === "undated" && !alreadyInTransit) {
      nextTags = nextTags.filter(
        (t) => t.toLowerCase() !== TAG_HUMAN_RECONFIRMED && !isDispatchAtTag(t),
      );
      if (!nextTags.some((t) => t.toLowerCase() === TAG_UNDATED_DEFER)) {
        nextTags.push(TAG_UNDATED_DEFER);
      }
      nextExpectedCloseDate = null;
    } else if (
      !isEncomienda &&
      !isGrouped &&
      !alreadyInTransit &&
      !lower.includes(TAG_RESCHEDULED) &&
      !lower.includes(TAG_UNDATED_DEFER)
    ) {
      if (!nextTags.some((t) => t.toLowerCase() === TAG_HUMAN_RECONFIRMED)) {
        nextTags.push(TAG_HUMAN_RECONFIRMED);
      }
      const existingKey = deal.expectedCloseDate ? getParaguayDateKey(deal.expectedCloseDate) : null;
      if (!existingKey || existingKey <= todayKey) {
        const { expandVacationHolidayDates, getHandoffPolicyConfig } = await import("./ai.service");
        const handoffPolicy = deal.orgId ? await getHandoffPolicyConfig(deal.orgId).catch(() => null) : null;
        const vacHolidays = handoffPolicy ? expandVacationHolidayDates(handoffPolicy) : [];
        nextExpectedCloseDate = computeNextDeliveryDate(isOpenForToday, new Date(), vacHolidays);
      }
    }

    const tagsChanged =
      nextTags.length !== prevTags.length || nextTags.some((t, i) => t !== prevTags[i]);
    if (tagsChanged || nextExpectedCloseDate !== undefined) {
      await prisma.deal.update({
        where: { id: deal.id },
        data: {
          tags: nextTags,
          ...(nextExpectedCloseDate !== undefined ? { expectedCloseDate: nextExpectedCloseDate } : {}),
        },
      });
      updatedCount += 1;
      try {
        getIo().emit("deal:updated", { contactId, dealId: deal.id });
      } catch {}
    }
  }
  return updatedCount;
}

/**
 * Si un cliente con pedido abierto (aún no en camino) escribe una fecha futura o
 * pide dejarlo para otro día, actualiza el pedido automáticamente para frenar despacho/auto-ganado.
 */
export async function applyInboundRescheduleToOpenDeals(
  contactId: string,
  text: string,
  now = new Date(),
): Promise<number> {
  const signal = parseRescheduleSignal(text, { fromCustomer: true, now });
  if (!signal) return 0;

  const openDeals = await prisma.deal.findMany({
    where: { contactId, status: "OPEN" },
    select: { id: true, tags: true },
  });
  let updated = 0;
  for (const deal of openDeals) {
    const prevTags = deal.tags || [];
    const lower = prevTags.map((t) => t.toLowerCase());
    if (lower.includes(TAG_IN_TRANSIT)) continue;

    let nextTags = prevTags.filter((t) => {
      const l = t.toLowerCase();
      return l !== TAG_HUMAN_RECONFIRMED && !isDispatchAtTag(t);
    });
    if (signal.kind === "dated") {
      nextTags = nextTags.filter((t) => t.toLowerCase() !== TAG_UNDATED_DEFER);
      if (!nextTags.some((t) => t.toLowerCase() === TAG_RESCHEDULED)) {
        nextTags.push(TAG_RESCHEDULED);
      }
      await prisma.deal.update({
        where: { id: deal.id },
        data: { tags: nextTags, expectedCloseDate: signal.date },
      });
    } else {
      nextTags = nextTags.filter((t) => t.toLowerCase() !== TAG_RESCHEDULED);
      if (!nextTags.some((t) => t.toLowerCase() === TAG_UNDATED_DEFER)) {
        nextTags.push(TAG_UNDATED_DEFER);
      }
      await prisma.deal.update({
        where: { id: deal.id },
        data: { tags: nextTags, expectedCloseDate: null },
      });
    }
    updated += 1;
    try {
      getIo().emit("deal:updated", { contactId, dealId: deal.id });
    } catch {}
  }
  return updated;
}

/**
 * Si una vendedora escribe desde el CRM "ya salió el delivery / en camino",
 * persiste `en-camino` y `despachado-at:<ISO>` en los pedidos abiertos del cliente.
 */
export async function markOpenDealInTransitFromHumanMessage(
  contactId: string,
  text: string,
  now = new Date(),
): Promise<number> {
  if (!HUMAN_IN_TRANSIT_RE.test(String(text || ""))) return 0;
  const openDeals = await prisma.deal.findMany({
    where: { contactId, status: "OPEN" },
    select: { id: true, tags: true },
  });
  let updated = 0;
  for (const deal of openDeals) {
    const prevTags = deal.tags || [];
    const lower = prevTags.map((t) => t.toLowerCase());
    if (lower.includes(TAG_IN_TRANSIT)) continue;

    let nextTags = prevTags.filter(
      (t) => t.toLowerCase() !== TAG_RESCHEDULED && t.toLowerCase() !== TAG_UNDATED_DEFER,
    );
    if (!nextTags.some((t) => t.toLowerCase() === TAG_HUMAN_RECONFIRMED)) {
      nextTags.push(TAG_HUMAN_RECONFIRMED);
    }
    nextTags.push(TAG_IN_TRANSIT);
    nextTags = withDispatchTimestamp(nextTags, now);

    await prisma.deal.update({
      where: { id: deal.id },
      data: { tags: nextTags },
    });
    updated += 1;
    try {
      getIo().emit("deal:updated", { contactId, dealId: deal.id });
    } catch {}
  }
  return updated;
}

/**
 * Detecta comprobantes de transferencia enviados por el cliente y marca `pago-recibido`
 * en los pedidos abiertos; si es delivery con GPS y no está en revisión/reprogramado,
 * también lo asegura en "Listo para Despacho".
 */
export async function applyInboundPaymentReceiptToOpenDeals(
  contactId: string,
  text: string,
  _orgId?: string | null,
): Promise<number> {
  if (!isPaymentReceiptMessage(text)) return 0;

  const openDeals = await prisma.deal.findMany({
    where: { contactId, status: "OPEN" },
    select: {
      id: true,
      name: true,
      notes: true,
      tags: true,
      contact: { select: { latitude: true, address: true, locationName: true } },
    },
  });
  let updated = 0;
  for (const deal of openDeals) {
    const prevTags = deal.tags || [];
    const lower = prevTags.map((t) => t.toLowerCase());
    const nextTags = [...prevTags];

    let changed = false;
    if (!lower.includes(TAG_PAYMENT_RECEIVED)) {
      nextTags.push(TAG_PAYMENT_RECEIVED);
      changed = true;
    }

    const hasGps = deal.contact?.latitude !== null && deal.contact?.latitude !== undefined;
    if (hasGps && nextTags.some((t) => /falta[- ]?gps/i.test(t))) {
      const cleaned = nextTags.filter((t) => !/falta[- ]?gps/i.test(t));
      nextTags.length = 0;
      nextTags.push(...cleaned);
      changed = true;
    }
    const isEncomienda =
      lower.some((t) => /encomienda/i.test(t)) ||
      isEncomiendaText(`${deal.name || ""} ${deal.notes || ""} ${deal.contact?.address || ""} ${deal.contact?.locationName || ""}`);
    const blocked =
      isEncomienda ||
      lower.some((t) => /zona-alejada/i.test(t)) ||
      lower.includes(TAG_RESCHEDULED) ||
      lower.includes(TAG_UNDATED_DEFER) ||
      lower.includes(TAG_MANUAL_REVIEW) ||
      lower.includes(TAG_IN_TRANSIT);

    if (hasGps && !blocked && !lower.includes(TAG_HUMAN_RECONFIRMED)) {
      nextTags.push(TAG_HUMAN_RECONFIRMED);
      changed = true;
    }

    if (changed) {
      await prisma.deal.update({ where: { id: deal.id }, data: { tags: nextTags } });
      updated += 1;
      try {
        getIo().emit("deal:updated", { contactId, dealId: deal.id });
      } catch {}
    }
  }
  return updated;
}

export interface InferredChatOrder {
  value: number;
  qty?: number;
  productName?: string;
  city?: string;
  customerName?: string;
  source: "summary" | "chat_price" | "promo_qty" | "promo_default_1x" | "none";
}

function combineMessageContent(msg: { content?: string | null; transcription?: string | null }): string {
  const raw = String(msg.content || "").trim();
  const trans = String(msg.transcription || "").trim();
  const isBarePlaceholder = /^\[(?:audio|voice|image|imagen|video|sticker|documento|reacci[oó]n)\]$/i.test(raw);
  if (trans && (!raw || isBarePlaceholder)) return trans;
  if (trans && raw && !raw.includes(trans)) return `${raw}\n${trans}`;
  return raw;
}

export function extractCityFromChat(
  messages: Array<{ direction: string; content: string; transcription?: string | null }>,
): string | undefined {
  const reversed = [...messages].reverse();

  // 1) Línea estructurada "• Ciudad: ..." en resúmenes del bot/vendedora
  for (const msg of reversed) {
    const content = combineMessageContent(msg);
    if (!content) continue;
    const m = content.match(/^[•*\-\s]*\*?\s*Ciudad\s*:?\s*\*?\s*(.+)$/im);
    if (!m?.[1]) continue;
    const cleaned = m[1]
      .replace(/\*/g, "")
      .replace(/\([^)]*\)/g, "")
      .replace(/[.,;]+$/g, "")
      .trim();
    if (!cleaned) continue;
    const known = detectParaguayCityLabel(cleaned);
    if (known) return known;
    if (cleaned.length >= 3 && cleaned.length <= 40 && !/^(?:a\s+confirmar|sin\s+definir|pendiente)$/i.test(cleaned)) {
      return cleaned;
    }
  }

  // 2) Ciudad mencionada en mensajes entrantes del cliente (ignora boilerplate de promos)
  for (const msg of reversed) {
    if (msg.direction !== "inbound") continue;
    const content = combineMessageContent(msg);
    if (!content) continue;
    if (/delivery\s+gratis\s+en\s+asunci[oó]n/i.test(content)) continue;
    const hit = detectParaguayCityLabel(content);
    if (hit) return hit;
  }

  return undefined;
}

export function extractCustomerNameFromChat(
  messages: Array<{ direction: string; content: string; transcription?: string | null }>,
  options?: { currentName?: string | null },
): string | undefined {
  const reversed = [...messages].reverse();
  const allowSingleWord = isGenericOrEmojiContactName(options?.currentName);

  // 1) Línea estructurada "• Nombre: ..." en resúmenes del bot/vendedora
  for (const msg of reversed) {
    const content = combineMessageContent(msg);
    if (!content) continue;
    const m = content.match(/^[•*\-\s]*\*?\s*Nombre(?:\s+y\s+apellido)?\s*:?\s*\*?\s*(.+)$/im);
    if (!m?.[1]) continue;
    const cleaned = m[1]
      .replace(/\*/g, "")
      .replace(/[.,;]+$/g, "")
      .trim();
    if (cleaned && cleaned.length <= 60 && !isGenericOrEmojiContactName(cleaned)) {
      return cleaned;
    }
  }

  // 2) Respuesta entrante del cliente tras pregunta de nombre (revisa últimos 6 mensajes previos, incluyendo audios transcriptos)
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg.direction !== "inbound") continue;
    const content = combineMessageContent(msg);
    if (!content) continue;
    const prevHistory = messages
      .slice(Math.max(0, i - 6), i)
      .map((m) => ({
        role: (m.direction === "inbound" ? "user" : "assistant") as "user" | "assistant",
        content: combineMessageContent(m),
      }));
    const extracted = extractCustomerNameFromMessage(content, prevHistory, { allowSingleWord });
    if (extracted && !isGenericOrEmojiContactName(extracted)) {
      return extracted;
    }
  }

  return undefined;
}

function parseGsAmountLoose(raw: string): number | null {
  const cleaned = String(raw || "").trim().toLowerCase();
  if (!cleaned) return null;
  const milMatch = cleaned.match(/^(\d{2,4})\s*(?:mil|k)$/);
  if (milMatch) {
    const val = Number(milMatch[1]) * 1000;
    return val >= 15_000 && val <= 5_000_000 ? val : null;
  }
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(cleaned)) {
    const val = Number(cleaned.replace(/[.,]/g, ""));
    return val >= 15_000 && val <= 5_000_000 ? val : null;
  }
  const twoZeroTypo = cleaned.match(/^(\d{2,3})[.,]00$/);
  if (twoZeroTypo) {
    const val = Number(twoZeroTypo[1]) * 1000;
    return val >= 15_000 && val <= 5_000_000 ? val : null;
  }
  if (/^\d{5,7}$/.test(cleaned)) {
    const val = Number(cleaned);
    return val >= 15_000 && val <= 5_000_000 ? val : null;
  }
  return null;
}

function parseQtyWordOrDigit(raw: string): number | null {
  const norm = String(raw || "").trim().toLowerCase();
  if (/^(?:un|una|uno|1)$/.test(norm)) return 1;
  if (/^(?:dos|2)$/.test(norm)) return 2;
  if (/^(?:tres|3)$/.test(norm)) return 3;
  if (/^(?:cuatro|4)$/.test(norm)) return 4;
  if (/^(?:cinco|5)$/.test(norm)) return 5;
  const n = Number(norm);
  if (Number.isInteger(n) && n >= 1 && n <= 10) return n;
  return null;
}

function formatProductWithQty(qty: number | undefined, baseName?: string | null): string | undefined {
  const clean = String(baseName || "").replace(/\s*\(revisar pedido\)\s*$/i, "").trim();
  if (!clean) return undefined;
  if (!qty || qty < 1) return clean;
  if (/^\s*\d+\s*x\s+/i.test(clean)) return clean;
  return `${qty}x ${clean}`;
}

function isMultiTierPromoMenu(text: string): boolean {
  if (!text) return false;
  if (text.length > 380) return true;
  const matches = text.match(/\b[1-5]\s*(?:x|u\.?|unidades?|frascos?|filtros?)\b[^.\n]{0,20}\d{2,3}(?:[.,]\d{3}|\s*mil|\s*k)\b/gi);
  return Boolean(matches && matches.length >= 2);
}

/**
 * Infiere monto, cantidad y nombre del producto desde el historial de chat y la promo activa
 * para evitar fichas de revisión con Gs. 0 cuando el precio ya se conversó antes del pin GPS.
 */
export function inferOrderDetailsFromChat(params: {
  messages: Array<{ direction: string; content: string; transcription?: string | null; timestamp?: Date | string }>;
  activePromo?: { name?: string | null; message?: string | null; aiContext?: string | null } | null;
  fallbackProductName?: string | null;
  currentContactName?: string | null;
}): InferredChatOrder {
  const messages = Array.isArray(params.messages) ? params.messages : [];
  const reversed = [...messages].reverse();
  const baseProduct = (params.activePromo?.name || params.fallbackProductName || "").trim() || undefined;
  const city = extractCityFromChat(messages);
  const customerName = extractCustomerNameFromChat(messages, { currentName: params.currentContactName });
  const meta: Pick<InferredChatOrder, "city" | "customerName"> = {
    ...(city ? { city } : {}),
    ...(customerName ? { customerName } : {}),
  };

  // Capa 1: Resumen estructurado del bot ("Producto:" + "Precio:" / "Total:")
  for (const msg of reversed) {
    const content = String(msg.content || "");
    if (!content) continue;
    const prodMatch = content.match(/^[•*\-\s]*\*?\s*Producto\s*:?\s*\*?\s*(.+)$/im);
    const priceMatch = content.match(/^[•*\-\s]*\*?\s*(?:Precio|Total(?:\s+a\s+pagar)?)\s*:?\s*\*?\s*(.+)$/im);
    if (!prodMatch?.[1] || !priceMatch?.[1]) continue;
    const productName = prodMatch[1].replace(/\*/g, "").trim();
    const numMatch = priceMatch[1].match(/(\d{1,3}(?:[.,]\d{3})+|\d{2,3}[.,]00\b|\d{2,3}\s*(?:mil|k)\b|\d{5,7})/i);
    const value = numMatch?.[1] ? parseGsAmountLoose(numMatch[1]) : null;
    if (value && value >= 15_000) {
      return { value, productName: productName || baseProduct, source: "summary", ...meta };
    }
  }

  // Capa 2: Precio total explícito acordado en mensajes recientes (excluye flyers con múltiples precios)
  const agreedTotalRe =
    /(?:total(?:\s+a\s+pagar)?|ser[ií]an?|son|queda(?:\s+en)?|te\s+sale|monto|precio|valor|pagar[ií]as?|cuesta)\s*(?:de\s*)?[:\-]?\s*(?:gs\.?\s*)?(\d{1,3}(?:[.,]\d{3})+|\d{2,3}[.,]00\b|\d{2,3}\s*(?:mil|k)\b|\d{5,7})(?!\s*(?:mg|ml|mcg|g\b|kg|cm|mm|hs\b|horas?|d[ií]as?|cap|c[aá]p|%))/i;
  const qtyPriceRe =
    /(?:^|[\s•\-,;])([1-9]|10)\s*(?:x|por|unidad(?:es)?|frascos?|filtros?|purificadores?)\s*(?:x|por|a|son|=|:|-)?\s*(?:gs\.?\s*)?(\d{1,3}(?:[.,]\d{3})+|\d{2,3}[.,]00\b|\d{2,3}\s*(?:mil|k)\b|\d{5,7})(?!\s*(?:mg|ml|mcg|g\b|kg|cm|mm|hs\b|horas?|d[ií]as?|cap|c[aá]p|%))/i;

  for (const msg of reversed) {
    const content = String(msg.content || "").trim();
    if (!content || isMultiTierPromoMenu(content)) continue;

    const totalMatch = agreedTotalRe.exec(content);
    if (totalMatch?.[1]) {
      const before = content.slice(Math.max(0, totalMatch.index - 25), totalMatch.index);
      const val = parseGsAmountLoose(totalMatch[1]);
      if (val && val >= 20_000 && !/\b(?:delivery|env[ií]o)\b/i.test(before)) {
        return { value: val, productName: baseProduct, source: "chat_price", ...meta };
      }
    }

    const qpMatch = qtyPriceRe.exec(content);
    if (qpMatch?.[1] && qpMatch?.[2]) {
      const qty = Number(qpMatch[1]);
      const val = parseGsAmountLoose(qpMatch[2]);
      if (qty >= 1 && qty <= 10 && val && val >= 20_000) {
        return {
          value: val,
          qty,
          productName: formatProductWithQty(qty, baseProduct),
          source: "chat_price",
          ...meta,
        };
      }
    }
  }

  // Capa 3: Precios de la promo activa + cantidad detectada en el chat (o 1x por defecto)
  if (params.activePromo) {
    const promoPrompt = formatActivePromoPrompt({
      name: params.activePromo.name || baseProduct || "Pedido",
      message: params.activePromo.message || null,
      aiContext: params.activePromo.aiContext || null,
    });
    const pricing = extractPromoPricingOverrides(promoPrompt);
    const totalsByQty = pricing?.totalsByQty || {};
    const entries = Object.entries(totalsByQty)
      .map(([k, v]) => [Number(k), Number(v)] as const)
      .filter(([k, v]) => Number.isFinite(k) && k >= 1 && Number.isFinite(v) && v >= 15_000)
      .sort((a, b) => a[0] - b[0]);

    if (entries.length > 0) {
      let detectedQty: number | null = null;
      const inboundFirst = [
        ...reversed.filter((m) => m.direction === "inbound"),
        ...reversed.filter((m) => m.direction !== "inbound"),
      ];

      for (const msg of inboundFirst) {
        const content = String(msg.content || "").trim();
        if (!content || isMultiTierPromoMenu(content)) continue;
        if (/^\[Ubicación GPS/i.test(content)) continue;

        const mUnit = content.match(/\b([1-9]|10)\s*(?:unidad(?:es)?|u\.?|frascos?|filtros?|purificadores?|cajas?|par(?:es)?|paquetes?)\b/i);
        if (mUnit?.[1]) {
          detectedQty = parseQtyWordOrDigit(mUnit[1]);
          if (detectedQty) break;
        }
        const mVerb = content.match(/\b(?:llevo|quiero|mandame|enviame|pedir|ser[ií]an?|me\s+llevo|dame|pack\s+de|promo\s+de|el\s+de)\s+(un[oa]?|dos|tres|cuatro|cinco|[1-9]|10)\b/i);
        if (mVerb?.[1]) {
          detectedQty = parseQtyWordOrDigit(mVerb[1]);
          if (detectedQty) break;
        }
        const mStandalone = content.match(/^(un[oa]?|dos|tres|cuatro|[1-4])[.!]*$/i);
        if (mStandalone?.[1]) {
          detectedQty = parseQtyWordOrDigit(mStandalone[1]);
          if (detectedQty) break;
        }
      }

      if (detectedQty) {
        if (totalsByQty[detectedQty]) {
          return {
            value: totalsByQty[detectedQty],
            qty: detectedQty,
            productName: formatProductWithQty(detectedQty, baseProduct),
            source: "promo_qty",
            ...meta,
          };
        }
        if (detectedQty >= 3) {
          const highestLower = [...entries].reverse().find(([q]) => q < detectedQty!);
          if (highestLower) {
            const unit = Math.round(highestLower[1] / highestLower[0]);
            return {
              value: unit * detectedQty,
              qty: detectedQty,
              productName: formatProductWithQty(detectedQty, baseProduct),
              source: "promo_qty",
              ...meta,
            };
          }
        }
        if (totalsByQty[1]) {
          return {
            value: totalsByQty[1] * detectedQty,
            qty: detectedQty,
            productName: formatProductWithQty(detectedQty, baseProduct),
            source: "promo_qty",
            ...meta,
          };
        }
      }

      if (totalsByQty[1]) {
        return {
          value: totalsByQty[1],
          qty: 1,
          productName: formatProductWithQty(1, baseProduct),
          source: "promo_default_1x",
          ...meta,
        };
      }
    }
  }

  return { value: 0, source: "none", ...meta };
}

async function enrichContactAndCityForDeal(params: {
  contactId: string;
  currentName?: string | null;
  address?: string | null;
  locationName?: string | null;
  notes?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  inferredCity?: string;
  inferredCustomerName?: string;
  allowReverseGeocode?: boolean;
}): Promise<{ city: string | null; upgradedName: string | null; didReverseGeocode: boolean }> {
  const existingCity = detectParaguayCityLabel(
    [params.notes, params.address, params.locationName].filter(Boolean).join(" "),
  );
  let resolvedCity: string | null = existingCity || params.inferredCity || null;
  let didReverseGeocode = false;

  if (
    !resolvedCity &&
    params.allowReverseGeocode !== false &&
    params.latitude !== null &&
    params.latitude !== undefined &&
    params.longitude !== null &&
    params.longitude !== undefined
  ) {
    didReverseGeocode = true;
    resolvedCity = await reverseGeocodeParaguayCity(params.latitude, params.longitude);
  }

  const updateData: { name?: string; address?: string } = {};
  let upgradedName: string | null = null;
  if (
    params.inferredCustomerName &&
    shouldUpgradeContactName(params.currentName, params.inferredCustomerName)
  ) {
    updateData.name = params.inferredCustomerName;
    upgradedName = params.inferredCustomerName;
  }
  if (resolvedCity && !params.address?.trim()) {
    updateData.address = resolvedCity;
  }

  if (Object.keys(updateData).length > 0) {
    await prisma.contact
      .update({
        where: { id: params.contactId },
        data: updateData,
      })
      .catch(() => {});
  }

  return { city: resolvedCity, upgradedName, didReverseGeocode };
}

async function resolveInferredOrderForContact(
  contactId: string,
  fallbackProductName?: string | null,
  currentContactName?: string | null,
): Promise<InferredChatOrder> {
  try {
    const conv = await prisma.conversation.findFirst({
      where: { contactId },
      orderBy: { updatedAt: "desc" },
      select: {
        contextVars: true,
        contact: { select: { name: true } },
        messages: {
          orderBy: { timestamp: "desc" },
          take: 40,
          select: { direction: true, content: true, transcription: true, timestamp: true },
        },
      },
    });
    if (!conv) return { value: 0, source: "none" };
    const vars = (conv.contextVars as Record<string, any>) || {};
    let activePromo: { name?: string | null; message?: string | null; aiContext?: string | null } | null =
      vars.activePromo || null;
    if (vars.activePromo?.id) {
      const livePromo = await prisma.botPromo
        .findUnique({
          where: { id: vars.activePromo.id },
          select: { name: true, message: true, aiContext: true },
        })
        .catch(() => null);
      if (livePromo) activePromo = livePromo;
    }
    return inferOrderDetailsFromChat({
      messages: [...conv.messages].reverse(),
      activePromo,
      fallbackProductName,
      currentContactName: currentContactName ?? conv.contact?.name,
    });
  } catch {
    return { value: 0, source: "none" };
  }
}

export function computeGpsReviewDealTags(params: {
  existingTags?: string[] | null;
  value: number;
  inferredSource?: InferredChatOrder["source"];
  hasGps: boolean;
  isEncomienda?: boolean;
  isGroupedZone?: boolean;
  isRescheduled?: boolean;
}): string[] {
  const tags = Array.from(new Set(["pedido-bot", ...(params.existingTags || [])]));
  const readyForDispatch =
    params.value > 0 &&
    params.hasGps &&
    params.inferredSource !== "promo_default_1x" &&
    !params.isEncomienda &&
    !params.isGroupedZone &&
    !params.isRescheduled;

  if (readyForDispatch) {
    let next = tags.filter((t) => {
      const l = t.toLowerCase();
      if (l === TAG_MANUAL_REVIEW) return false;
      if (/falta[- ]?gps/i.test(l)) return false;
      if (l === TAG_REVIEW_ORDER) return false;
      return true;
    });
    if (!next.some((t) => t.toLowerCase() === TAG_HUMAN_RECONFIRMED)) {
      next.push(TAG_HUMAN_RECONFIRMED);
    }
    return next;
  }

  if (!tags.some((t) => t.toLowerCase() === TAG_MANUAL_REVIEW)) {
    tags.push(TAG_MANUAL_REVIEW);
  }
  if (!tags.some((t) => t.toLowerCase() === TAG_REVIEW_ORDER)) {
    tags.push(TAG_REVIEW_ORDER);
  }
  return tags;
}

export async function createReviewDealForUnlinkedGps(params: {
  contactId: string;
  contactName?: string | null;
  contactPhone?: string | null;
  orgId?: string | null;
  productHint?: string | null;
  locationLabel?: string | null;
  reason?: string;
  createdAt?: Date | null;
}) {
  const seventyTwoHoursAgo = new Date(Date.now() - 72 * 60 * 60 * 1000);
  const existing = await prisma.deal.findFirst({
    where: {
      contactId: params.contactId,
      status: "OPEN",
      createdAt: { gte: seventyTwoHoursAgo },
    },
    include: { contact: true, stage: true },
    orderBy: { createdAt: "desc" },
  });
  if (existing) {
    return { deal: existing, created: false };
  }

  const pipeline = await ensureDefaultPipelineWithStages(params.orgId || null);
  const openStages = pipeline.stages.filter((s) => inferStageKind(s) === "open");
  const targetStage =
    openStages.find((s) => /pedido\s*nuevo|pedido|entreg/i.test(s.name)) ||
    openStages.find((s) => /\bnuevo\b/i.test(s.name)) ||
    openStages[0] ||
    pipeline.stages[0];

  const [inferred, contactRow, deliveryZones] = await Promise.all([
    resolveInferredOrderForContact(params.contactId, params.productHint),
    prisma.contact
      .findUnique({
        where: { id: params.contactId },
        select: { name: true, latitude: true, longitude: true, address: true, locationName: true },
      })
      .catch(() => null),
    getDeliveryZonesConfig(params.orgId || "").catch(() => DEFAULT_DELIVERY_ZONES_CONFIG),
  ]);
  const enriched = await enrichContactAndCityForDeal({
    contactId: params.contactId,
    currentName: contactRow?.name || params.contactName,
    address: contactRow?.address,
    locationName: contactRow?.locationName || params.locationLabel,
    latitude: contactRow?.latitude,
    longitude: contactRow?.longitude,
    inferredCity: inferred.city,
    inferredCustomerName: inferred.customerName,
    allowReverseGeocode: true,
  });
  const dealTitle =
    inferred.value > 0 && inferred.productName
      ? inferred.productName
      : params.productHint?.trim()
        ? `${params.productHint.trim()} (revisar pedido)`
        : "Pedido con GPS — revisar chat";
  const hasGps = contactRow?.latitude !== null && contactRow?.latitude !== undefined;
  const haystack = [dealTitle, enriched.city, params.locationLabel, contactRow?.address, contactRow?.locationName]
    .filter(Boolean)
    .join(" ");
  const isEnc = isEncomiendaText(haystack);
  const isGrouped = matchDeliveryZone(haystack, deliveryZones).zone === "grouped";
  const dealTags = computeGpsReviewDealTags({
    value: inferred.value,
    inferredSource: inferred.source,
    hasGps,
    isEncomienda: isEnc,
    isGroupedZone: isGrouped,
  });
  const isAutoReady = dealTags.includes(TAG_HUMAN_RECONFIRMED);
  const baseNote = isAutoReady
    ? inferred.source === "summary"
      ? "Pedido confirmado con GPS (resumen previo + ubicación)."
      : params.reason?.trim() || "Pedido con GPS detectado desde el chat."
    : params.reason?.trim() ||
      "Cliente envió ubicación GPS sin ficha de pedido registrada. Revisar chat para confirmar producto y monto.";
  const inferredNote =
    inferred.value > 0 && inferred.source !== "summary"
      ? ` Monto detectado desde el chat (Gs. ${Math.round(inferred.value).toLocaleString("es-PY")}) — verificar antes de despachar.`
      : "";
  let noteText = params.locationLabel?.trim()
    ? `${baseNote} Ubicación: ${params.locationLabel.trim()}.${inferredNote}`
    : `${baseNote}${inferredNote}`;
  if (enriched.city && !/\bciudad\s*:/i.test(noteText) && !detectParaguayCityLabel(noteText)) {
    noteText = `${noteText} Ciudad: ${enriched.city}.`;
  }

  const deal = await prisma.deal.create({
    data: {
      orgId: params.orgId || null,
      name: dealTitle,
      value: inferred.value,
      currency: "PYG",
      contactId: params.contactId,
      stageId: targetStage.id,
      pipelineId: pipeline.id,
      status: "OPEN",
      priority: "HIGH",
      source: "gps_review",
      tags: dealTags,
      notes: noteText,
      ...(params.createdAt ? { createdAt: params.createdAt } : {}),
    },
    include: { contact: true, stage: true },
  });
  try {
    getIo().emit("deal:updated", { contactId: params.contactId, dealId: deal.id });
  } catch {}
  return { deal, created: true };
}

export async function findUnlinkedGpsContacts(orgId: string, days = 3) {
  const since = new Date(Date.now() - Math.max(1, days) * 24 * 60 * 60 * 1000);
  const contacts = await prisma.contact.findMany({
    where: {
      ...(orgId ? { orgId } : {}),
      latitude: { not: null },
      locationUpdatedAt: { gte: since },
    },
    include: {
      tags: { include: { tag: { select: { name: true } } } },
      conversations: {
        select: { id: true, contextVars: true },
        orderBy: { updatedAt: "desc" },
        take: 1,
      },
      deals: {
        where: { status: { in: ["OPEN", "WON"] } },
        select: { id: true, status: true, createdAt: true },
        orderBy: { createdAt: "desc" },
      },
    },
    orderBy: { lastActivity: "desc" },
    take: 100,
  });

  const results: Array<{
    contactId: string;
    name: string | null;
    phone: string;
    locationName: string | null;
    address: string | null;
    locationUpdatedAt: string | null;
    conversationId: string | null;
    activePromoName: string | null;
  }> = [];

  for (const c of contacts) {
    if (isExcludedTestContact(c)) continue;
    const tagNames = c.tags.map((ct) => ct.tag.name);
    const isBlacklisted = tagNames.some((n) => {
      const norm = n.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
      return norm === "blacklist" || norm === "lista negra";
    });
    if (isBlacklisted) continue;
    if (tagNames.some((n) => /encomienda/i.test(n))) continue;

    const gpsMs = c.locationUpdatedAt ? new Date(c.locationUpdatedAt).getTime() : since.getTime();
    const matchCutoffMs = Math.min(since.getTime(), gpsMs - 24 * 60 * 60 * 1000);
    const hasOpenOrRecentWonDeal = c.deals.some(
      (d) => d.status === "OPEN" || new Date(d.createdAt).getTime() >= matchCutoffMs,
    );
    if (hasOpenOrRecentWonDeal) continue;

    const conv = c.conversations[0];
    const vars = (conv?.contextVars as Record<string, any>) || {};
    results.push({
      contactId: c.id,
      name: c.name,
      phone: c.phone,
      locationName: c.locationName,
      address: c.address,
      locationUpdatedAt: c.locationUpdatedAt ? c.locationUpdatedAt.toISOString() : null,
      conversationId: conv?.id || null,
      activePromoName: vars.activePromo?.name || null,
    });
  }

  return results;
}

export async function backfillZeroValueReviewDeals(
  orgId?: string,
): Promise<{ checked: number; updated: number }> {
  const fourteenDaysAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
  const candidates = await prisma.deal.findMany({
    where: {
      ...(orgId ? { orgId } : {}),
      status: "OPEN",
      contactId: { not: null },
      createdAt: { gte: fourteenDaysAgo },
    },
    include: {
      contact: {
        select: { name: true, latitude: true, longitude: true, address: true, locationName: true },
      },
    },
    orderBy: { createdAt: "desc" },
    take: 80,
  });

  const zonesCache = new Map<string, Awaited<ReturnType<typeof getDeliveryZonesConfig>>>();
  const todayKey = getParaguayDateKey(new Date());
  let updated = 0;
  let reverseGeocodeCount = 0;

  for (const deal of candidates) {
    if (!deal.contactId) continue;
    const currentTags = deal.tags || [];
    const lowerTags = currentTags.map((t) => t.toLowerCase());
    const isInTransit = lowerTags.includes(TAG_IN_TRANSIT);

    const isReviewCandidate =
      !isInTransit &&
      ((deal.value === 0 && (deal.source === "gps_review" || lowerTags.includes(TAG_REVIEW_ORDER))) ||
        (deal.source === "gps_review" && lowerTags.includes(TAG_MANUAL_REVIEW)));

    const existingCity = detectParaguayCityLabel(
      [deal.notes, deal.contact?.address, deal.contact?.locationName, deal.name].filter(Boolean).join(" "),
    );
    const contactNameWords = String(deal.contact?.name || "").trim().split(/\s+/).filter(Boolean);
    const needsNameCheck =
      !deal.contact?.name ||
      isGenericOrEmojiContactName(deal.contact.name) ||
      contactNameWords.length === 1 ||
      /\p{Extended_Pictographic}/u.test(deal.contact.name);

    if (!isReviewCandidate && existingCity && !needsNameCheck) continue;

    const cleanBase = String(deal.name || "").replace(/\s*\(revisar pedido\)\s*$/i, "").trim();
    const inferred = await resolveInferredOrderForContact(
      deal.contactId,
      cleanBase && !/pedido con gps/i.test(cleanBase) ? cleanBase : null,
      deal.contact?.name,
    );

    const allowReverseGeocode = !existingCity && !inferred.city && reverseGeocodeCount < 15;
    const enriched = await enrichContactAndCityForDeal({
      contactId: deal.contactId,
      currentName: deal.contact?.name,
      address: deal.contact?.address,
      locationName: deal.contact?.locationName,
      notes: deal.notes,
      latitude: deal.contact?.latitude,
      longitude: deal.contact?.longitude,
      inferredCity: inferred.city,
      inferredCustomerName: inferred.customerName,
      allowReverseGeocode,
    });
    if (enriched.didReverseGeocode) {
      reverseGeocodeCount += 1;
      await new Promise((resolve) => setTimeout(resolve, 350));
    }

    let nextNotes = deal.notes || "";
    const cityMissingInNotes =
      enriched.city && !/\bciudad\s*:/i.test(nextNotes) && !detectParaguayCityLabel(nextNotes);
    if (cityMissingInNotes) {
      nextNotes = nextNotes.trim() ? `${nextNotes.trim()} Ciudad: ${enriched.city}.` : `Ciudad: ${enriched.city}.`;
    }

    if (!isReviewCandidate) {
      const notesChanged = nextNotes !== (deal.notes || "");
      if (notesChanged || enriched.upgradedName) {
        if (notesChanged) {
          await prisma.deal.update({
            where: { id: deal.id },
            data: { notes: nextNotes },
          });
        }
        updated += 1;
        try {
          getIo().emit("deal:updated", { contactId: deal.contactId, dealId: deal.id });
        } catch {}
      }
      continue;
    }

    const finalValue = deal.value > 0 ? deal.value : inferred.value;
    const nextName =
      deal.value === 0 && inferred.value > 0 && inferred.productName?.trim()
        ? inferred.productName.trim()
        : deal.value > 0 && /\(revisar pedido\)/i.test(deal.name || "")
          ? cleanBase || deal.name
          : deal.name;

    const orgKey = deal.orgId || orgId || "";
    let deliveryZones = zonesCache.get(orgKey);
    if (!deliveryZones) {
      deliveryZones = await getDeliveryZonesConfig(orgKey).catch(() => DEFAULT_DELIVERY_ZONES_CONFIG);
      zonesCache.set(orgKey, deliveryZones);
    }

    const haystack = [nextName, nextNotes, enriched.city, deal.contact?.address, deal.contact?.locationName]
      .filter(Boolean)
      .join(" ");
    const isEnc = isEncomiendaText(haystack);
    const isGrouped = matchDeliveryZone(haystack, deliveryZones).zone === "grouped";
    const isRescheduled =
      lowerTags.includes(TAG_RESCHEDULED) ||
      lowerTags.includes(TAG_UNDATED_DEFER) ||
      Boolean(deal.expectedCloseDate && getParaguayDateKey(deal.expectedCloseDate) > todayKey);

    const nextTags = computeGpsReviewDealTags({
      existingTags: currentTags,
      value: finalValue,
      inferredSource: deal.value > 0 && inferred.source === "none" ? undefined : inferred.source,
      hasGps: deal.contact?.latitude !== null && deal.contact?.latitude !== undefined,
      isEncomienda: isEnc,
      isGroupedZone: isGrouped,
      isRescheduled,
    });

    const tagsChanged =
      nextTags.length !== currentTags.length ||
      nextTags.some((t, idx) => t !== currentTags[idx]);
    const valueChanged = finalValue !== deal.value;
    const nameChanged = nextName !== deal.name;
    const estNote =
      valueChanged && finalValue > 0
        ? `Monto estimado automáticamente desde el chat (Gs. ${Math.round(finalValue).toLocaleString("es-PY")}) — verificar antes de despachar.`
        : "";
    if (estNote && !nextNotes.includes("Monto estimado automáticamente")) {
      nextNotes = nextNotes.trim() ? `${nextNotes.trim()} ${estNote}` : estNote;
    }
    const notesChanged = nextNotes !== (deal.notes || "");

    if (!tagsChanged && !valueChanged && !nameChanged && !notesChanged && !enriched.upgradedName) continue;

    await prisma.deal.update({
      where: { id: deal.id },
      data: {
        value: finalValue,
        name: nextName,
        notes: nextNotes || null,
        tags: nextTags,
      },
    });
    if (lowerTags.includes(TAG_REVIEW_ORDER) && !nextTags.some((t) => t.toLowerCase() === TAG_REVIEW_ORDER)) {
      prisma.contactTags
        .deleteMany({
          where: { contactId: deal.contactId, tag: { name: "Revisar pedido" } },
        })
        .catch(() => {});
    }
    updated += 1;
    try {
      getIo().emit("deal:updated", { contactId: deal.contactId, dealId: deal.id });
    } catch {}
  }

  return { checked: candidates.length, updated };
}

export async function recoverUnlinkedGpsDeals(orgId: string, days = 3) {
  const backfill = await backfillZeroValueReviewDeals(orgId).catch(() => ({ checked: 0, updated: 0 }));
  const unlinked = await findUnlinkedGpsContacts(orgId, days);
  const createdDeals: any[] = [];
  for (const item of unlinked) {
    const { deal, created } = await createReviewDealForUnlinkedGps({
      contactId: item.contactId,
      contactName: item.name,
      contactPhone: item.phone,
      orgId,
      productHint: item.activePromoName,
      locationLabel: item.locationName || item.address,
      reason: "Cliente envió GPS sin ficha en Ventas (rescatado). Revisar chat para confirmar producto y monto.",
      createdAt: item.locationUpdatedAt ? new Date(item.locationUpdatedAt) : null,
    });
    if (created) {
      createdDeals.push(deal);
      try {
        const tag = await prisma.tag.upsert({
          where: { name: "Revisar pedido" },
          create: { name: "Revisar pedido", color: "#F97316" },
          update: {},
        });
        await prisma.contactTags.upsert({
          where: { contactId_tagId: { contactId: item.contactId, tagId: tag.id } },
          create: { contactId: item.contactId, tagId: tag.id },
          update: {},
        });
      } catch {}
    }
  }
  return { createdCount: createdDeals.length, backfilledCount: backfill.updated, deals: createdDeals };
}

export async function dispatchOrderCreatedToMeta(deal: {
  id: string;
  name: string;
  value: number;
  currency: string;
  contactId: string | null;
  orgId?: string | null;
  metaOrderEventSentAt?: Date | null;
}): Promise<MetaEventResult> {
  if (deal.metaOrderEventSentAt) {
    return { sent: false, eventName: "OrderCreated", reason: "already_sent" };
  }
  if (!deal.contactId) {
    return { sent: false, eventName: "OrderCreated", reason: "missing_contact" };
  }
  const contact = await prisma.contact.findUnique({
    where: { id: deal.contactId },
    select: { phone: true },
  });
  if (isExcludedTestContact(contact)) {
    console.log(`[Meta] OrderCreated omitido (contacto de pruebas: ${contact?.phone})`);
    return { sent: false, eventName: "OrderCreated", reason: "test_contact_excluded" };
  }
  const attribution = await prisma.adAttribution.findFirst({
    where: { contactId: deal.contactId },
    orderBy: { createdAt: "desc" },
  });
  const result = await sendOrderCreatedEvent({
    ctwaClid: attribution?.ctwaClid || attribution?.refParameter,
    wabaId: attribution?.wabaId,
    attributedAt: attribution?.firstMessageAt || attribution?.createdAt,
    dealValue: deal.value,
    dealName: deal.name,
    currency: deal.currency || "PYG",
    orgId: deal.orgId,
    contactPhone: contact?.phone,
  });
  if (result.sent) {
    await prisma.deal.update({
      where: { id: deal.id },
      data: { metaOrderEventSentAt: new Date() },
    });
  }
  return result;
}

export async function dispatchDealOutcomeToMeta(
  deal: {
    id: string;
    name: string;
    value: number;
    currency: string;
    contactId: string | null;
    orgId?: string | null;
    metaOutcomeEvent?: string | null;
    metaOutcomeEventSentAt?: Date | null;
  },
  outcome: "WON" | "LOST",
): Promise<MetaEventResult> {
  const eventName = outcome === "WON" ? "Purchase" : "OrderCanceled";
  if (deal.metaOutcomeEvent === eventName && deal.metaOutcomeEventSentAt) {
    return { sent: false, eventName, reason: "already_sent" };
  }
  if (!deal.contactId) {
    return { sent: false, eventName, reason: "missing_contact" };
  }
  const contact = await prisma.contact.findUnique({
    where: { id: deal.contactId },
    select: { phone: true },
  });
  if (isExcludedTestContact(contact)) {
    console.log(`[Meta] ${eventName} omitido (contacto de pruebas: ${contact?.phone})`);
    return { sent: false, eventName, reason: "test_contact_excluded" };
  }
  const attribution = await prisma.adAttribution.findFirst({
    where: { contactId: deal.contactId },
    orderBy: { createdAt: "desc" },
  });
  const payload = {
    ctwaClid: attribution?.ctwaClid || attribution?.refParameter,
    wabaId: attribution?.wabaId,
    attributedAt: attribution?.firstMessageAt || attribution?.createdAt,
    dealValue: deal.value,
    dealName: deal.name,
    currency: deal.currency || "PYG",
    orgId: deal.orgId,
    contactPhone: contact?.phone,
  };
  const result = outcome === "WON" ? await sendPurchaseEvent(payload) : await sendOrderCanceledEvent(payload);
  if (result.sent) {
    await prisma.deal.update({
      where: { id: deal.id },
      data: { metaOutcomeEvent: eventName, metaOutcomeEventSentAt: new Date() },
    });
  }
  return result;
}

export async function applyDealOutcomeSideEffects(
  deal: {
    id: string;
    name: string;
    value: number;
    currency: string;
    contactId: string | null;
    orgId: string | null;
    assignedToId: string | null;
    metaOutcomeEvent?: string | null;
    metaOutcomeEventSentAt?: Date | null;
    contact?: { name: string | null; phone: string } | null;
  },
  outcome: "WON" | "LOST",
): Promise<MetaEventResult> {
  if (!deal.contactId) {
    return { sent: false, reason: "missing_contact" };
  }

  const contact = deal.contact || (await prisma.contact.findUnique({ where: { id: deal.contactId } }));
  const isTestContact = isExcludedTestContact(contact);

  if (outcome === "WON") {
    addScoreByCondition(deal.orgId || "", deal.contactId, "DEAL_WON", `Deal ganado: ${deal.name}`).catch(() => {});
    if (!isTestContact) {
      markContactConversion(deal.contactId, deal.value).catch(() => {});
      attributionService.markConversion(deal.contactId, deal.value).catch(() => {});
      schedulePostSaleForWonDeal({
        id: deal.id,
        name: deal.name,
        contactId: deal.contactId,
        orgId: deal.orgId,
        contact: contact ? { name: contact.name, phone: contact.phone } : null,
      }).catch(() => {});
    }
    emitN8nEvent(
      "deal.won",
      {
        dealId: deal.id,
        dealName: deal.name,
        dealValue: deal.value,
        contactId: deal.contactId,
        contactName: contact?.name,
        contactPhone: contact?.phone,
        agentId: deal.assignedToId,
      },
      deal.orgId || undefined,
    );
  } else {
    emitN8nEvent(
      "deal.lost",
      {
        dealId: deal.id,
        dealName: deal.name,
        contactId: deal.contactId,
        contactName: contact?.name,
        agentId: deal.assignedToId,
      },
      deal.orgId || undefined,
    );
  }

  // Al marcar una venta como ganada o perdida, liberar control humano para que la IA pueda atender futuras consultas/recompras.
  try {
    const activeConvs = await prisma.conversation.findMany({
      where: { contactId: deal.contactId, status: { in: ["active", "waiting_agent"] } },
      select: { id: true, status: true, humanTakeover: true, contextVars: true },
    });
    for (const conv of activeConvs) {
      if (!conv.humanTakeover && conv.status !== "waiting_agent") continue;
      const vars =
        conv.contextVars && typeof conv.contextVars === "object" ? (conv.contextVars as Record<string, any>) : {};
      const { humanTakeoverAt: _drop, unattendedTagAppliedAt: _dropU, ...restVars } = vars;
      await prisma.conversation.update({
        where: { id: conv.id },
        data: { status: "active", humanTakeover: false, contextVars: restVars },
      });
      getIo().emit("conversation:updated", { id: conv.id, status: "active", humanTakeover: false });
    }
    await prisma.contactTags.deleteMany({
      where: { contactId: deal.contactId, tag: { name: { in: ["Atender humano", "Cliente desatendido"] } } },
    });
  } catch (releaseErr) {
    console.warn("[PIPELINE] No se pudo liberar takeover al cerrar deal:", (releaseErr as Error).message);
  }

  return dispatchDealOutcomeToMeta(deal, outcome);
}

export async function getLatestDealForContact(contactId: string, orgId?: string) {
  return prisma.deal.findFirst({
    where: { contactId, ...(orgId ? { orgId } : {}) },
    include: {
      stage: true,
      contact: { select: { id: true, name: true, phone: true } },
    },
    orderBy: { createdAt: "desc" },
  });
}

export async function resolveContactSaleOutcome(params: {
  contactId: string;
  outcome: "WON" | "LOST";
  value?: number;
  dealName?: string;
  orgId?: string | null;
}) {
  const contact = await prisma.contact.findUnique({ where: { id: params.contactId } });
  if (!contact) throw new Error("Contacto no encontrado");

  const existingDeal =
    (await prisma.deal.findFirst({
      where: { contactId: params.contactId, status: "OPEN" },
      orderBy: { createdAt: "desc" },
    })) ||
    (await prisma.deal.findFirst({
      where: { contactId: params.contactId },
      orderBy: { createdAt: "desc" },
    }));

  let pipeline = existingDeal
    ? await prisma.pipeline.findUnique({
        where: { id: existingDeal.pipelineId },
        include: { stages: { orderBy: { order: "asc" } } },
      })
    : null;
  if (!pipeline || pipeline.stages.length === 0) {
    pipeline = await ensureDefaultPipelineWithStages(params.orgId || contact.orgId);
  }

  const desiredKind = params.outcome === "WON" ? "won" : "lost";
  const targetStage =
    pipeline.stages.find((s) => inferStageKind(s) === desiredKind) ||
    (params.outcome === "WON"
      ? pipeline.stages.find((s) => /\bcliente\b/i.test(s.name)) ||
        [...pipeline.stages].reverse().find((s) => inferStageKind(s) !== "lost") ||
        pipeline.stages[0]
      : pipeline.stages[pipeline.stages.length - 1]);

  const validValue =
    params.value !== undefined && Number.isFinite(params.value) ? params.value : undefined;

  let deal;
  if (existingDeal) {
    deal = await prisma.deal.update({
      where: { id: existingDeal.id },
      data: {
        stageId: targetStage.id,
        status: params.outcome,
        ...(validValue !== undefined ? { value: validValue } : {}),
        ...(params.dealName?.trim() ? { name: params.dealName.trim() } : {}),
      },
      include: {
        contact: true,
        assignedTo: { select: { id: true, name: true, email: true } },
        stage: true,
      },
    });
  } else {
    deal = await prisma.deal.create({
      data: {
        orgId: params.orgId || contact.orgId || null,
        name: params.dealName?.trim() || `Venta WhatsApp — ${contact.name || contact.phone}`,
        value: validValue ?? 0,
        currency: "PYG",
        contactId: contact.id,
        stageId: targetStage.id,
        pipelineId: pipeline.id,
        status: params.outcome,
        priority: "MEDIUM",
        source: "whatsapp_inbox",
      },
      include: {
        contact: true,
        assignedTo: { select: { id: true, name: true, email: true } },
        stage: true,
      },
    });
  }

  const meta = await applyDealOutcomeSideEffects(deal, params.outcome);
  const refreshed = await prisma.deal.findUnique({
    where: { id: deal.id },
    include: {
      contact: true,
      assignedTo: { select: { id: true, name: true, email: true } },
      stage: true,
    },
  });
  return { deal: refreshed || deal, meta };
}

export async function deleteDeal(id: string) {
  return prisma.deal.delete({ where: { id } });
}

// ─── Stats ─────────────────────────────────────────

export async function getRevenueSummary(orgId?: string) {
  const whereOrg = orgId ? { orgId } : {};
  const [totalValue, totalDeals, wonValue, wonDeals, openValue, openDeals, avgDealValue] = await Promise.all([
    prisma.deal.aggregate({ where: whereOrg, _sum: { value: true } }),
    prisma.deal.count({ where: whereOrg }),
    prisma.deal.aggregate({ where: { ...whereOrg, status: "WON" }, _sum: { value: true } }),
    prisma.deal.count({ where: { ...whereOrg, status: "WON" } }),
    prisma.deal.aggregate({ where: { ...whereOrg, status: "OPEN" }, _sum: { value: true } }),
    prisma.deal.count({ where: { ...whereOrg, status: "OPEN" } }),
    prisma.deal.aggregate({ where: whereOrg, _avg: { value: true } }),
  ]);

  return {
    totalValue: totalValue._sum.value || 0,
    totalDeals,
    wonValue: wonValue._sum.value || 0,
    wonDeals,
    openValue: openValue._sum.value || 0,
    openDeals,
    avgDealValue: avgDealValue._avg.value || 0,
    conversionRate: totalDeals > 0 ? Math.round((wonDeals / totalDeals) * 100) : 0,
  };
}

export async function getPipelineStats(pipelineId: string) {
  const [totalValue, totalDeals, wonValue, wonDeals, stages] = await Promise.all([
    prisma.deal.aggregate({ where: { pipelineId }, _sum: { value: true } }),
    prisma.deal.count({ where: { pipelineId } }),
    prisma.deal.aggregate({ where: { pipelineId, status: "WON" }, _sum: { value: true } }),
    prisma.deal.count({ where: { pipelineId, status: "WON" } }),
    prisma.pipelineStage.findMany({
      where: { pipelineId },
      include: { _count: { select: { deals: true } } },
      orderBy: { order: "asc" },
    }),
  ]);

  return {
    totalValue: totalValue._sum.value || 0,
    totalDeals,
    wonValue: wonValue._sum.value || 0,
    wonDeals,
    conversionRate: totalDeals > 0 ? Math.round((wonDeals / totalDeals) * 100) : 0,
    stages: stages.map((s) => ({ id: s.id, name: s.name, count: s._count.deals })),
  };
}
