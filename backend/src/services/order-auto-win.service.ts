import prisma from "../lib/prisma";
import { getIo } from "../lib/socket";
import { isExcludedTestContact } from "./meta-conversions.service";
import { extractInTransitTimestamp, resolveContactSaleOutcome } from "./pipeline.service";

export interface OrderAutoWinConfig {
  enabled: boolean;
  delayHours: number;
  skipSundays: boolean;
}

export const DEFAULT_ORDER_AUTO_WIN_CONFIG: OrderAutoWinConfig = {
  enabled: true,
  delayHours: 24,
  skipSundays: true,
};

const SETTING_PREFIX = "order_auto_win_";
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function settingKey(orgId?: string | null): string {
  return `${SETTING_PREFIX}${orgId?.trim() || "default"}`;
}

export function normalizeOrderAutoWinConfig(raw: any): OrderAutoWinConfig {
  const parsedHours = Number(raw?.delayHours);
  const delayHours = Number.isFinite(parsedHours)
    ? Math.max(12, Math.min(168, Math.round(parsedHours)))
    : DEFAULT_ORDER_AUTO_WIN_CONFIG.delayHours;

  return {
    enabled:
      typeof raw?.enabled === "boolean"
        ? raw.enabled
        : DEFAULT_ORDER_AUTO_WIN_CONFIG.enabled,
    delayHours,
    skipSundays:
      typeof raw?.skipSundays === "boolean"
        ? raw.skipSundays
        : DEFAULT_ORDER_AUTO_WIN_CONFIG.skipSundays,
  };
}

function getAsuncionDayInfo(date: Date): { key: string; isSunday: boolean } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Asuncion",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  }).formatToParts(date);

  const map: Record<string, string> = {};
  for (const part of parts) {
    map[part.type] = part.value;
  }

  return {
    key: `${map.year}-${map.month}-${map.day}`,
    isSunday: map.weekday === "Sun",
  };
}

/** Calcula la fecha límite para pasar automáticamente a ganado según configuración y domingos en Paraguay. */
export function computeAutoWinDeadline(createdAt: Date, config: OrderAutoWinConfig): Date {
  const baseMs = createdAt.getTime() + config.delayHours * HOUR_MS;
  if (!config.skipSundays) {
    return new Date(baseMs);
  }

  const seenSundays = new Set<string>();
  const stepMs = 12 * HOUR_MS;
  for (let ts = createdAt.getTime(); ts < baseMs; ts += stepMs) {
    const info = getAsuncionDayInfo(new Date(ts));
    if (info.isSunday) seenSundays.add(info.key);
  }
  const endInfo = getAsuncionDayInfo(new Date(baseMs));
  if (endInfo.isSunday) seenSundays.add(endInfo.key);

  return new Date(baseMs + seenSundays.size * DAY_MS);
}

/** Determina si un pedido abierto del bot está listo para marcarse ganado automáticamente y disparar Purchase. */
export function isDealEligibleForAutoWin(
  deal: {
    status: string;
    source?: string | null;
    tags?: string[] | null;
    createdAt: Date;
    updatedAt?: Date | null;
    expectedCloseDate?: Date | null;
    contactId?: string | null;
    contact?: { phone?: string | null; customFields?: any } | null;
  },
  now: Date,
  config: OrderAutoWinConfig,
): boolean {
  if (!config.enabled) return false;
  if (deal.status !== "OPEN") return false;
  if (!deal.contactId) return false;
  if (isExcludedTestContact(deal.contact)) return false;

  const tags = Array.isArray(deal.tags) ? deal.tags : [];
  const lowerTags = tags.map((t) => String(t).toLowerCase());
  const isBotOrder =
    deal.source === "whatsapp_bot" || lowerTags.some((t) => /pedido-bot/i.test(t));
  if (!isBotOrder) return false;

  // Seguros anti-falsos positivos: no autocerrar si falta GPS, está reprogramado o diferido sin fecha.
  if (
    lowerTags.some(
      (t) =>
        /falta[- ]?gps/i.test(t) ||
        t === "reprogramado" ||
        t === "otro-dia-sin-fecha",
    )
  ) {
    return false;
  }

  // No autocerrar un pedido cuya fecha de entrega programada todavía es futura.
  if (deal.expectedCloseDate && new Date(deal.expectedCloseDate).getTime() > now.getTime()) {
    return false;
  }

  // Encomiendas al interior requieren haber sido despachadas manualmente (`en-camino`) primero.
  const isInTransit = lowerTags.includes("en-camino");
  const isEncomienda = lowerTags.some((t) => /encomienda/i.test(t));
  if (isEncomienda && !isInTransit) {
    return false;
  }

  // Contar el plazo desde la salida real a reparto (`despachado-at:<ISO>`) si existe.
  const dispatchedAt = extractInTransitTimestamp(tags);
  const referenceStart = dispatchedAt
    ? dispatchedAt
    : isInTransit && deal.updatedAt
      ? new Date(deal.updatedAt)
      : deal.createdAt;

  return now.getTime() >= computeAutoWinDeadline(referenceStart, config).getTime();
}

