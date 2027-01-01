import prisma from "../lib/prisma";
import { getIo } from "../lib/socket";
import { parseHolidayList } from "./ai.service";
import { isBlacklisted } from "./blacklist.service";
import { canSendFreeForm, trackOutbound } from "./session.service";
import { resolveEngine } from "./whatsapp-engine";
import { isGenericOrEmojiContactName } from "./bot-response.service";
import {
  DEFAULT_DELIVERY_ZONES_CONFIG,
  getDeliveryZonesConfig,
  matchDeliveryZone,
  matchesInteriorParaguayCity,
  type DeliveryZonesConfig,
} from "./delivery-zones.service";
import {
  escapeTelegramHtml,
  getRawTelegramConfig,
  resolveAppUrl,
  resolveOrdersDeliveryTarget,
  sendTelegramHtml,
  type TelegramInlineButton,
} from "./telegram.service";
import {
  getParaguayDateKey,
  TAG_HUMAN_RECONFIRMED,
  TAG_IN_TRANSIT,
  TAG_MANUAL_REVIEW,
  TAG_RESCHEDULED,
  TAG_REVIEW_ORDER,
  TAG_UNDATED_DEFER,
  withDispatchTimestamp,
} from "./pipeline.service";

const DISPATCH_CONFIG_PREFIX = "dispatch_config_";
const MAX_TELEGRAM_LEN = 3800;

const PY_FIXED_HOLIDAYS = new Set([
  "01-01",
  "03-01",
  "05-01",
  "05-14",
  "05-15",
  "06-12",
  "08-15",
  "09-29",
  "12-08",
  "12-25",
]);

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export const ENCOMIENDA_RE =
  /\b(encomienda|interior|agencia|concepci[oó]n|encarnaci[oó]n|ciudad\s+del\s+este|cde|pedro\s+juan|coronel\s+oviedo|caaguaz[uú]|villarrica|pilar|salto\s+del\s+guair[aá]|caacup[eé]|paraguar[ií]|san\s+pedro|horqueta|san\s+ignacio|santa\s+rita|hernandarias|minga\s+guaz[uú])\b/i;

export function isEncomiendaText(text?: string | null): boolean {
  const raw = String(text || "");
  if (!raw.trim()) return false;
  return ENCOMIENDA_RE.test(raw) || Boolean(matchesInteriorParaguayCity(raw));
}

export interface DispatchConfig {
  enabled: boolean;
  sendTime: string;
  cutoffTime: string;
  autoTransitMinutes: number;
  includeDays: number[];
  lastSentDate: string | null;
  closedDate: string | null;
  closedAt: string | null;
}

export interface DispatchWindowStatus {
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

export interface DispatchDealItem {
  id: string;
  name: string;
  value: number;
  tags?: string[] | null;
  notes?: string | null;
  contact?: {
    id?: string;
    name?: string | null;
    phone?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    address?: string | null;
    locationName?: string | null;
  } | null;
}

export interface DispatchClassification {
  deliveryReady: DispatchDealItem[];
  groupedZone: DispatchDealItem[];
  encomiendas: DispatchDealItem[];
  missingGps: DispatchDealItem[];
}

export interface DispatchSummary {
  totalDeals: number;
  deliveryCount: number;
  deliveryTotalGs: number;
  groupedZoneCount: number;
  groupedZoneTotalGs: number;
  encomiendaCount: number;
  encomiendaTotalGs: number;
  missingGpsCount: number;
}

export function isValidSendTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || "").trim());
}

export function parseTimeToMinutes(hhmm: string | null | undefined, fallbackMinutes = 13 * 60): number {
  if (!hhmm || !isValidSendTime(hhmm)) return fallbackMinutes;
  const [h, m] = hhmm.trim().split(":").map(Number);
  return h * 60 + m;
}

