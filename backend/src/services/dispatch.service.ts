import prisma from "../lib/prisma";
import { parseHolidayList } from "./ai.service";
import {
  DEFAULT_DELIVERY_ZONES_CONFIG,
  getDeliveryZonesConfig,
  matchDeliveryZone,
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

const ENCOMIENDA_RE =
  /\b(encomienda|interior|agencia|concepci[oó]n|encarnaci[oó]n|ciudad\s+del\s+este|cde|pedro\s+juan|coronel\s+oviedo|caaguaz[uú]|villarrica|pilar|salto\s+del\s+guair[aá]|caacup[eé]|paraguar[ií]|san\s+pedro|horqueta|san\s+ignacio|santa\s+rita|hernandarias|minga\s+guaz[uú])\b/i;

export interface DispatchConfig {
  enabled: boolean;
  sendTime: string;
  includeDays: number[];
  lastSentDate: string | null;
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
  const extras = extraHolidays ? new Set(extraHolidays) : parseHolidayList();
  for (const h of extras) holidays.add(h.trim());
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
    includeDays: [1, 2, 3, 4, 5, 6],
    lastSentDate: null,
  };
  if (!row?.value) return defaults;
  try {
    const parsed = JSON.parse(row.value) as Partial<DispatchConfig>;
    return {
      enabled: parsed.enabled !== false,
      sendTime: isValidSendTime(parsed.sendTime || "") ? parsed.sendTime! : "13:05",
      includeDays: Array.isArray(parsed.includeDays) && parsed.includeDays.length > 0
        ? parsed.includeDays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
        : [1, 2, 3, 4, 5, 6],
      lastSentDate: typeof parsed.lastSentDate === "string" ? parsed.lastSentDate : null,
    };
  } catch {
    return defaults;
  }
}

export async function saveDispatchConfig(
  orgId: string,
  input: Partial<Pick<DispatchConfig, "enabled" | "sendTime" | "includeDays" | "lastSentDate">>,
): Promise<DispatchConfig> {
  const existing = await getDispatchConfig(orgId);
  if (input.sendTime !== undefined && !isValidSendTime(input.sendTime)) {
    throw new Error("Horario inválido. Usá formato HH:MM (ej: 13:05).");
  }

  const next: DispatchConfig = {
    enabled: typeof input.enabled === "boolean" ? input.enabled : existing.enabled,
    sendTime: input.sendTime ? input.sendTime.trim() : existing.sendTime,
    includeDays: Array.isArray(input.includeDays)
      ? Array.from(new Set(input.includeDays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))).sort()
      : existing.includeDays,
    lastSentDate: input.lastSentDate !== undefined ? input.lastSentDate : existing.lastSentDate,
  };

  await prisma.setting.upsert({
    where: { key: configKey(orgId) },
    create: { key: configKey(orgId), value: JSON.stringify(next) },
    update: { value: JSON.stringify(next) },
  });

  return next;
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
        const [cfg, tgCfg] = await Promise.all([
          getDispatchConfig(org.id),
          getRawTelegramConfig(org.id),
        ]);
        if (!tgCfg.enabled || !tgCfg.botToken || tgCfg.chatIds.length === 0) continue;
        if (!shouldTriggerScheduledDispatch(cfg, now)) continue;
        await sendDailyDispatchNow(org.id, { isScheduled: true, now });
      } catch (err) {
        console.warn(`[DISPATCH] Error en envio programado org ${org.id}:`, (err as Error).message);
      }
    }
  } finally {
    dispatchCronRunning = false;
  }
}