export async function getOrderAutoWinConfig(orgId?: string | null): Promise<OrderAutoWinConfig> {
  const row = await prisma.setting.findUnique({ where: { key: settingKey(orgId) } }).catch(() => null);
  if (!row?.value) {
    return { ...DEFAULT_ORDER_AUTO_WIN_CONFIG };
  }
  try {
    return normalizeOrderAutoWinConfig(JSON.parse(row.value));
  } catch {
    return { ...DEFAULT_ORDER_AUTO_WIN_CONFIG };
  }
}

export async function saveOrderAutoWinConfig(
  orgId: string | null | undefined,
  input: Partial<OrderAutoWinConfig>,
): Promise<OrderAutoWinConfig> {
  const current = await getOrderAutoWinConfig(orgId);
  const next = normalizeOrderAutoWinConfig({
    enabled: input.enabled !== undefined ? input.enabled : current.enabled,
    delayHours: input.delayHours !== undefined ? input.delayHours : current.delayHours,
    skipSundays: input.skipSundays !== undefined ? input.skipSundays : current.skipSundays,
  });
  const key = settingKey(orgId);
  await prisma.setting.upsert({
    where: { key },
    create: { key, value: JSON.stringify(next) },
    update: { value: JSON.stringify(next) },
  });
  return next;
}

/** Cierra automáticamente como WON (y envía Purchase a Meta) los pedidos confirmados vencidos sin cancelación. */
export async function checkAutoWinConfirmedOrders(
  now = new Date(),
): Promise<{ checked: number; closedWon: number; metaSent: number }> {
  const openDeals = await prisma.deal.findMany({
    where: {
      status: "OPEN",
      contactId: { not: null },
    },
    select: {
      id: true,
      orgId: true,
      name: true,
      value: true,
      status: true,
      source: true,
      tags: true,
      createdAt: true,
      updatedAt: true,
      expectedCloseDate: true,
      contactId: true,
      contact: { select: { phone: true } },
    },
  });

  const cfgByOrg = new Map<string, OrderAutoWinConfig>();
  let closedWon = 0;
  let metaSent = 0;

  for (const deal of openDeals) {
    const orgKey = deal.orgId || "default";
    let cfg = cfgByOrg.get(orgKey);
    if (!cfg) {
      cfg = await getOrderAutoWinConfig(deal.orgId);
      cfgByOrg.set(orgKey, cfg);
    }

    if (!isDealEligibleForAutoWin(deal, now, cfg)) continue;

    try {
      const { meta } = await resolveContactSaleOutcome({
        contactId: deal.contactId!,
        outcome: "WON",
        value: deal.value,
        dealName: deal.name,
        orgId: deal.orgId,
      });
      closedWon += 1;
      if (meta?.sent) metaSent += 1;
      console.log(
        `[AUTO_WIN] Deal ${deal.id} (${deal.name}) cerrado WON automático · ${
          meta?.sent ? "Purchase enviado" : `Meta: ${meta?.reason || "omitido"}`
        }`,
      );
      try {
        getIo().emit("deal:updated", { contactId: deal.contactId, dealId: deal.id });
      } catch {}
    } catch (err) {
      console.error(`[AUTO_WIN] Error cerrando deal ${deal.id}:`, (err as Error).message);
    }
  }

  return { checked: openDeals.length, closedWon, metaSent };
}