export function formatParaguayHHMM(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("es-PY", {
    timeZone: "America/Asuncion",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

export function getDispatchWindowStatus(
  config: Pick<DispatchConfig, "cutoffTime" | "autoTransitMinutes" | "includeDays" | "closedDate" | "closedAt">,
  now = new Date(),
  extraHolidayList?: string[],
): DispatchWindowStatus {
  const clock = getParaguayClockNow(now);
  const cutoffTime = isValidSendTime(config.cutoffTime || "") ? config.cutoffTime.trim() : "13:00";
  const cutoffMinutes = parseTimeToMinutes(cutoffTime, 13 * 60);
  const autoTransitMinutes = Math.max(0, Math.min(180, Math.round(Number(config.autoTransitMinutes ?? 0))));
  const includeDays = Array.isArray(config.includeDays) && config.includeDays.length > 0
    ? config.includeDays
    : [1, 2, 3, 4, 5, 6];

  const extraHolidays = parseHolidayList();
  for (const h of extraHolidayList || []) {
    if (h?.trim()) extraHolidays.add(h.trim());
  }
  const isHoliday = PY_FIXED_HOLIDAYS.has(clock.mmDd) || extraHolidays.has(clock.mmDd) || extraHolidays.has(clock.dateKey);
  const isWorkingDay = !isHoliday && includeDays.includes(clock.weekdayIndex);
  const closedManuallyToday = Boolean(config.closedDate && config.closedDate === clock.dateKey);
  const nowMinutes = clock.hour * 60 + clock.minute;
  const isCutoffPassed = nowMinutes >= cutoffMinutes;

  let reason: DispatchWindowStatus["reason"] = "open";
  if (!isWorkingDay) reason = "non_working_day";
  else if (closedManuallyToday) reason = "closed_manually";
  else if (isCutoffPassed) reason = "cutoff_passed";

  return {
    todayKey: clock.dateKey,
    displayDate: clock.displayDate,
    isWorkingDay,
    cutoffTime,
    cutoffMinutes,
    autoTransitMinutes,
    closedManuallyToday,
    closedAt: closedManuallyToday ? config.closedAt || null : null,
    closedAtLabel: closedManuallyToday ? formatParaguayHHMM(config.closedAt) : null,
    isCutoffPassed,
    isOpenForToday: reason === "open",
    reason,
  };
}

export function getParaguayClockNow(now = new Date()): {
  dateKey: string;
  displayDate: string;
  weekdayIndex: number;
  hour: number;
  minute: number;
  totalMinutes: number;
  mmDd: string;
} {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Asuncion",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);

  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;

  const year = map.year || "2026";
  const mm = map.month || "01";
  const dd = map.day || "01";
  const hour = Number(map.hour || 0) % 24;
  const minute = Number(map.minute || 0);
  const weekdayIndex = WEEKDAY_INDEX[map.weekday || "Mon"] ?? 1;

  return {
    dateKey: `${year}-${mm}-${dd}`,
    displayDate: `${dd}/${mm}/${year}`,
    weekdayIndex,
    hour,
    minute,
    totalMinutes: hour * 60 + minute,
    mmDd: `${mm}-${dd}`,
  };
}

export function shouldTriggerScheduledDispatch(
  cfg: Pick<DispatchConfig, "enabled" | "sendTime" | "includeDays" | "lastSentDate">,
  now = new Date(),
  extraHolidays?: string[],
): boolean {
  if (!cfg.enabled || !isValidSendTime(cfg.sendTime)) return false;

  const clock = getParaguayClockNow(now);
  if (cfg.lastSentDate === clock.dateKey) return false;

  const allowedDays = Array.isArray(cfg.includeDays) && cfg.includeDays.length > 0
    ? cfg.includeDays
    : [1, 2, 3, 4, 5, 6];
  if (!allowedDays.includes(clock.weekdayIndex)) return false;

  const holidays = new Set<string>(PY_FIXED_HOLIDAYS);
  const envExtras = parseHolidayList();
  for (const h of envExtras) holidays.add(h.trim());
  for (const h of extraHolidays || []) {
    if (h?.trim()) holidays.add(h.trim());
  }
  if (holidays.has(clock.mmDd) || holidays.has(clock.dateKey)) return false;

  const [hh, mm] = cfg.sendTime.split(":").map(Number);
  const targetMinutes = hh * 60 + mm;
  return clock.totalMinutes >= targetMinutes && clock.totalMinutes < targetMinutes + 60;
}

function hasValidGps(contact?: DispatchDealItem["contact"]): boolean {
  return (
    typeof contact?.latitude === "number" &&
    Number.isFinite(contact.latitude) &&
    typeof contact?.longitude === "number" &&
    Number.isFinite(contact.longitude)
  );
}

function buildDealZoneHaystack(deal: DispatchDealItem): string {
  return [
    deal.name,
    deal.notes,
    deal.contact?.address,
    deal.contact?.locationName,
    ...(deal.tags || []),
  ]
    .filter(Boolean)
    .join(" ");
}

export function classifyDispatchDeals(
  deals: DispatchDealItem[],
  deliveryZones: DeliveryZonesConfig = DEFAULT_DELIVERY_ZONES_CONFIG,
): DispatchClassification {
  const deliveryReady: DispatchDealItem[] = [];
  const groupedZone: DispatchDealItem[] = [];
  const encomiendas: DispatchDealItem[] = [];
  const missingGps: DispatchDealItem[] = [];

  for (const deal of deals) {
    const haystack = buildDealZoneHaystack(deal);
    const hasGroupedTag = (deal.tags || []).some((t) => /zona-alejada/i.test(t));
    const zoneMatch = matchDeliveryZone(haystack, deliveryZones);

    if (ENCOMIENDA_RE.test(haystack)) {
      encomiendas.push(deal);
    } else if (hasGroupedTag || zoneMatch.zone === "grouped") {
      groupedZone.push(deal);
    } else if (hasValidGps(deal.contact)) {
      deliveryReady.push(deal);
    } else {
      missingGps.push(deal);
    }
  }

  groupedZone.sort((a, b) => {
    const cityA = matchDeliveryZone(buildDealZoneHaystack(a), deliveryZones).matchedCity || "";
    const cityB = matchDeliveryZone(buildDealZoneHaystack(b), deliveryZones).matchedCity || "";
    return cityA.localeCompare(cityB, "es");
  });

  return { deliveryReady, groupedZone, encomiendas, missingGps };
}

function formatGs(value: number): string {
  return `${Math.round(Number(value || 0)).toLocaleString("es-PY")} Gs.`;
}

function formatDealLineText(idx: number, deal: DispatchDealItem): string {
  const name = (deal.contact?.name || "").trim() || (deal.contact?.phone || "Cliente");
  const digits = (deal.contact?.phone || "").replace(/\D/g, "");
  const phoneLabel = digits ? `+${digits}` : "";
  const amount = deal.value > 0 ? formatGs(deal.value) : "A confirmar";
  const maps = hasValidGps(deal.contact)
    ? `https://www.google.com/maps?q=${deal.contact!.latitude},${deal.contact!.longitude}`
    : null;
  const ref = [deal.contact?.locationName, deal.contact?.address].filter(Boolean).join(" · ");

  const lines = [`${idx}. *${name}*${phoneLabel ? ` (${phoneLabel})` : ""}`];
  lines.push(`   • ${deal.name} — *${amount}*`);
  if (maps) lines.push(`   📍 ${maps}`);
  if (ref) lines.push(`   🏠 ${ref}`);
  return lines.join("\n");
}

function formatDealLineHtml(idx: number, deal: DispatchDealItem): string {
  const name = escapeTelegramHtml((deal.contact?.name || "").trim() || (deal.contact?.phone || "Cliente"));
  const digits = (deal.contact?.phone || "").replace(/\D/g, "");
  const phoneLabel = digits ? ` (<code>+${digits}</code>)` : "";
  const amount = deal.value > 0 ? formatGs(deal.value) : "A confirmar";
  const hasGps = hasValidGps(deal.contact);
  const maps = hasGps
    ? `https://www.google.com/maps?q=${deal.contact!.latitude},${deal.contact!.longitude}`
    : null;
  const ref = [deal.contact?.locationName, deal.contact?.address].filter(Boolean).join(" · ");

  const lines = [`${idx}. <b>${name}</b>${phoneLabel}`];
  lines.push(`   • ${escapeTelegramHtml(deal.name)} — <b>${escapeTelegramHtml(amount)}</b>`);
  if (maps) lines.push(`   📍 <a href="${maps}">Ver en Google Maps</a>`);
  if (ref) lines.push(`   🏠 ${escapeTelegramHtml(ref)}`);
  return lines.join("\n");
}

function chunkLines(lines: string[], maxLen = MAX_TELEGRAM_LEN): string[] {
  const chunks: string[] = [];
  let current = "";
  for (const line of lines) {
    const candidate = current ? `${current}\n${line}` : line;
    if (candidate.length > maxLen && current) {
      chunks.push(current);
      current = line;
    } else {
      current = candidate;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export function formatDailyDispatch(
  deals: DispatchDealItem[],
  options: { dateLabel: string; appUrl: string; deliveryZones?: DeliveryZonesConfig },
): {
  classification: DispatchClassification;
  summary: DispatchSummary;
  whatsappText: string;
  telegramParts: string[];
  buttons?: TelegramInlineButton[][];
} {
  const classification = classifyDispatchDeals(deals, options.deliveryZones);
  const deliveryTotalGs = classification.deliveryReady.reduce((sum, d) => sum + Number(d.value || 0), 0);
  const groupedZoneTotalGs = classification.groupedZone.reduce((sum, d) => sum + Number(d.value || 0), 0);
  const encomiendaTotalGs = classification.encomiendas.reduce((sum, d) => sum + Number(d.value || 0), 0);
  const summary: DispatchSummary = {
    totalDeals: deals.length,
    deliveryCount: classification.deliveryReady.length,
    deliveryTotalGs,
    groupedZoneCount: classification.groupedZone.length,
    groupedZoneTotalGs,
    encomiendaCount: classification.encomiendas.length,
    encomiendaTotalGs,
    missingGpsCount: classification.missingGps.length,
  };

  if (deals.length === 0) {
    const emptyWa = `📦 *PLANILLA DE REPARTO — ${options.dateLabel}*\n\nNo hay pedidos abiertos para repartir en este momento.`;
    const emptyHtml = `📦 <b>PLANILLA DE REPARTO — ${escapeTelegramHtml(options.dateLabel)}</b>\n\nNo hay pedidos abiertos para repartir en este momento.`;
    const cleanUrl = (options.appUrl || resolveAppUrl()).replace(/\/+$/, "");
    const buttons = /^https?:\/\/(?!localhost\b|127\.0\.0\.1\b)/i.test(cleanUrl)
      ? [[{ text: "📋 Abrir Ventas en CRM", url: `${cleanUrl}/pipeline` }]]
      : undefined;
    return {
      classification,
      summary,
      whatsappText: emptyWa,
      telegramParts: [emptyHtml],
      buttons,
    };
  }

  const waSections: string[] = [`📦 *PLANILLA DE REPARTO — ${options.dateLabel}*`];
  const tgLines: string[] = [`📦 <b>PLANILLA DE REPARTO — ${escapeTelegramHtml(options.dateLabel)}</b>`];

  if (classification.deliveryReady.length > 0) {
    waSections.push(
      `\n🚚 *DELIVERY ASUNCIÓN Y ALREDEDORES (${classification.deliveryReady.length})*`,
      ...classification.deliveryReady.map((d, i) => formatDealLineText(i + 1, d)),
      `💰 *Total a rendir delivery:* ${formatGs(deliveryTotalGs)}`,
    );
    tgLines.push(
      "",
      `🚚 <b>DELIVERY ASUNCIÓN Y ALREDEDORES (${classification.deliveryReady.length})</b>`,
      ...classification.deliveryReady.map((d, i) => formatDealLineHtml(i + 1, d)),
      `💰 <b>Total a rendir delivery:</b> ${escapeTelegramHtml(formatGs(deliveryTotalGs))}`,
    );
  }

  if (classification.groupedZone.length > 0) {
    waSections.push(
      `\n📍 *ZONA ALEJADA — AGRUPAR RUTA (${classification.groupedZone.length})*`,
      ...classification.groupedZone.map((d, i) => formatDealLineText(i + 1, d)),
      `💰 *Total zona alejada:* ${formatGs(groupedZoneTotalGs)}`,
    );
    tgLines.push(
      "",
      `📍 <b>ZONA ALEJADA — AGRUPAR RUTA (${classification.groupedZone.length})</b>`,
      ...classification.groupedZone.map((d, i) => formatDealLineHtml(i + 1, d)),
      `💰 <b>Total zona alejada:</b> ${escapeTelegramHtml(formatGs(groupedZoneTotalGs))}`,
    );
  }

  if (classification.encomiendas.length > 0) {
    waSections.push(
      `\n📬 *ENCOMIENDAS AL INTERIOR (${classification.encomiendas.length})*`,
      ...classification.encomiendas.map((d, i) => formatDealLineText(i + 1, d)),
      `💳 *Total encomiendas:* ${formatGs(encomiendaTotalGs)}`,
    );
    tgLines.push(
      "",
      `📬 <b>ENCOMIENDAS AL INTERIOR (${classification.encomiendas.length})</b>`,
      ...classification.encomiendas.map((d, i) => formatDealLineHtml(i + 1, d)),
      `💳 <b>Total encomiendas:</b> ${escapeTelegramHtml(formatGs(encomiendaTotalGs))}`,
    );
  }

  if (classification.missingGps.length > 0) {
    waSections.push(
      `\n⚠️ *PENDIENTES DE UBICACIÓN GPS (${classification.missingGps.length})*`,
      ...classification.missingGps.map((d, i) => formatDealLineText(i + 1, d)),
    );
    tgLines.push(
      "",
      `⚠️ <b>PENDIENTES DE UBICACIÓN GPS (${classification.missingGps.length})</b>`,
      ...classification.missingGps.map((d, i) => formatDealLineHtml(i + 1, d)),
    );
  }

  const cleanUrl = (options.appUrl || resolveAppUrl()).replace(/\/+$/, "");
  const buttons = /^https?:\/\/(?!localhost\b|127\.0\.0\.1\b)/i.test(cleanUrl)
    ? [[{ text: "📋 Abrir Ventas en CRM", url: `${cleanUrl}/pipeline` }]]
    : undefined;

  return {
    classification,
    summary,
    whatsappText: waSections.join("\n").trim(),
    telegramParts: chunkLines(tgLines),
    buttons,
  };
}

function configKey(orgId: string) {
  return `${DISPATCH_CONFIG_PREFIX}${orgId || "default"}`;
}

export async function getDispatchConfig(orgId: string): Promise<DispatchConfig> {
  const row = await prisma.setting.findUnique({ where: { key: configKey(orgId) } });
  const defaults: DispatchConfig = {
    enabled: true,
    sendTime: "13:05",
    cutoffTime: "13:00",
    autoTransitMinutes: 0,
    includeDays: [1, 2, 3, 4, 5, 6],
    lastSentDate: null,
    closedDate: null,
    closedAt: null,
  };
  if (!row?.value) return defaults;
  try {
    const parsed = JSON.parse(row.value) as Partial<DispatchConfig>;
    const rawAuto = Number(parsed.autoTransitMinutes);
    return {
      enabled: parsed.enabled !== false,
      sendTime: isValidSendTime(parsed.sendTime || "") ? parsed.sendTime! : "13:05",
      cutoffTime: isValidSendTime(parsed.cutoffTime || "") ? parsed.cutoffTime! : "13:00",
      autoTransitMinutes: Number.isFinite(rawAuto) ? Math.max(0, Math.min(180, Math.round(rawAuto))) : 0,
      includeDays: Array.isArray(parsed.includeDays) && parsed.includeDays.length > 0
        ? parsed.includeDays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
        : [1, 2, 3, 4, 5, 6],
      lastSentDate: typeof parsed.lastSentDate === "string" ? parsed.lastSentDate : null,
      closedDate: typeof parsed.closedDate === "string" ? parsed.closedDate : null,
      closedAt: typeof parsed.closedAt === "string" ? parsed.closedAt : null,
    };
  } catch {
    return defaults;
  }
}

export async function saveDispatchConfig(
  orgId: string,
  input: Partial<Pick<DispatchConfig, "enabled" | "sendTime" | "cutoffTime" | "autoTransitMinutes" | "includeDays" | "lastSentDate" | "closedDate" | "closedAt">>,
): Promise<DispatchConfig> {
  const existing = await getDispatchConfig(orgId);
  if (input.sendTime !== undefined && !isValidSendTime(input.sendTime)) {
    throw new Error("Horario de planilla inválido. Usá formato HH:MM (ej: 13:05).");
  }
  if (input.cutoffTime !== undefined && !isValidSendTime(input.cutoffTime)) {
    throw new Error("Horario de cierre de despacho inválido. Usá formato HH:MM (ej: 13:00).");
  }
  let autoTransitMinutes = existing.autoTransitMinutes;
  if (input.autoTransitMinutes !== undefined) {
    const n = Number(input.autoTransitMinutes);
    if (!Number.isFinite(n) || n < 0 || n > 180) {
      throw new Error("Los minutos de espera para despacho deben estar entre 0 y 180.");
    }
    autoTransitMinutes = Math.round(n);
  }

  const next: DispatchConfig = {
    enabled: typeof input.enabled === "boolean" ? input.enabled : existing.enabled,
    sendTime: input.sendTime ? input.sendTime.trim() : existing.sendTime,
    cutoffTime: input.cutoffTime ? input.cutoffTime.trim() : existing.cutoffTime,
    autoTransitMinutes,
    includeDays: Array.isArray(input.includeDays)
      ? Array.from(new Set(input.includeDays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))).sort()
      : existing.includeDays,
    lastSentDate: input.lastSentDate !== undefined ? input.lastSentDate : existing.lastSentDate,
    closedDate: input.closedDate !== undefined ? input.closedDate : existing.closedDate,
    closedAt: input.closedAt !== undefined ? input.closedAt : existing.closedAt,
  };

  await prisma.setting.upsert({
    where: { key: configKey(orgId) },
    create: { key: configKey(orgId), value: JSON.stringify(next) },
    update: { value: JSON.stringify(next) },
  });

  return next;
}

/**
 * En días hábiles, mueve a "Listo para Despacho" los pedidos reprogramados cuya
 * fecha concreta ya llegó (<= hoy) y que ya tienen GPS en zona delivery normal.
 */
export async function promoteDueRescheduledDeals(
  orgId: string,
  now = new Date(),
  extraHolidayList?: string[],
): Promise<number> {
  const clock = getParaguayClockNow(now);
  const extraHolidays = parseHolidayList();
  for (const h of extraHolidayList || []) {
    if (h?.trim()) extraHolidays.add(h.trim());
  }
  const isHoliday =
    PY_FIXED_HOLIDAYS.has(clock.mmDd) || extraHolidays.has(clock.mmDd) || extraHolidays.has(clock.dateKey);
  if (isHoliday || clock.weekdayIndex === 0) return 0;

  const openDeals = await prisma.deal.findMany({
    where: {
      ...(orgId ? { orgId } : {}),
      status: "OPEN",
      expectedCloseDate: { not: null },
    },
    include: { contact: { select: { latitude: true, longitude: true } } },
  });

  let promoted = 0;
  for (const deal of openDeals) {
    const tags = deal.tags || [];
    const lower = tags.map((t) => t.toLowerCase());
    if (!lower.includes(TAG_RESCHEDULED)) continue;
    if (lower.includes(TAG_IN_TRANSIT) || lower.includes(TAG_UNDATED_DEFER)) continue;
    if (lower.some((t) => /encomienda|zona-alejada/i.test(t))) continue;
    if (deal.contact?.latitude == null) continue;
    if (!deal.expectedCloseDate || getParaguayDateKey(deal.expectedCloseDate) > clock.dateKey) continue;

    const nextTags = tags.filter((t) => t.toLowerCase() !== TAG_RESCHEDULED && !/falta[- ]?gps/i.test(t));
    if (!nextTags.some((t) => t.toLowerCase() === TAG_HUMAN_RECONFIRMED)) {
      nextTags.push(TAG_HUMAN_RECONFIRMED);
    }
    await prisma.deal.update({
      where: { id: deal.id },
      data: { tags: nextTags },
    });
    promoted += 1;
  }
  return promoted;
}

/**
 * Promueve a "En Camino / Despachado" todos los pedidos de delivery listos para HOY
 * (con GPS, sin reprogramar, no encomienda ni zona alejada), guardando despachado-at:<ISO>
 * para que el auto-ganado de 24h cuente desde la salida real a reparto.
 */
export const DEFAULT_DISPATCH_OUT_TEMPLATE =
  "¡Hola {nombre}! 🚚 Te avisamos que tu pedido de *{producto}* ya salió en la ruta de hoy por la tarde. El repartidor hace recorrido por zonas y se va a comunicar contigo antes de llegar. ¡Gracias por tu paciencia!";

function extractCleanFirstName(name?: string | null): string {
  const clean = String(name || "").trim();
  if (!clean || isGenericOrEmojiContactName(clean)) return "";
  const first = clean.split(/\s+/)[0] || "";
  return first.replace(/[^\p{L}'-]/gu, "").trim();
}

function cleanProductLabelForMessage(productName?: string | null): string {
  const cleaned = String(productName || "")
    .replace(/\s*\(revisar\s+pedido\)\s*/gi, "")
    .trim();
  return cleaned || "tu compra";
}

function applyMessageTemplate(
  template: string,
  firstName: string,
  productLabel: string,
): string {
  return template
    .replace(/\{nombre\}/gi, firstName)
    .replace(/\{producto\}/gi, productLabel)
    .replace(/¡Hola\s+([!.,])/g, "¡Hola$1")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

export function buildDispatchOutForDeliveryMessage(params: {
  contactName?: string | null;
  productName?: string | null;
  template?: string | null;
}): string {
  const firstName = extractCleanFirstName(params.contactName);
  const productLabel = cleanProductLabelForMessage(params.productName);
  const tpl = params.template?.trim() || DEFAULT_DISPATCH_OUT_TEMPLATE;
  return applyMessageTemplate(tpl, firstName, productLabel);
}

export function buildCancelApologyMessage(params: {
  contactName?: string | null;
  productName?: string | null;
}): string {
  const firstName = extractCleanFirstName(params.contactName);
  const productLabel = cleanProductLabelForMessage(params.productName);
  const tpl =
    "¡Hola {nombre}! Te pedimos mil disculpas por la demora de hoy con el delivery 🙏 Hoy tuvimos una ruta muy cargada y sabemos que tu tiempo vale mucho.\n\nSi más adelante querés volver a coordinar tu *{producto}* para otro día (por la tarde, el repartidor se comunica antes de llegar), escribinos nomás y lo agendamos con gusto. ¡Disculpá las molestias!";
  return applyMessageTemplate(tpl, firstName, productLabel);
}

export function buildRescheduleNoticeMessage(params: {
  contactName?: string | null;
  productName?: string | null;
  dateStr: string;
  now?: Date;
}): string {
  const firstName = extractCleanFirstName(params.contactName);
  const productLabel = cleanProductLabelForMessage(params.productName);
  const now = params.now || new Date();
  const todayClock = getParaguayClockNow(now);
  const cleanDate = String(params.dateStr || "").trim().slice(0, 10);
  let dateLabel = cleanDate;
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    const [ty, tm, td] = todayClock.dateKey.split("-").map(Number);
    const [dy, dm, dd] = cleanDate.split("-").map(Number);
    const diffDays = Math.round(
      (Date.UTC(dy, dm - 1, dd) - Date.UTC(ty, tm - 1, td)) / (24 * 60 * 60 * 1000),
    );
    if (diffDays === 1) {
      dateLabel = "mañana";
    } else if (diffDays === 0) {
      dateLabel = "hoy";
    } else {
      const targetDate = new Date(Date.UTC(dy, dm - 1, dd, 15, 0, 0));
      const weekday = new Intl.DateTimeFormat("es-PY", {
        timeZone: "America/Asuncion",
        weekday: "long",
      }).format(targetDate);
      dateLabel = `el ${weekday} ${String(dd).padStart(2, "0")}/${String(dm).padStart(2, "0")}`;
    }
  }
  const tpl =
    "¡Hola {nombre}! 📅 Te confirmamos que reagendamos tu pedido de *{producto}* para *{fecha}* por la tarde (el repartidor se va a comunicar contigo antes de llegar). ¡Gracias!";
  return applyMessageTemplate(tpl.replace(/\{fecha\}/gi, dateLabel), firstName, productLabel);
}

export async function sendDealNotificationWhatsApp(
  params: {
    contactId: string;
    phone: string;
    orgId?: string | null;
    text: string;
  },
  deps?: {
    isBlacklisted?: (contactId: string) => Promise<boolean>;
    canSendFreeForm?: typeof canSendFreeForm;
    resolveEngine?: typeof resolveEngine;
  },
): Promise<{ sent: boolean; skippedReason?: "blacklisted" | "window_closed" | "send_failed"; messageId?: string }> {
  const checkBlacklisted = deps?.isBlacklisted || isBlacklisted;
  if (await checkBlacklisted(params.contactId).catch(() => false)) {
    return { sent: false, skippedReason: "blacklisted" };
  }

  const checkWindow = deps?.canSendFreeForm || canSendFreeForm;
  const window = await checkWindow(params.contactId).catch(() => ({ allowed: false }));
  if (!window.allowed) {
    return { sent: false, skippedReason: "window_closed" };
  }

  const getEngine = deps?.resolveEngine || resolveEngine;
  const engine = getEngine();
  const res = await engine.sendTextWithId(params.phone, params.text);
  if (!res.ok) {
    return { sent: false, skippedReason: "send_failed" };
  }

  trackOutbound(params.contactId).catch(() => {});
  const conv = await prisma.conversation
    .findFirst({
      where: {
        contactId: params.contactId,
        status: { in: ["active", "waiting_agent"] },
      },
      orderBy: { updatedAt: "desc" },
      select: { id: true },
    })
    .catch(() => null);

  let messageId: string | undefined;
  if (conv) {
    try {
      const msg = await prisma.message.create({
        data: {
          conversationId: conv.id,
          direction: "outbound",
          type: "text",
          content: params.text,
          externalId: res.wamid || null,
        },
      });
      messageId = msg.id;
      getIo().emit("message:new", { ...msg, timestamp: msg.timestamp.toISOString() });
    } catch {}
  }

  return { sent: true, ...(messageId ? { messageId } : {}) };
}

const CANCEL_APOLOGY_QUEUE_PREFIX = "cancel_apology_queue_";
const MAX_APOLOGY_QUEUE_LEN = 200;
export const DEFAULT_APOLOGY_DELAY_HOURS = 3;

export interface ScheduledApologyTask {
  id: string;
  dealId: string;
  orgId: string;
  contactId: string;
  phone: string;
  text: string;
  dueAt: string;
  status: "pending" | "sent" | "skipped";
  skippedReason?: string;
  createdAt: string;
  processedAt?: string;
}

function apologyQueueKey(orgId?: string | null): string {
  return `${CANCEL_APOLOGY_QUEUE_PREFIX}${orgId || "default"}`;
}

async function readApologyQueue(orgId?: string | null): Promise<ScheduledApologyTask[]> {
  const row = await prisma.setting.findUnique({ where: { key: apologyQueueKey(orgId) } });
  if (!row?.value) return [];
  try {
    const parsed = JSON.parse(row.value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeApologyQueue(orgId: string | null | undefined, tasks: ScheduledApologyTask[]): Promise<void> {
  const trimmed = tasks.slice(-MAX_APOLOGY_QUEUE_LEN);
  const key = apologyQueueKey(orgId);
  await prisma.setting.upsert({
    where: { key },
    create: { key, value: JSON.stringify(trimmed) },
    update: { value: JSON.stringify(trimmed) },
  });
}

export function computeDelayedApologyDueAt(
  now = new Date(),
  delayHours = DEFAULT_APOLOGY_DELAY_HOURS,
): { dueAt: Date; scheduledLabel: string } {
  const candidate = new Date(now.getTime() + delayHours * 60 * 60 * 1000);
  const clock = getParaguayClockNow(candidate);
  let dueAt = candidate;

  if (clock.hour >= 20 || clock.hour < 9) {
    const [cy, cm, cd] = clock.dateKey.split("-").map(Number);
    const pyOffsetMs =
      Date.UTC(cy, cm - 1, cd, clock.hour, clock.minute) -
      Math.floor(candidate.getTime() / 60000) * 60000;
    const targetDayOffset = clock.hour >= 20 ? 1 : 0;
    dueAt = new Date(Date.UTC(cy, cm - 1, cd + targetDayOffset, 9, 0) - pyOffsetMs);
  }

  const dueClock = getParaguayClockNow(dueAt);
  const nowKey = getParaguayDateKey(now);
  const hh = String(dueClock.hour).padStart(2, "0");
  const mm = String(dueClock.minute).padStart(2, "0");
  const scheduledLabel =
    dueClock.dateKey === nowKey
      ? `hoy a las ${hh}:${mm} hs`
      : `mañana a las ${hh}:${mm} hs`;

  return { dueAt, scheduledLabel };
}

export async function scheduleCancelApology(
  params: {
    dealId: string;
    contactId: string;
    phone: string;
    orgId?: string | null;
    text: string;
    delayHours?: number;
    now?: Date;
  },
  deps?: { isBlacklisted?: (contactId: string) => Promise<boolean> },
): Promise<{
  scheduled: boolean;
  dueAt?: string;
  scheduledLabel?: string;
  skippedReason?: "blacklisted";
}> {
  const checkBl = deps?.isBlacklisted || isBlacklisted;
  if (await checkBl(params.contactId).catch(() => false)) {
    return { scheduled: false, skippedReason: "blacklisted" };
  }

  const now = params.now || new Date();
  const { dueAt, scheduledLabel } = computeDelayedApologyDueAt(now, params.delayHours);
  const orgId = params.orgId || "default";

  const queue = await readApologyQueue(orgId);
  const filtered = queue.filter(
    (t) => !(t.status === "pending" && (t.dealId === params.dealId || t.contactId === params.contactId)),
  );
  filtered.push({
    id: `${params.dealId}:${now.getTime()}`,
    dealId: params.dealId,
    orgId,
    contactId: params.contactId,
    phone: params.phone,
    text: params.text,
    dueAt: dueAt.toISOString(),
    status: "pending",
    createdAt: now.toISOString(),
  });
  await writeApologyQueue(orgId, filtered);

  return { scheduled: true, dueAt: dueAt.toISOString(), scheduledLabel };
}

let apologyQueueRunning = false;

export async function checkScheduledCancelApologies(
  now = new Date(),
): Promise<{ sent: number; skipped: number }> {
  if (apologyQueueRunning) return { sent: 0, skipped: 0 };
  apologyQueueRunning = true;
  let sent = 0;
  let skipped = 0;

  try {
    const rows = await prisma.setting.findMany({
      where: { key: { startsWith: CANCEL_APOLOGY_QUEUE_PREFIX } },
    });

    for (const row of rows) {
      const orgId = row.key.slice(CANCEL_APOLOGY_QUEUE_PREFIX.length);
      try {
        const { getHandoffPolicyConfig, isDateInVacation } = await import("./ai.service");
        const policy = await getHandoffPolicyConfig(orgId).catch(() => null);
        if (policy && isDateInVacation(getParaguayClockNow(now).dateKey, policy, now)) {
          continue;
        }
      } catch {}
      let queue: ScheduledApologyTask[] = [];
      try {
        const parsed = JSON.parse(row.value);
        if (!Array.isArray(parsed)) continue;
        queue = parsed;
      } catch {
        continue;
      }

      const dueTasks = queue.filter(
        (t) => t.status === "pending" && new Date(t.dueAt).getTime() <= now.getTime(),
      );
      if (dueTasks.length === 0) continue;

      let changed = false;
      for (const task of dueTasks.slice(0, 20)) {
        try {
          if (await isBlacklisted(task.contactId).catch(() => false)) {
            task.status = "skipped";
            task.skippedReason = "blacklisted";
            task.processedAt = now.toISOString();
            changed = true;
            skipped += 1;
            continue;
          }

          const deal = await prisma.deal
            .findUnique({ where: { id: task.dealId }, select: { status: true } })
            .catch(() => null);
          if (deal && deal.status !== "LOST") {
            task.status = "skipped";
            task.skippedReason = "deal_reopened";
            task.processedAt = now.toISOString();
            changed = true;
            skipped += 1;
            continue;
          }

          const replied = await prisma.message
            .findFirst({
              where: {
                direction: "inbound",
                timestamp: { gt: new Date(task.createdAt) },
                conversation: { contactId: task.contactId },
              },
              select: { id: true },
            })
            .catch(() => null);
          if (replied) {
            task.status = "skipped";
            task.skippedReason = "customer_replied";
            task.processedAt = now.toISOString();
            changed = true;
            skipped += 1;
            continue;
          }

          const res = await sendDealNotificationWhatsApp({
            contactId: task.contactId,
            phone: task.phone,
            orgId: task.orgId || orgId,
            text: task.text,
          });
          if (res.sent) {
            task.status = "sent";
            sent += 1;
          } else {
            task.status = "skipped";
            task.skippedReason = res.skippedReason || "send_failed";
            skipped += 1;
          }
          task.processedAt = now.toISOString();
          changed = true;
        } catch {
          task.status = "skipped";
          task.skippedReason = "send_failed";
          task.processedAt = now.toISOString();
          changed = true;
          skipped += 1;
        }
      }

      if (changed) {
        await writeApologyQueue(orgId, queue);
      }
    }
  } finally {
    apologyQueueRunning = false;
  }

  return { sent, skipped };
}

async function promoteReadyDealsForTodayWithDetails(
  orgId: string,
  now = new Date(),
  options?: { cutoffMinutes?: number },
): Promise<{
  promotedCount: number;
  promotedDeals: Array<{ id: string; name: string; contact: { id: string; name: string | null; phone: string } | null }>;
}> {
  const clock = getParaguayClockNow(now);
  const openDeals = await prisma.deal.findMany({
    where: { ...(orgId ? { orgId } : {}), status: "OPEN" },
    include: {
      contact: {
        select: { id: true, name: true, phone: true, latitude: true, longitude: true, address: true, locationName: true },
      },
    },
  });

  const promotedDeals: Array<{ id: string; name: string; contact: { id: string; name: string | null; phone: string } | null }> = [];
  for (const deal of openDeals) {
    const tags = deal.tags || [];
    const lower = tags.map((t) => t.toLowerCase());
    if (lower.includes(TAG_IN_TRANSIT)) continue;
    if (
      lower.includes(TAG_RESCHEDULED) ||
      lower.includes(TAG_UNDATED_DEFER) ||
      lower.includes(TAG_MANUAL_REVIEW) ||
      lower.includes(TAG_REVIEW_ORDER)
    ) {
      continue;
    }
    if (lower.some((t) => /encomienda|zona-alejada/i.test(t))) continue;
    if (isEncomiendaText(`${deal.name || ""} ${deal.notes || ""} ${deal.contact?.address || ""} ${deal.contact?.locationName || ""}`)) continue;
    if (deal.contact?.latitude == null) continue;
    if (deal.expectedCloseDate && getParaguayDateKey(deal.expectedCloseDate) > clock.dateKey) continue;
    if (
      typeof options?.cutoffMinutes === "number" &&
      getParaguayDateKey(deal.createdAt) === clock.dateKey &&
      getParaguayClockNow(deal.createdAt).totalMinutes >= options.cutoffMinutes
    ) {
      continue;
    }

    const isReady =
      lower.includes(TAG_HUMAN_RECONFIRMED) ||
      deal.source === "whatsapp_bot" ||
      lower.some((t) => /pedido-bot/i.test(t));
    if (!isReady) continue;

    let nextTags = tags.filter((t) => !/falta[- ]?gps/i.test(t));
    if (!lower.includes(TAG_HUMAN_RECONFIRMED)) {
      nextTags.push(TAG_HUMAN_RECONFIRMED);
    }
    nextTags.push(TAG_IN_TRANSIT);
    nextTags = withDispatchTimestamp(nextTags, now);

    await prisma.deal.update({
      where: { id: deal.id },
      data: { tags: nextTags },
    });
    promotedDeals.push({
      id: deal.id,
      name: deal.name,
      contact: deal.contact
        ? { id: deal.contact.id, name: deal.contact.name, phone: deal.contact.phone }
        : null,
    });
  }
  return { promotedCount: promotedDeals.length, promotedDeals };
}

export async function promoteReadyDealsForTodayToInTransit(
  orgId: string,
  now = new Date(),
  options?: { cutoffMinutes?: number },
): Promise<number> {
  const res = await promoteReadyDealsForTodayWithDetails(orgId, now, options);
  return res.promotedCount;
}

export async function markDispatchClosedToday(
  orgId: string,
  options?: { promoteReconfirmed?: boolean; notifyCustomers?: boolean; messageTemplate?: string; now?: Date },
): Promise<{
  config: DispatchConfig;
  status: DispatchWindowStatus;
  promotedCount: number;
  notifiedCount: number;
  skippedWindowCount: number;
  skippedBlacklistCount: number;
}> {
  const now = options?.now || new Date();
  const clock = getParaguayClockNow(now);
  const config = await saveDispatchConfig(orgId, {
    closedDate: clock.dateKey,
    closedAt: now.toISOString(),
  });

  const promoted =
    options?.promoteReconfirmed !== false
      ? await promoteReadyDealsForTodayWithDetails(orgId, now)
      : { promotedCount: 0, promotedDeals: [] };

  let notifiedCount = 0;
  let skippedWindowCount = 0;
  let skippedBlacklistCount = 0;
  if (options?.notifyCustomers && promoted.promotedDeals.length > 0) {
    const seenContactIds = new Set<string>();
    for (const deal of promoted.promotedDeals) {
      if (!deal.contact?.id || !deal.contact?.phone || seenContactIds.has(deal.contact.id)) continue;
      seenContactIds.add(deal.contact.id);
      const text = buildDispatchOutForDeliveryMessage({
        contactName: deal.contact.name,
        productName: deal.name,
        template: options.messageTemplate,
      });
      const sendRes = await sendDealNotificationWhatsApp({
        contactId: deal.contact.id,
        phone: deal.contact.phone,
        orgId,
        text,
      }).catch(() => ({ sent: false, skippedReason: "send_failed" as const }));
      if (sendRes.sent) notifiedCount += 1;
      else if (sendRes.skippedReason === "window_closed") skippedWindowCount += 1;
      else if (sendRes.skippedReason === "blacklisted") skippedBlacklistCount += 1;
      await new Promise((r) => setTimeout(r, 300));
    }
  }

  return {
    config,
    status: getDispatchWindowStatus(config, now),
    promotedCount: promoted.promotedCount,
    notifiedCount,
    skippedWindowCount,
    skippedBlacklistCount,
  };
}

export async function reopenDispatchToday(
  orgId: string,
  now = new Date(),
): Promise<{ config: DispatchConfig; status: DispatchWindowStatus }> {
  const config = await saveDispatchConfig(orgId, {
    closedDate: null,
    closedAt: null,
  });
  return { config, status: getDispatchWindowStatus(config, now) };
}

async function loadOpenDealsForOrg(orgId: string): Promise<DispatchDealItem[]> {
  return prisma.deal.findMany({
    where: {
      ...(orgId ? { orgId } : {}),
      status: "OPEN",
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
        },
      },
    },
    orderBy: [{ createdAt: "asc" }],
  });
}

export async function getDailyDispatchPreview(orgId: string, now = new Date()) {
  const clock = getParaguayClockNow(now);
  const [deals, config, deliveryZones] = await Promise.all([
    loadOpenDealsForOrg(orgId),
    getDispatchConfig(orgId),
    getDeliveryZonesConfig(orgId).catch(() => DEFAULT_DELIVERY_ZONES_CONFIG),
  ]);
  const formatted = formatDailyDispatch(deals, {
    dateLabel: clock.displayDate,
    appUrl: resolveAppUrl(),
    deliveryZones,
  });
  return {
    dateLabel: clock.displayDate,
    config,
    ...formatted,
  };
}

export async function sendDailyDispatchNow(
  orgId: string,
  options?: { isScheduled?: boolean; now?: Date },
) {
  const now = options?.now || new Date();
  const clock = getParaguayClockNow(now);
  const [tgCfg, deals, deliveryZones] = await Promise.all([
    getRawTelegramConfig(orgId),
    loadOpenDealsForOrg(orgId),
    getDeliveryZonesConfig(orgId).catch(() => DEFAULT_DELIVERY_ZONES_CONFIG),
  ]);

  const formatted = formatDailyDispatch(deals, {
    dateLabel: clock.displayDate,
    appUrl: resolveAppUrl(),
    deliveryZones,
  });

  if (options?.isScheduled && deals.length === 0) {
    await saveDispatchConfig(orgId, { lastSentDate: clock.dateKey });
    return {
      ok: true,
      sent: 0,
      skippedEmpty: true,
      errors: [] as string[],
      summary: formatted.summary,
      whatsappText: formatted.whatsappText,
      sentAt: now.toISOString(),
    };
  }

  const ordersTarget = resolveOrdersDeliveryTarget(tgCfg);
  if (!ordersTarget.botToken) {
    throw new Error("Falta configurar el bot de Telegram.");
  }
  if (ordersTarget.chatIds.length === 0) {
    throw new Error("No hay chats de Telegram vinculados para recibir la planilla.");
  }

  let sentCount = 0;
  const errors: string[] = [];

  for (const chatId of ordersTarget.chatIds) {
    let chatOk = true;
    for (let i = 0; i < formatted.telegramParts.length; i += 1) {
      const part = formatted.telegramParts[i];
      const isLast = i === formatted.telegramParts.length - 1;
      const res = await sendTelegramHtml(
        ordersTarget.botToken,
        chatId,
        part,
        isLast ? formatted.buttons : undefined,
      );
      if (!res.ok) {
        chatOk = false;
        errors.push(`${chatId}: ${res.error || "Error al enviar"}`);
        break;
      }
    }
    if (chatOk) sentCount += 1;
  }

  if (sentCount > 0) {
    await saveDispatchConfig(orgId, { lastSentDate: clock.dateKey }).catch(() => {});
    if (options?.isScheduled) {
      await promoteReadyDealsForTodayToInTransit(orgId, now).catch(() => {});
    }
  }

  return {
    ok: sentCount > 0,
    sent: sentCount,
    errors,
    summary: formatted.summary,
    whatsappText: formatted.whatsappText,
    sentAt: now.toISOString(),
  };
}

let dispatchCronRunning = false;

export async function checkScheduledDailyDispatches(now = new Date()): Promise<void> {
  if (dispatchCronRunning) return;
  dispatchCronRunning = true;
  try {
    const orgs = await prisma.organization.findMany({ select: { id: true } });
    for (const org of orgs) {
      try {
        const { expandVacationHolidayDates, getHandoffPolicyConfig } = await import("./ai.service");
        const policy = await getHandoffPolicyConfig(org.id).catch(() => null);
        const vacationHolidays = policy ? expandVacationHolidayDates(policy, now) : [];
        await promoteDueRescheduledDeals(org.id, now, vacationHolidays).catch(() => {});
        const [cfg, tgCfg] = await Promise.all([
          getDispatchConfig(org.id),
          getRawTelegramConfig(org.id),
        ]);
        const windowStatus = getDispatchWindowStatus(cfg, now, vacationHolidays);
        if (windowStatus.isWorkingDay && windowStatus.isCutoffPassed && !windowStatus.closedManuallyToday) {
          await promoteReadyDealsForTodayToInTransit(org.id, now, {
            cutoffMinutes: windowStatus.cutoffMinutes,
          }).catch(() => {});
        }
        if (!tgCfg.enabled || !tgCfg.botToken || tgCfg.chatIds.length === 0) continue;
        if (!shouldTriggerScheduledDispatch(cfg, now, vacationHolidays)) continue;
        await sendDailyDispatchNow(org.id, { isScheduled: true, now });
      } catch (err) {
        console.warn(`[DISPATCH] Error en envio programado org ${org.id}:`, (err as Error).message);
      }
    }
  } finally {
    dispatchCronRunning = false;
  }
}
