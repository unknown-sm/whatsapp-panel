import crypto from "crypto";
import prisma from "../lib/prisma";
import { getIo } from "../lib/socket";
import { encrypt, decrypt } from "./crypto.service";
import { resolveContactSaleOutcome } from "./pipeline.service";
import { DEFAULT_ORDER_AUTO_WIN_CONFIG, getOrderAutoWinConfig } from "./order-auto-win.service";

export interface TelegramStoredConfig {
  botTokenEncrypted?: string;
  chatIds: string[];
  enabled: boolean;
  notifyEscalations: boolean;
  notifyOrders: boolean;
  notifySla?: boolean;
  alertCooldownMinutes?: number;
  botUsername?: string;
  ordersBotTokenEncrypted?: string;
  ordersChatIds?: string[];
  ordersBotUsername?: string;
}

export interface TelegramResolvedConfig {
  botToken: string;
  chatIds: string[];
  enabled: boolean;
  notifyEscalations: boolean;
  notifyOrders: boolean;
  notifySla: boolean;
  alertCooldownMinutes: number;
  botUsername: string;
  ordersBotToken: string;
  ordersChatIds: string[];
  ordersBotUsername: string;
  source: {
    token: "db" | "env" | "none";
    envTokenConfigured: boolean;
    ordersToken: "db" | "env" | "none";
    envOrdersTokenConfigured: boolean;
  };
}

export interface ConversationTelegramAlertsState {
  lastEscalationAt?: string;
  lastSlaAt?: string;
  lastBotFailureAt?: string;
  lastOrderKey?: string;
  lastOrderAt?: string;
}

export interface TelegramDetectedChat {
  chatId: string;
  type: string;
  title: string;
  username?: string;
  lastText?: string;
  lastMessageAtSec?: number;
}

export type TelegramIncomingCommand =
  | { kind: "start_code"; code: string }
  | { kind: "start_or_status" }
  | { kind: "other_private" }
  | { kind: "none" };

export function parseTelegramIncomingCommand(text: string): TelegramIncomingCommand {
  const clean = String(text || "").trim();
  if (!clean) return { kind: "none" };

  const codeMatch = clean.match(/^\/start(?:@\w+)?\s+([^\s]+)$/i);
  if (codeMatch?.[1]) {
    return { kind: "start_code", code: codeMatch[1] };
  }

  if (/^\/(?:start|star|activar|estado|status|ayuda|help)(?:@\w+)?$/i.test(clean)) {
    return { kind: "start_or_status" };
  }

  return { kind: "other_private" };
}

export interface TelegramInlineButton {
  text: string;
  url?: string;
  callback_data?: string;
}

export function parseTelegramDealCallback(
  data: string | undefined | null,
): { outcome: "WON" | "LOST"; dealId: string } | null {
  const clean = String(data || "").trim();
  const m = clean.match(/^deal:(won|lost):([a-zA-Z0-9_-]{8,50})$/i);
  if (!m) return null;
  return {
    outcome: m[1].toLowerCase() === "won" ? "WON" : "LOST",
    dealId: m[2],
  };
}

const SETTING_PREFIX = "telegram_config_";
const DEFAULT_APP_URL = "https://crm.seiva.com.py";

function settingKey(orgId: string) {
  return `${SETTING_PREFIX}${orgId || "default"}`;
}

export function resolveAppUrl(): string {
  return (process.env.FRONTEND_URL || process.env.WEBHOOK_BASE_URL || DEFAULT_APP_URL)
    .trim()
    .replace(/\/+$/, "");
}

export function escapeTelegramHtml(text: string): string {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function parseChatIds(input: string | string[] | undefined | null): string[] {
  const parts = Array.isArray(input)
    ? input.map((v) => String(v || ""))
    : typeof input === "string"
      ? input.split(/[\s,;]+/)
      : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of parts) {
    const clean = raw.trim();
    if (!clean || !/^-?\d{4,20}$/.test(clean) || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

export function maskTelegramToken(token: string): string {
  const clean = (token || "").trim();
  if (!clean) return "";
  if (clean.length <= 10) return "****";
  return `${clean.slice(0, 4)}...${clean.slice(-4)}`;
}

function truncateText(text: string, maxLen: number): string {
  const clean = (text || "").replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

function isPublicHttpUrl(url: string): boolean {
  return /^https?:\/\/(?!localhost\b|127\.0\.0\.1\b)/i.test(url);
}

function buildActionButtons(conversationId: string, digits: string, appUrl: string): TelegramInlineButton[][] {
  const rows: TelegramInlineButton[][] = [];
  const cleanAppUrl = (appUrl || resolveAppUrl()).replace(/\/+$/, "");
  const crmUrl = `${cleanAppUrl}/conversations?chat=${encodeURIComponent(conversationId)}`;
  if (isPublicHttpUrl(crmUrl)) {
    rows.push([{ text: "💬 Abrir chat en CRM", url: crmUrl }]);
  }
  if (digits.length >= 6) {
    rows.push([{ text: "📱 Abrir en WhatsApp", url: `https://wa.me/${digits}` }]);
  }
  return rows;
}

export function buildTelegramEscalationMessage(params: {
  contactName?: string | null;
  contactPhone: string;
  lastUserMessage?: string;
  botReply?: string;
  conversationId: string;
  appUrl: string;
}): { html: string; buttons: TelegramInlineButton[][] } {
  const digits = (params.contactPhone || "").replace(/\D/g, "");
  const displayName = escapeTelegramHtml(params.contactName?.trim() || params.contactPhone || "Cliente");
  const lines = [
    "🚨 <b>ATENDER CLIENTE</b>",
    `👤 <b>${displayName}</b>${digits ? ` (<code>+${digits}</code>)` : ""}`,
  ];

  if (params.lastUserMessage?.trim()) {
    lines.push(`💬 <b>Cliente:</b> ${escapeTelegramHtml(truncateText(params.lastUserMessage, 220))}`);
  }
  if (params.botReply?.trim()) {
    lines.push(`🤖 <b>Bot:</b> ${escapeTelegramHtml(truncateText(params.botReply, 200))}`);
  }

  return {
    html: lines.join("\n"),
    buttons: buildActionButtons(params.conversationId, digits, params.appUrl),
  };
}

export function buildTelegramOrderMessage(params: {
  contactName?: string | null;
  contactPhone: string;
  summary: string;
  value?: number | null;
  city?: string | null;
  hasGps?: boolean;
  deliveryNote?: string | null;
  dealId?: string | null;
  autoWinHours?: number | null;
  conversationId: string;
  appUrl: string;
}): { html: string; buttons: TelegramInlineButton[][] } {
  const digits = (params.contactPhone || "").replace(/\D/g, "");
  const displayName = escapeTelegramHtml(params.contactName?.trim() || params.contactPhone || "Cliente");
  const lines = [
    "✅ <b>PEDIDO CONFIRMADO</b>",
    `👤 <b>${displayName}</b>${digits ? ` (<code>+${digits}</code>)` : ""}`,
    `📦 <b>Pedido:</b> ${escapeTelegramHtml(truncateText(params.summary, 240))}`,
  ];

  const metaParts: string[] = [];
  if (typeof params.value === "number" && Number.isFinite(params.value) && params.value > 0) {
    metaParts.push(`💰 <b>Total:</b> ${Math.round(params.value).toLocaleString("es-PY")} Gs.`);
  }
  if (params.city?.trim()) {
    metaParts.push(`📍 ${escapeTelegramHtml(params.city.trim())}`);
  }
  if (metaParts.length > 0) {
    lines.push(metaParts.join(" · "));
  }
  lines.push(`🗺️ <b>Ubicación GPS:</b> ${params.hasGps ? "Recibida" : "Pendiente"}`);
  if (params.deliveryNote?.trim()) {
    lines.push(`🗓️ <b>Ruta:</b> ${escapeTelegramHtml(params.deliveryNote.trim())}`);
  }
  if (params.autoWinHours && params.autoWinHours > 0) {
    lines.push(`⏱️ <i>Se marca ganada automáticamente en ${params.autoWinHours}h si no se cancela.</i>`);
  }

  const buttons = buildActionButtons(params.conversationId, digits, params.appUrl);
  if (params.dealId?.trim()) {
    const cleanDealId = params.dealId.trim();
    buttons.unshift([
      { text: "✅ Entregado", callback_data: `deal:won:${cleanDealId}` },
      { text: "❌ No entregado", callback_data: `deal:lost:${cleanDealId}` },
    ]);
  }

  return {
    html: lines.join("\n"),
    buttons,
  };
}

export function buildTelegramHumanSlaMessage(params: {
  contactName?: string | null;
  contactPhone: string;
  lastUserMessage?: string;
  waitingMinutes: number;
  conversationId: string;
  appUrl: string;
}): { html: string; buttons: TelegramInlineButton[][] } {
  const digits = (params.contactPhone || "").replace(/\D/g, "");
  const displayName = escapeTelegramHtml(params.contactName?.trim() || params.contactPhone || "Cliente");
  const lines = [
    "⏰ <b>CLIENTE ESPERANDO RESPUESTA</b>",
    `👤 <b>${displayName}</b>${digits ? ` (<code>+${digits}</code>)` : ""}`,
    `⏱️ <b>Sin respuesta hace:</b> ~${Math.max(1, Math.round(params.waitingMinutes))} min`,
  ];

  if (params.lastUserMessage?.trim()) {
    lines.push(`💬 <b>Último mensaje:</b> ${escapeTelegramHtml(truncateText(params.lastUserMessage, 220))}`);
  }

  const rows = buildActionButtons(params.conversationId, digits, params.appUrl);
  if (rows[0]?.[0]) rows[0][0].text = "💬 Atender ahora en CRM";

  return { html: lines.join("\n"), buttons: rows };
}

export function buildTelegramBotFailureMessage(params: {
  contactName?: string | null;
  contactPhone: string;
  lastUserMessage?: string;
  waitingMinutes: number;
  reason: string;
  conversationId: string;
  appUrl: string;
}): { html: string; buttons: TelegramInlineButton[][] } {
  const digits = (params.contactPhone || "").replace(/\D/g, "");
  const displayName = escapeTelegramHtml(params.contactName?.trim() || params.contactPhone || "Cliente");
  const lines = [
    "⚠️ <b>BOT SIN RESPUESTA</b>",
    `👤 <b>${displayName}</b>${digits ? ` (<code>+${digits}</code>)` : ""}`,
    `⏱️ <b>Esperando:</b> ~${Math.max(1, Math.round(params.waitingMinutes))} min`,
  ];

  if (params.lastUserMessage?.trim()) {
    lines.push(`💬 <b>Último mensaje:</b> ${escapeTelegramHtml(truncateText(params.lastUserMessage, 220))}`);
  }
  lines.push(`❗ <b>Motivo:</b> ${escapeTelegramHtml(truncateText(params.reason, 220))}`);

  return {
    html: lines.join("\n"),
    buttons: buildActionButtons(params.conversationId, digits, params.appUrl),
  };
}

export function buildTelegramWeeklyLearningMessage(params: {
  days: number;
  wonCount: number;
  lostCount: number;
  abandonedCount: number;
  topLossReasons: { reason: string; percentage: number }[];
  pendingSuggestions: number;
  summary: string;
  appUrl: string;
}): { html: string; buttons?: TelegramInlineButton[][] } {
  const lines = [
    `📊 <b>RESUMEN DE VENTAS (últimos ${params.days} días)</b>`,
    `✅ Ganadas: <b>${params.wonCount}</b> · ❌ Perdidas: <b>${params.lostCount}</b> · ⏳ Abandonadas: <b>${params.abandonedCount}</b>`,
  ];

  if (params.topLossReasons.length > 0) {
    lines.push("", "<b>Principales motivos de pérdida:</b>");
    for (const item of params.topLossReasons.slice(0, 3)) {
      lines.push(`• ${escapeTelegramHtml(truncateText(item.reason, 90))} (${Math.round(item.percentage)}%)`);
    }
  }

  if (params.summary?.trim()) {
    lines.push("", escapeTelegramHtml(truncateText(params.summary, 240)));
  }

  lines.push(
    "",
    `✨ <b>${params.pendingSuggestions} mejoras sugeridas</b> listas para revisar y aplicar en 1 clic.`,
  );

  const cleanAppUrl = (params.appUrl || resolveAppUrl()).replace(/\/+$/, "");
  const labUrl = `${cleanAppUrl}/lab?tab=learning`;
  const buttons = isPublicHttpUrl(labUrl)
    ? [[{ text: "🧪 Revisar en Laboratorio IA", url: labUrl }]]
    : undefined;

  return { html: lines.join("\n"), buttons };
}

function clampAlertCooldown(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 60;
  return Math.min(240, Math.max(5, Math.round(n)));
}

async function readStoredConfig(orgId: string): Promise<TelegramStoredConfig | null> {
  const row = await prisma.setting.findUnique({ where: { key: settingKey(orgId) } });
  if (!row?.value) return null;
  try {
    const parsed = JSON.parse(row.value) as TelegramStoredConfig;
    return {
      botTokenEncrypted: parsed.botTokenEncrypted,
      chatIds: parseChatIds(parsed.chatIds),
      enabled: parsed.enabled !== false,
      notifyEscalations: parsed.notifyEscalations !== false,
      notifyOrders: parsed.notifyOrders !== false,
      notifySla: parsed.notifySla !== false,
      alertCooldownMinutes: clampAlertCooldown(parsed.alertCooldownMinutes),
      botUsername: parsed.botUsername || undefined,
      ordersBotTokenEncrypted: parsed.ordersBotTokenEncrypted,
      ordersChatIds: parseChatIds(parsed.ordersChatIds),
      ordersBotUsername: parsed.ordersBotUsername || undefined,
    };
  } catch {
    return null;
  }
}

export async function getRawTelegramConfig(orgId: string): Promise<TelegramResolvedConfig> {
  const stored = await readStoredConfig(orgId);
  const envToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || "";
  const envChats = parseChatIds(process.env.TELEGRAM_CHAT_ID);
  const envOrdersToken = process.env.TELEGRAM_ORDERS_BOT_TOKEN?.trim() || "";
  const envOrdersChats = parseChatIds(process.env.TELEGRAM_ORDERS_CHAT_ID);

  let dbToken = "";
  if (stored?.botTokenEncrypted) {
    try {
      dbToken = decrypt(stored.botTokenEncrypted).trim();
    } catch {
      dbToken = "";
    }
  }

  let dbOrdersToken = "";
  if (stored?.ordersBotTokenEncrypted) {
    try {
      dbOrdersToken = decrypt(stored.ordersBotTokenEncrypted).trim();
    } catch {
      dbOrdersToken = "";
    }
  }

  const botToken = dbToken || envToken;
  const chatIds = stored?.chatIds?.length ? stored.chatIds : envChats;
  const ordersBotToken = dbOrdersToken || envOrdersToken;
  const ordersChatIds = stored?.ordersChatIds?.length ? stored.ordersChatIds : envOrdersChats;

  return {
    botToken,
    chatIds,
    enabled: stored ? stored.enabled : true,
    notifyEscalations: stored ? stored.notifyEscalations : true,
    notifyOrders: stored ? stored.notifyOrders : true,
    notifySla: stored ? stored.notifySla !== false : true,
    alertCooldownMinutes: clampAlertCooldown(stored?.alertCooldownMinutes),
    botUsername: stored?.botUsername || "",
    ordersBotToken,
    ordersChatIds,
    ordersBotUsername: stored?.ordersBotUsername || "",
    source: {
      token: dbToken ? "db" : envToken ? "env" : "none",
      envTokenConfigured: !!envToken,
      ordersToken: dbOrdersToken ? "db" : envOrdersToken ? "env" : "none",
      envOrdersTokenConfigured: !!envOrdersToken,
    },
  };
}

export async function getPublicTelegramConfig(orgId: string) {
  const cfg = await getRawTelegramConfig(orgId);
  let botUsername = cfg.source.token === "env" ? "" : cfg.botUsername;
  if (cfg.botToken && !botUsername) {
    try {
      const info = await getTelegramBotInfo(cfg.botToken);
      botUsername = info.username;
    } catch {
      botUsername = cfg.botUsername || "";
    }
  }

  let ordersBotUsername = cfg.source.ordersToken === "env" ? "" : cfg.ordersBotUsername;
  if (cfg.ordersBotToken && !ordersBotUsername) {
    try {
      const info = await getTelegramBotInfo(cfg.ordersBotToken);
      ordersBotUsername = info.username;
    } catch {
      ordersBotUsername = cfg.ordersBotUsername || "";
    }
  }

  const effectiveOrdersChats = cfg.ordersChatIds.length ? cfg.ordersChatIds : cfg.chatIds;

  return {
    configured: Boolean(cfg.botToken && cfg.chatIds.length > 0 && cfg.enabled),
    hasToken: Boolean(cfg.botToken),
    envTokenConfigured: cfg.source.envTokenConfigured,
    tokenMasked: cfg.botToken ? maskTelegramToken(cfg.botToken) : "",
    botUsername,
    chatIds: cfg.chatIds,
    enabled: cfg.enabled,
    notifyEscalations: cfg.notifyEscalations,
    notifyOrders: cfg.notifyOrders,
    notifySla: cfg.notifySla,
    alertCooldownMinutes: cfg.alertCooldownMinutes,
    ordersConfigured: Boolean(cfg.ordersBotToken && effectiveOrdersChats.length > 0 && cfg.enabled && cfg.notifyOrders),
    ordersHasToken: Boolean(cfg.ordersBotToken),
    envOrdersTokenConfigured: cfg.source.envOrdersTokenConfigured,
    ordersTokenMasked: cfg.ordersBotToken ? maskTelegramToken(cfg.ordersBotToken) : "",
    ordersBotUsername,
    ordersChatIds: cfg.ordersChatIds,
  };
}

export async function getTelegramBotInfo(
  botToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ id: number; username: string; firstName: string }> {
  const clean = botToken.trim();
  if (!clean) throw new Error("Falta el token del bot de Telegram");
  const res = await fetchImpl(`https://api.telegram.org/bot${clean}/getMe`);
  const data = (await res.json()) as any;
  if (!res.ok || !data?.ok || !data?.result) {
    throw new Error(data?.description || "Token de Telegram inválido o no autorizado");
  }
  return {
    id: Number(data.result.id),
    username: String(data.result.username || ""),
    firstName: String(data.result.first_name || "Bot"),
  };
}

export async function detectTelegramChats(
  botToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<TelegramDetectedChat[]> {
  const clean = botToken.trim();
  if (!clean) throw new Error("Falta el token del bot de Telegram");
  const res = await fetchImpl(`https://api.telegram.org/bot${clean}/getUpdates?limit=30`);
  const data = (await res.json()) as any;
  if (!res.ok || !data?.ok) {
    throw new Error(data?.description || "No se pudieron consultar los mensajes recientes en Telegram");
  }

  const results = Array.isArray(data.result) ? data.result : [];
  const byChat = new Map<string, TelegramDetectedChat>();

  for (let i = results.length - 1; i >= 0; i -= 1) {
    const upd = results[i];
    const msg = upd?.message || upd?.edited_message || upd?.channel_post;
    const chat = msg?.chat || upd?.my_chat_member?.chat;
    if (!chat?.id) continue;
    const chatId = String(chat.id);
    if (byChat.has(chatId)) continue;

    const title =
      chat.title ||
      [chat.first_name, chat.last_name].filter(Boolean).join(" ").trim() ||
      (chat.username ? `@${chat.username}` : `Chat ${chatId}`);

    byChat.set(chatId, {
      chatId,
      type: String(chat.type || "private"),
      title: String(title),
      username: chat.username ? String(chat.username) : undefined,
      lastText: typeof msg?.text === "string" ? truncateText(msg.text, 80) : undefined,
    });
  }

  return Array.from(byChat.values());
}

export async function sendTelegramHtml(
  botToken: string,
  chatId: string,
  html: string,
  buttons?: TelegramInlineButton[][],
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; error?: string }> {
  const res = await fetchImpl(`https://api.telegram.org/bot${botToken.trim()}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: html,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      ...(buttons?.length ? { reply_markup: { inline_keyboard: buttons } } : {}),
    }),
  });
  const data = (await res.json().catch(() => null)) as any;
  if (!res.ok || !data?.ok) {
    return { ok: false, error: data?.description || `HTTP ${res.status}` };
  }
  return { ok: true };
}

export async function answerTelegramCallbackQuery(
  botToken: string,
  callbackQueryId: string,
  text?: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await fetchImpl(`https://api.telegram.org/bot${botToken.trim()}/answerCallbackQuery`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      callback_query_id: callbackQueryId,
      ...(text ? { text } : {}),
    }),
  }).catch(() => {});
}

export async function editTelegramMessage(
  botToken: string,
  chatId: string,
  messageId: number,
  html: string,
  buttons?: TelegramInlineButton[][],
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; error?: string }> {
  const res = await fetchImpl(`https://api.telegram.org/bot${botToken.trim()}/editMessageText`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      message_id: messageId,
      text: html,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      reply_markup: { inline_keyboard: buttons || [] },
    }),
  });
  const data = (await res.json().catch(() => null)) as any;
  if (!res.ok || !data?.ok) {
    return { ok: false, error: data?.description || `HTTP ${res.status}` };
  }
  return { ok: true };
}

export async function saveTelegramConfig(
  orgId: string,
  input: {
    botToken?: string;
    chatIds?: string[] | string;
    enabled?: boolean;
    notifyEscalations?: boolean;
    notifyOrders?: boolean;
    notifySla?: boolean;
    alertCooldownMinutes?: number;
    ordersBotToken?: string;
    ordersChatIds?: string[] | string;
  },
) {
  const existing = await readStoredConfig(orgId);
  const newRawToken = typeof input.botToken === "string" ? input.botToken.trim() : "";
  const newOrdersToken = typeof input.ordersBotToken === "string" ? input.ordersBotToken.trim() : "";

  let botTokenEncrypted = existing?.botTokenEncrypted;
  let botUsername = existing?.botUsername;

  if (newRawToken) {
    const info = await getTelegramBotInfo(newRawToken);
    botTokenEncrypted = encrypt(newRawToken);
    botUsername = info.username;
  } else if (!botUsername && process.env.TELEGRAM_BOT_TOKEN?.trim()) {
    try {
      const info = await getTelegramBotInfo(process.env.TELEGRAM_BOT_TOKEN);
      botUsername = info.username;
    } catch {
      botUsername = undefined;
    }
  }

  let ordersBotTokenEncrypted = existing?.ordersBotTokenEncrypted;
  let ordersBotUsername = existing?.ordersBotUsername;

  if (newOrdersToken) {
    const info = await getTelegramBotInfo(newOrdersToken);
    ordersBotTokenEncrypted = encrypt(newOrdersToken);
    ordersBotUsername = info.username;
  } else if (!ordersBotUsername && process.env.TELEGRAM_ORDERS_BOT_TOKEN?.trim()) {
    try {
      const info = await getTelegramBotInfo(process.env.TELEGRAM_ORDERS_BOT_TOKEN);
      ordersBotUsername = info.username;
    } catch {
      ordersBotUsername = undefined;
    }
  }

  const next: TelegramStoredConfig = {
    ...(botTokenEncrypted ? { botTokenEncrypted } : {}),
    chatIds: input.chatIds !== undefined ? parseChatIds(input.chatIds) : (existing?.chatIds || []),
    enabled: typeof input.enabled === "boolean" ? input.enabled : (existing?.enabled ?? true),
    notifyEscalations:
      typeof input.notifyEscalations === "boolean"
        ? input.notifyEscalations
        : (existing?.notifyEscalations ?? true),
    notifyOrders:
      typeof input.notifyOrders === "boolean"
        ? input.notifyOrders
        : (existing?.notifyOrders ?? true),
    notifySla:
      typeof input.notifySla === "boolean"
        ? input.notifySla
        : (existing?.notifySla ?? true),
    alertCooldownMinutes:
      input.alertCooldownMinutes !== undefined
        ? clampAlertCooldown(input.alertCooldownMinutes)
        : clampAlertCooldown(existing?.alertCooldownMinutes),
    ...(botUsername ? { botUsername } : {}),
    ...(ordersBotTokenEncrypted ? { ordersBotTokenEncrypted } : {}),
    ...(input.ordersChatIds !== undefined
      ? { ordersChatIds: parseChatIds(input.ordersChatIds) }
      : existing?.ordersChatIds?.length
        ? { ordersChatIds: existing.ordersChatIds }
        : {}),
    ...(ordersBotUsername ? { ordersBotUsername } : {}),
  };

  await prisma.setting.upsert({
    where: { key: settingKey(orgId) },
    create: { key: settingKey(orgId), value: JSON.stringify(next) },
    update: { value: JSON.stringify(next) },
  });

  return getPublicTelegramConfig(orgId);
}

/** Decide si corresponde enviar una alerta Telegram a partir del estado persistido en contextVars.tgAlerts. */
export function shouldSendConversationTelegramAlert(params: {
  kind: "escalation" | "sla" | "bot_failure" | "order";
  state?: ConversationTelegramAlertsState | null;
  now?: Date;
  cooldownMinutes?: number;
  orderKey?: string;
}): boolean {
  const nowMs = (params.now || new Date()).getTime();
  const cooldownMs = Math.max(5, params.cooldownMinutes ?? 60) * 60 * 1000;
  const elapsedMs = (iso?: string): number => {
    if (!iso) return Infinity;
    const ms = new Date(iso).getTime();
    return Number.isNaN(ms) ? Infinity : Math.max(0, nowMs - ms);
  };

  const state = params.state || {};
  switch (params.kind) {
    case "escalation":
      return elapsedMs(state.lastEscalationAt) >= cooldownMs;
    case "sla": {
      if (state.lastSlaAt && !Number.isNaN(new Date(state.lastSlaAt).getTime())) {
        return false;
      }
      if (elapsedMs(state.lastEscalationAt) < 30 * 60 * 1000) {
        return false;
      }
      return true;
    }
    case "bot_failure":
      return elapsedMs(state.lastBotFailureAt) >= cooldownMs;
    case "order": {
      if (params.orderKey && state.lastOrderKey === params.orderKey && elapsedMs(state.lastOrderAt) < 30 * 60 * 1000) {
        return false;
      }
      return true;
    }
  }
}

export function clearConversationTelegramAlerts(existingVars: any): Record<string, any> {
  const base = existingVars && typeof existingVars === "object" ? { ...existingVars } : {};
  if (base.tgAlerts && typeof base.tgAlerts === "object") {
    const prev = base.tgAlerts as ConversationTelegramAlertsState;
    if (prev.lastOrderKey && prev.lastOrderAt) {
      base.tgAlerts = { lastOrderKey: prev.lastOrderKey, lastOrderAt: prev.lastOrderAt };
    } else {
      delete base.tgAlerts;
    }
  }
  return base;
}

async function claimConversationTelegramAlert(
  conversationId: string,
  kind: "escalation" | "sla" | "bot_failure" | "order",
  options?: { cooldownMinutes?: number; orderKey?: string; now?: Date },
): Promise<boolean> {
  if (!conversationId) return true;
  try {
    const conv = await prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { contextVars: true },
    });
    if (!conv) return true;
    const vars = conv.contextVars && typeof conv.contextVars === "object" ? { ...(conv.contextVars as any) } : {};
    const tgAlerts: ConversationTelegramAlertsState =
      vars.tgAlerts && typeof vars.tgAlerts === "object" ? { ...vars.tgAlerts } : {};
    const now = options?.now || new Date();

    const allowed = shouldSendConversationTelegramAlert({
      kind,
      state: tgAlerts,
      now,
      cooldownMinutes: options?.cooldownMinutes,
      orderKey: options?.orderKey,
    });
    if (!allowed) return false;

    const nowIso = now.toISOString();
    if (kind === "escalation") tgAlerts.lastEscalationAt = nowIso;
    else if (kind === "sla") tgAlerts.lastSlaAt = nowIso;
    else if (kind === "bot_failure") tgAlerts.lastBotFailureAt = nowIso;
    else if (kind === "order") {
      tgAlerts.lastOrderAt = nowIso;
      if (options?.orderKey) tgAlerts.lastOrderKey = options.orderKey;
    }

    await prisma.conversation.update({
      where: { id: conversationId },
      data: { contextVars: { ...vars, tgAlerts } },
    });
    return true;
  } catch {
    return true;
  }
}

export function resolveOrdersDeliveryTarget(cfg: {
  botToken: string;
  chatIds: string[];
  ordersBotToken?: string;
  ordersChatIds?: string[];
}): { botToken: string; chatIds: string[]; dedicatedOrdersBot: boolean } {
  const ordersToken = (cfg.ordersBotToken || "").trim();
  if (ordersToken) {
    const ordersChats = cfg.ordersChatIds && cfg.ordersChatIds.length > 0 ? cfg.ordersChatIds : cfg.chatIds;
    return { botToken: ordersToken, chatIds: ordersChats, dedicatedOrdersBot: true };
  }
  return { botToken: cfg.botToken, chatIds: cfg.chatIds, dedicatedOrdersBot: false };
}

async function broadcastToChats(
  botToken: string,
  chatIds: string[],
  html: string,
  buttons?: TelegramInlineButton[][],
): Promise<{ sent: number; errors: string[] }> {
  const outcomes = await Promise.allSettled(
    chatIds.map((chatId) => sendTelegramHtml(botToken, chatId, html, buttons)),
  );
  let sent = 0;
  const errors: string[] = [];
  outcomes.forEach((outcome, index) => {
    if (outcome.status === "fulfilled" && outcome.value.ok) {
      sent += 1;
    } else if (outcome.status === "fulfilled") {
      errors.push(`${chatIds[index]}: ${outcome.value.error || "Error al enviar"}`);
    } else {
      errors.push(`${chatIds[index]}: ${outcome.reason?.message || "Error de red"}`);
    }
  });
  return { sent, errors };
}

async function resolveRecipientsWithAssignedAgent(
  orgId: string,
  baseChatIds: string[],
  assignedAgentId?: string | null,
): Promise<string[]> {
  if (!assignedAgentId) return baseChatIds;
  try {
    const agentMap = await readAgentChatsMap(orgId);
    const agentChatId = agentMap[assignedAgentId]?.chatId;
    if (!agentChatId || baseChatIds.includes(agentChatId)) return baseChatIds;
    return [agentChatId, ...baseChatIds];
  } catch {
    return baseChatIds;
  }
}

export async function notifyTelegramEscalation(
  orgId: string,
  params: {
    contactName?: string | null;
    contactPhone: string;
    lastUserMessage?: string;
    botReply?: string;
    conversationId: string;
    assignedAgentId?: string | null;
    appUrl?: string;
  },
): Promise<void> {
  try {
    const cfg = await getRawTelegramConfig(orgId);
    if (!cfg.enabled || !cfg.notifyEscalations || !cfg.botToken) return;
    const recipients = await resolveRecipientsWithAssignedAgent(orgId, cfg.chatIds, params.assignedAgentId);
    if (recipients.length === 0) return;

    const allowed = await claimConversationTelegramAlert(params.conversationId, "escalation", {
      cooldownMinutes: cfg.alertCooldownMinutes,
    });
    if (!allowed) {
      console.log(`[TELEGRAM] Escalación omitida por anti-spam para conversación ${params.conversationId}`);
      return;
    }

    const payload = buildTelegramEscalationMessage({
      ...params,
      appUrl: params.appUrl || resolveAppUrl(),
    });
    const { errors } = await broadcastToChats(cfg.botToken, recipients, payload.html, payload.buttons);
    if (errors.length > 0) {
      console.warn("[TELEGRAM] Fallo parcial enviando derivacion:", errors.join("; "));
    }
  } catch (err) {
    console.warn("[TELEGRAM] Error enviando alerta de derivacion:", (err as Error).message);
  }
}

export async function notifyTelegramHumanSla(
  orgId: string,
  params: {
    contactName?: string | null;
    contactPhone: string;
    lastUserMessage?: string;
    waitingMinutes: number;
    conversationId: string;
    assignedAgentId?: string | null;
    appUrl?: string;
  },
): Promise<void> {
  try {
    const cfg = await getRawTelegramConfig(orgId);
    if (!cfg.enabled || !cfg.notifyEscalations || !cfg.notifySla || !cfg.botToken) return;
    const recipients = await resolveRecipientsWithAssignedAgent(orgId, cfg.chatIds, params.assignedAgentId);
    if (recipients.length === 0) return;

    const allowed = await claimConversationTelegramAlert(params.conversationId, "sla", {
      cooldownMinutes: cfg.alertCooldownMinutes,
    });
    if (!allowed) return;

    const payload = buildTelegramHumanSlaMessage({
      ...params,
      appUrl: params.appUrl || resolveAppUrl(),
    });
    const { errors } = await broadcastToChats(cfg.botToken, recipients, payload.html, payload.buttons);
    if (errors.length > 0) {
      console.warn("[TELEGRAM] Fallo parcial enviando alerta SLA:", errors.join("; "));
    }
  } catch (err) {
    console.warn("[TELEGRAM] Error enviando alerta SLA:", (err as Error).message);
  }
}

export async function notifyTelegramOrder(
  orgId: string,
  params: {
    contactName?: string | null;
    contactPhone: string;
    summary: string;
    value?: number | null;
    city?: string | null;
    hasGps?: boolean;
    deliveryNote?: string | null;
    dealId?: string | null;
    conversationId: string;
    appUrl?: string;
  },
): Promise<void> {
  try {
    const cfg = await getRawTelegramConfig(orgId);
    const target = resolveOrdersDeliveryTarget(cfg);
    if (!cfg.enabled || !cfg.notifyOrders || !target.botToken || target.chatIds.length === 0) return;

    const orderKey = `${params.summary.trim().toLowerCase()}|${Math.round(params.value || 0)}|${(params.city || "").trim().toLowerCase()}`;
    const allowed = await claimConversationTelegramAlert(params.conversationId, "order", { orderKey });
    if (!allowed) {
      console.log(`[TELEGRAM] Pedido duplicado omitido para conversación ${params.conversationId}`);
      return;
    }

    const autoWinCfg = await getOrderAutoWinConfig(orgId).catch(() => DEFAULT_ORDER_AUTO_WIN_CONFIG);
    const payload = buildTelegramOrderMessage({
      ...params,
      autoWinHours: autoWinCfg.enabled ? autoWinCfg.delayHours : null,
      appUrl: params.appUrl || resolveAppUrl(),
    });
    const { errors } = await broadcastToChats(target.botToken, target.chatIds, payload.html, payload.buttons);
    if (errors.length > 0) {
      console.warn("[TELEGRAM] Fallo parcial enviando pedido:", errors.join("; "));
    }
  } catch (err) {
    console.warn("[TELEGRAM] Error enviando alerta de pedido:", (err as Error).message);
  }
}

export async function notifyTelegramBotFailure(
  orgId: string,
  params: {
    contactName?: string | null;
    contactPhone: string;
    lastUserMessage?: string;
    waitingMinutes: number;
    reason: string;
    conversationId: string;
    appUrl?: string;
  },
): Promise<void> {
  try {
    const cfg = await getRawTelegramConfig(orgId);
    if (!cfg.enabled || !cfg.botToken || cfg.chatIds.length === 0) return;

    const allowed = await claimConversationTelegramAlert(params.conversationId, "bot_failure", {
      cooldownMinutes: cfg.alertCooldownMinutes,
    });
    if (!allowed) return;

    const payload = buildTelegramBotFailureMessage({
      ...params,
      appUrl: params.appUrl || resolveAppUrl(),
    });
    const { errors } = await broadcastToChats(cfg.botToken, cfg.chatIds, payload.html, payload.buttons);
    if (errors.length > 0) {
      console.warn("[TELEGRAM] Fallo parcial enviando alerta de bot sin respuesta:", errors.join("; "));
    }
  } catch (err) {
    console.warn("[TELEGRAM] Error enviando alerta de bot sin respuesta:", (err as Error).message);
  }
}

export async function sendTelegramTest(
  orgId: string,
  overrides?: { botToken?: string; chatIds?: string[] | string; channel?: "alerts" | "orders" },
) {
  const cfg = await getRawTelegramConfig(orgId);
  const isOrders = overrides?.channel === "orders";
  const botToken = isOrders
    ? overrides?.botToken?.trim() || cfg.ordersBotToken
    : overrides?.botToken?.trim() || cfg.botToken;
  const fallbackChats = isOrders
    ? (cfg.ordersChatIds.length ? cfg.ordersChatIds : cfg.chatIds)
    : cfg.chatIds;
  const chatIds =
    overrides?.chatIds !== undefined ? parseChatIds(overrides.chatIds) : fallbackChats;

  if (!botToken) {
    throw new Error(isOrders ? "Falta configurar el token del Bot de Pedidos" : "Falta configurar el token del bot de Telegram");
  }
  if (chatIds.length === 0) {
    throw new Error("Agrega al menos un Chat ID (usa Detectar chats despues de escribirle al bot)");
  }

  const appUrl = resolveAppUrl();
  const targetUrl = isOrders ? `${appUrl}/pipeline` : `${appUrl}/conversations`;
  const buttons = isPublicHttpUrl(targetUrl)
    ? [[{ text: isOrders ? "📦 Abrir Ventas en CRM" : "💬 Abrir Inbox en CRM", url: targetUrl }]]
    : undefined;
  const html = isOrders
    ? "✅ <b>Prueba — Bot de PEDIDOS Seiva CRM</b>\nLos pedidos confirmados y la planilla de reparto llegarán aquí con prioridad."
    : "🔔 <b>Prueba de alertas Seiva CRM</b>\nLas notificaciones de clientes por atender están conectadas correctamente.";

  const { sent, errors } = await broadcastToChats(botToken, chatIds, html, buttons);
  return { ok: sent > 0, sent, errors };
}

export async function notifyTelegramWeeklyLearning(
  orgId: string,
  params: {
    days: number;
    wonCount: number;
    lostCount: number;
    abandonedCount: number;
    topLossReasons: { reason: string; percentage: number }[];
    pendingSuggestions: number;
    summary: string;
    appUrl?: string;
  },
): Promise<{ ok: boolean; sent: number; errors: string[] }> {
  try {
    const cfg = await getRawTelegramConfig(orgId);
    if (!cfg.enabled || !cfg.botToken || cfg.chatIds.length === 0) {
      return { ok: false, sent: 0, errors: ["Telegram no configurado o desactivado"] };
    }
    const payload = buildTelegramWeeklyLearningMessage({
      ...params,
      appUrl: params.appUrl || resolveAppUrl(),
    });
    const { sent, errors } = await broadcastToChats(cfg.botToken, cfg.chatIds, payload.html, payload.buttons);
    return { ok: sent > 0, sent, errors };
  } catch (err) {
    return { ok: false, sent: 0, errors: [(err as Error).message] };
  }
}

/* ── Auto-vinculacion por vendedora (1 toque desde la PWA) + Poller ── */

const AGENT_CHATS_PREFIX = "telegram_agent_chats_";
const PENDING_LINKS_KEY = "telegram_pending_links";
const POLL_OFFSET_PREFIX = "telegram_poll_offset_";
const KNOWN_CHATS_PREFIX = "telegram_known_chats_";
const AGENT_LINK_TTL_MS = 60 * 60 * 1000;
const RECENT_COMMAND_WINDOW_SEC = 300;
const MAX_KNOWN_CHATS = 50;

interface PendingAgentLinkEntry {
  orgId: string;
  userId: string;
  userName: string;
  expiresAt: number;
  createdAtSec: number;
}

function tokenHash(botToken: string): string {
  return crypto.createHash("sha256").update(botToken.trim()).digest("hex").slice(0, 12);
}

function pollOffsetKey(botToken: string): string {
  return `${POLL_OFFSET_PREFIX}${tokenHash(botToken)}`;
}

function knownChatsKey(botToken: string): string {
  return `${KNOWN_CHATS_PREFIX}${tokenHash(botToken)}`;
}

async function readPendingAgentLinks(): Promise<Record<string, PendingAgentLinkEntry>> {
  const row = await prisma.setting.findUnique({ where: { key: PENDING_LINKS_KEY } });
  if (!row?.value) return {};
  try {
    const parsed = JSON.parse(row.value) as Record<string, PendingAgentLinkEntry>;
    if (!parsed || typeof parsed !== "object") return {};
    const now = Date.now();
    const out: Record<string, PendingAgentLinkEntry> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v.expiresAt === "number" && v.expiresAt > now) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

async function writePendingAgentLinks(map: Record<string, PendingAgentLinkEntry>) {
  const now = Date.now();
  const clean: Record<string, PendingAgentLinkEntry> = {};
  for (const [k, v] of Object.entries(map)) {
    if (v && typeof v.expiresAt === "number" && v.expiresAt > now) {
      clean[k] = v;
    }
  }
  await prisma.setting.upsert({
    where: { key: PENDING_LINKS_KEY },
    create: { key: PENDING_LINKS_KEY, value: JSON.stringify(clean) },
    update: { value: JSON.stringify(clean) },
  });
}

async function readPollOffset(botToken: string): Promise<number> {
  const row = await prisma.setting.findUnique({ where: { key: pollOffsetKey(botToken) } });
  const n = Number(row?.value || 0);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

async function writePollOffset(botToken: string, offset: number): Promise<void> {
  const key = pollOffsetKey(botToken);
  await prisma.setting.upsert({
    where: { key },
    create: { key, value: String(offset) },
    update: { value: String(offset) },
  });
}

async function readKnownChats(botToken: string): Promise<TelegramDetectedChat[]> {
  const row = await prisma.setting.findUnique({ where: { key: knownChatsKey(botToken) } });
  if (!row?.value) return [];
  try {
    const parsed = JSON.parse(row.value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeKnownChats(botToken: string, chats: TelegramDetectedChat[]): Promise<void> {
  const key = knownChatsKey(botToken);
  const trimmed = chats.slice(0, MAX_KNOWN_CHATS);
  await prisma.setting.upsert({
    where: { key },
    create: { key, value: JSON.stringify(trimmed) },
    update: { value: JSON.stringify(trimmed) },
  });
}

function upsertKnownChat(chats: TelegramDetectedChat[], entry: TelegramDetectedChat): TelegramDetectedChat[] {
  const filtered = chats.filter((c) => c.chatId !== entry.chatId);
  return [entry, ...filtered].slice(0, MAX_KNOWN_CHATS);
}

function agentChatsKey(orgId: string) {
  return `${AGENT_CHATS_PREFIX}${orgId || "default"}`;
}

async function readAgentChatsMap(
  orgId: string,
): Promise<Record<string, { chatId: string; title: string; linkedAt: string }>> {
  const row = await prisma.setting.findUnique({ where: { key: agentChatsKey(orgId) } });
  if (!row?.value) return {};
  try {
    const parsed = JSON.parse(row.value);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

async function writeAgentChatMapping(
  orgId: string,
  userId: string,
  entry: { chatId: string; title: string },
) {
  const current = await readAgentChatsMap(orgId);
  current[userId] = { chatId: entry.chatId, title: entry.title, linkedAt: new Date().toISOString() };
  await prisma.setting.upsert({
    where: { key: agentChatsKey(orgId) },
    create: { key: agentChatsKey(orgId), value: JSON.stringify(current) },
    update: { value: JSON.stringify(current) },
  });
}

function extractTelegramChatMeta(chat: any): { chatId: string; title: string; username?: string } {
  const chatId = String(chat.id);
  const title =
    chat.title ||
    [chat.first_name, chat.last_name].filter(Boolean).join(" ").trim() ||
    (chat.username ? `@${chat.username}` : `Chat ${chatId}`);
  return {
    chatId,
    title: String(title),
    username: chat.username ? String(chat.username) : undefined,
  };
}

/** Busca en getUpdates de Telegram el mensaje `/start <code>` correspondiente al enlace de la vendedora. */
export function findStartCodeChatInUpdates(
  updates: any[],
  code: string,
): { chatId: string; title: string; username?: string } | null {
  const cleanCode = String(code || "").trim();
  if (!cleanCode || !Array.isArray(updates)) return null;

  for (let i = updates.length - 1; i >= 0; i -= 1) {
    const upd = updates[i];
    const msg = upd?.message || upd?.edited_message;
    const text = typeof msg?.text === "string" ? msg.text.trim() : "";
    const chat = msg?.chat;
    if (!chat?.id || !text) continue;

    const match = text.match(/^\/start(?:@\w+)?\s+([^\s]+)$/i);
    if (!match || match[1] !== cleanCode) continue;

    return extractTelegramChatMeta(chat);
  }
  return null;
}

/** Fallback: si el celular perdió `?start=codigo` o la vendedora buscó el bot manualmente y tocó INICIAR. */
export function findRecentPrivateStartInUpdates(
  updates: any[],
  sinceUnixSec: number,
): { chatId: string; title: string; username?: string } | null {
  if (!Array.isArray(updates)) return null;

  for (let i = updates.length - 1; i >= 0; i -= 1) {
    const upd = updates[i];
    const msg = upd?.message || upd?.edited_message;
    const text = typeof msg?.text === "string" ? msg.text.trim() : "";
    const chat = msg?.chat;
    const msgDate = Number(msg?.date || 0);
    if (!chat?.id || !text) continue;

    const isPrivate = chat.type === "private" || Number(chat.id) > 0;
    if (!isPrivate) continue;
    if (sinceUnixSec > 0 && msgDate > 0 && msgDate < sinceUnixSec - 15) continue;

    if (/^\/start(?:@\w+)?(?:\s+[^\s]+)?$/i.test(text) || msgDate >= sinceUnixSec - 15) {
      return extractTelegramChatMeta(chat);
    }
  }
  return null;
}

async function resolveBotUsername(cfg: TelegramResolvedConfig): Promise<string> {
  if (cfg.source?.token !== "env" && cfg.botUsername) return cfg.botUsername.replace(/^@+/, "").trim();
  if (!cfg.botToken) return "";
  try {
    const info = await getTelegramBotInfo(cfg.botToken);
    return (info.username || "").replace(/^@+/, "").trim();
  } catch {
    return (cfg.botUsername || "").replace(/^@+/, "").trim();
  }
}

async function resolveOrdersBotUsername(cfg: TelegramResolvedConfig): Promise<string> {
  if (cfg.source?.ordersToken !== "env" && cfg.ordersBotUsername) return cfg.ordersBotUsername.replace(/^@+/, "").trim();
  if (!cfg.ordersBotToken) return "";
  try {
    const info = await getTelegramBotInfo(cfg.ordersBotToken);
    return (info.username || "").replace(/^@+/, "").trim();
  } catch {
    return (cfg.ordersBotUsername || "").replace(/^@+/, "").trim();
  }
}

async function activateAgentChatLink(
  entry: PendingAgentLinkEntry,
  botToken: string,
  meta: { chatId: string; title: string },
  fetchImpl: typeof fetch = fetch,
  channel: "alerts" | "orders" = "alerts",
): Promise<void> {
  const orgCfg = await getRawTelegramConfig(entry.orgId);
  if (channel === "orders") {
    await saveTelegramConfig(entry.orgId, {
      ordersChatIds: [...orgCfg.ordersChatIds, meta.chatId],
      enabled: true,
      notifyOrders: true,
    });
    const appUrl = resolveAppUrl();
    const pipelineUrl = `${appUrl}/pipeline`;
    const buttons = isPublicHttpUrl(pipelineUrl)
      ? [[{ text: "📦 Abrir Ventas en CRM", url: pipelineUrl }]]
      : undefined;
    await sendTelegramHtml(
      botToken,
      meta.chatId,
      `✅ <b>¡Bot de PEDIDOS activado para ${escapeTelegramHtml(entry.userName)}!</b>\n` +
        "Acá vas a recibir con prioridad únicamente los pedidos confirmados y la planilla diaria de reparto.",
      buttons,
      fetchImpl,
    ).catch(() => {});
    return;
  }

  await saveTelegramConfig(entry.orgId, {
    chatIds: [...orgCfg.chatIds, meta.chatId],
    enabled: true,
    notifyEscalations: true,
    notifyOrders: true,
  });
  await writeAgentChatMapping(entry.orgId, entry.userId, { chatId: meta.chatId, title: meta.title });

  const appUrl = resolveAppUrl();
  const convUrl = `${appUrl}/conversations`;
  const buttons = isPublicHttpUrl(convUrl)
    ? [[{ text: "💬 Abrir Conversaciones en CRM", url: convUrl }]]
    : undefined;
  await sendTelegramHtml(
    botToken,
    meta.chatId,
    `✅ <b>Alertas de atención activadas para ${escapeTelegramHtml(entry.userName)}</b>\n` +
      (orgCfg.ordersBotToken
        ? "Acá vas a recibir únicamente los clientes que pidan atención humana."
        : "A partir de ahora vas a recibir acá cada pedido confirmado y cada cliente que necesite atención humana."),
    buttons,
    fetchImpl,
  ).catch(() => {});
}

let activePollPromise: Promise<{ processed: number; linked: number; replied: number }> | null = null;

interface PolledBotTarget {
  token: string;
  channel: "alerts" | "orders";
  orgIds: string[];
}

async function collectConfiguredBotTokens(): Promise<{
  bots: PolledBotTarget[];
  subscribedChatIds: Set<string>;
  subscribedOrderChatIds: Set<string>;
}> {
  const [rows, orgs] = await Promise.all([
    prisma.setting.findMany({ where: { key: { startsWith: SETTING_PREFIX } } }),
    prisma.organization.findMany({ select: { id: true } }).catch(() => [] as { id: string }[]),
  ]);

  const byToken = new Map<string, PolledBotTarget>();
  const registerToken = (token: string, channel: "alerts" | "orders", orgId?: string) => {
    const clean = (token || "").trim();
    if (!clean) return;
    const existing = byToken.get(clean);
    if (existing) {
      if (orgId && !existing.orgIds.includes(orgId)) existing.orgIds.push(orgId);
      return;
    }
    byToken.set(clean, { token: clean, channel, orgIds: orgId ? [orgId] : [] });
  };

  const subscribedChatIds = new Set<string>(parseChatIds(process.env.TELEGRAM_CHAT_ID));
  const subscribedOrderChatIds = new Set<string>(parseChatIds(process.env.TELEGRAM_ORDERS_CHAT_ID));
  const allOrgIds = orgs.map((o) => o.id);

  const envToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || "";
  if (envToken) {
    registerToken(envToken, "alerts");
    allOrgIds.forEach((id) => registerToken(envToken, "alerts", id));
  }
  const envOrdersToken = process.env.TELEGRAM_ORDERS_BOT_TOKEN?.trim() || "";
  if (envOrdersToken) {
    registerToken(envOrdersToken, "orders");
    allOrgIds.forEach((id) => registerToken(envOrdersToken, "orders", id));
  }

  for (const row of rows) {
    if (!row?.value) continue;
    const orgId = row.key.slice(SETTING_PREFIX.length) || "default";
    try {
      const parsed = JSON.parse(row.value) as TelegramStoredConfig;
      if (parsed.enabled !== false) {
        for (const id of parseChatIds(parsed.chatIds)) {
          subscribedChatIds.add(id);
        }
        for (const id of parseChatIds(parsed.ordersChatIds)) {
          subscribedOrderChatIds.add(id);
        }
      }
      if (parsed.botTokenEncrypted) {
        try {
          const decrypted = decrypt(parsed.botTokenEncrypted).trim();
          if (decrypted) registerToken(decrypted, "alerts", orgId);
        } catch {}
      }
      if (parsed.ordersBotTokenEncrypted) {
        try {
          const decryptedOrders = decrypt(parsed.ordersBotTokenEncrypted).trim();
          if (decryptedOrders) registerToken(decryptedOrders, "orders", orgId);
        } catch {}
      }
    } catch {}
  }

  return { bots: Array.from(byToken.values()), subscribedChatIds, subscribedOrderChatIds };
}

export async function pollTelegramUpdates(
  fetchImpl: typeof fetch = fetch,
): Promise<{ processed: number; linked: number; replied: number }> {
  if (activePollPromise) return activePollPromise;

  activePollPromise = (async () => {
    let processed = 0;
    let linked = 0;
    let replied = 0;

    try {
      const { bots, subscribedChatIds, subscribedOrderChatIds } = await collectConfiguredBotTokens();
      if (bots.length === 0) {
        return { processed: 0, linked: 0, replied: 0 };
      }

      const pendingLinks = await readPendingAgentLinks();
      let pendingChanged = false;
      const appUrl = resolveAppUrl();
      const convUrl = `${appUrl}/conversations`;
      const pipelineUrl = `${appUrl}/pipeline`;
      const crmButtons = isPublicHttpUrl(convUrl)
        ? [[{ text: "💬 Abrir Conversaciones en CRM", url: convUrl }]]
        : undefined;
      const salesButtons = isPublicHttpUrl(pipelineUrl)
        ? [[{ text: "📦 Abrir Ventas en CRM", url: pipelineUrl }]]
        : undefined;
      const startLinkButtons = isPublicHttpUrl(appUrl)
        ? [[{ text: "🔔 Abrir Seiva CRM", url: appUrl }]]
        : undefined;
      const nowSec = Math.floor(Date.now() / 1000);

      for (const botEntry of bots) {
        const { token, channel, orgIds } = botEntry;
        try {
          const offset = await readPollOffset(token);
          const qs = offset > 0 ? `limit=50&timeout=0&offset=${offset}` : "limit=50&timeout=0";
          const res = await fetchImpl(
            `https://api.telegram.org/bot${token}/getUpdates?${qs}`,
            fetchImpl === fetch ? { signal: AbortSignal.timeout(12_000) } : undefined,
          );
          const data = (await res.json().catch(() => null)) as any;

          if (!res.ok || !data?.ok) {
            const desc = String(data?.description || `HTTP ${res.status}`);
            if (res.status === 409 || /webhook|conflict|terminated/i.test(desc)) {
              console.warn(`[TELEGRAM] Poller omitido temporalmente (${desc})`);
            }
            continue;
          }

          const updates: any[] = Array.isArray(data.result) ? data.result : [];
          if (updates.length === 0) continue;

          let knownChats = await readKnownChats(token);
          let maxUpdateId = offset > 0 ? offset - 1 : 0;

          for (const upd of updates) {
            const updateId = Number(upd?.update_id || 0);
            if (updateId > maxUpdateId) maxUpdateId = updateId;

            if (upd?.callback_query) {
              const cb = upd.callback_query;
              const cbChatId = cb.message?.chat?.id ? String(cb.message.chat.id) : "";
              const cbData = typeof cb.data === "string" ? cb.data : "";
              const isAuthorized =
                Boolean(cbChatId) &&
                (subscribedOrderChatIds.has(cbChatId) || subscribedChatIds.has(cbChatId));

              if (!isAuthorized) {
                await answerTelegramCallbackQuery(token, cb.id, "Chat no autorizado", fetchImpl);
                processed += 1;
                continue;
              }

              const parsed = parseTelegramDealCallback(cbData);
              if (!parsed) {
                await answerTelegramCallbackQuery(token, cb.id, undefined, fetchImpl);
                continue;
              }

              try {
                const deal = await prisma.deal.findUnique({ where: { id: parsed.dealId } });
                if (!deal || !deal.contactId) {
                  await answerTelegramCallbackQuery(token, cb.id, "Pedido no encontrado", fetchImpl);
                  processed += 1;
                  continue;
                }
                if (deal.status === parsed.outcome) {
                  await answerTelegramCallbackQuery(
                    token,
                    cb.id,
                    "Este pedido ya estaba actualizado",
                    fetchImpl,
                  );
                  processed += 1;
                  continue;
                }

                const { meta } = await resolveContactSaleOutcome({
                  contactId: deal.contactId,
                  outcome: parsed.outcome,
                  value: deal.value,
                  dealName: deal.name,
                  orgId: deal.orgId,
                });
                try {
                  getIo().emit("deal:updated", { contactId: deal.contactId, dealId: deal.id });
                } catch {}

                const actorName =
                  [cb.from?.first_name, cb.from?.last_name].filter(Boolean).join(" ") ||
                  cb.from?.username ||
                  "Vendedora";

                await answerTelegramCallbackQuery(
                  token,
                  cb.id,
                  parsed.outcome === "WON" ? "✅ Marcado como Entregado" : "❌ Marcado como No entregado",
                  fetchImpl,
                );

                if (cbChatId && cb.message?.message_id) {
                  const baseText = escapeTelegramHtml(cb.message?.text || `Pedido: ${deal.name}`);
                  const statusTag =
                    parsed.outcome === "WON"
                      ? "✅ <b>ENTREGADO (Ganada)</b>"
                      : "❌ <b>NO ENTREGADO (Perdida)</b>";
                  const metaNote = meta?.sent
                    ? ` · Meta ${escapeTelegramHtml(meta.eventName || "")} enviado`
                    : "";
                  const updatedHtml = `${baseText}\n\n${statusTag} · por ${escapeTelegramHtml(actorName)}${metaNote}`;

                  const existingRows: any[][] = Array.isArray(cb.message?.reply_markup?.inline_keyboard)
                    ? cb.message.reply_markup.inline_keyboard
                    : [];
                  const preservedUrlButtons: TelegramInlineButton[][] = existingRows
                    .map((row) =>
                      Array.isArray(row)
                        ? row
                            .filter((btn) => btn && typeof btn.url === "string" && btn.url.trim())
                            .map((btn) => ({ text: String(btn.text || "Abrir"), url: String(btn.url) }))
                        : [],
                    )
                    .filter((row) => row.length > 0);

                  await editTelegramMessage(
                    token,
                    cbChatId,
                    cb.message.message_id,
                    updatedHtml,
                    preservedUrlButtons,
                    fetchImpl,
                  ).catch(() => {});
                }

                processed += 1;
                replied += 1;
              } catch (cbErr) {
                console.warn("[TELEGRAM] Error procesando callback de pedido:", (cbErr as Error).message);
                await answerTelegramCallbackQuery(token, cb.id, "Error actualizando el pedido", fetchImpl);
              }
              continue;
            }

            const msg = upd?.message || upd?.edited_message || upd?.channel_post;
            const chat = msg?.chat || upd?.my_chat_member?.chat;
            if (!chat?.id) continue;

            processed += 1;
            const meta = extractTelegramChatMeta(chat);
            const msgDate = Number(msg?.date || 0);
            const rawText = typeof msg?.text === "string" ? msg.text.trim() : "";

            knownChats = upsertKnownChat(knownChats, {
              chatId: meta.chatId,
              type: String(chat.type || "private"),
              title: meta.title,
              username: meta.username,
              lastText: rawText ? truncateText(rawText, 80) : undefined,
              lastMessageAtSec: msgDate || nowSec,
            });

            if (msg?.from?.is_bot === true) continue;

            const isPrivate = chat.type === "private" || Number(chat.id) > 0;
            const cmd = parseTelegramIncomingCommand(rawText);
            const isRecent = !msgDate || nowSec - msgDate <= RECENT_COMMAND_WINDOW_SEC;

            if (cmd.kind === "start_code") {
              const entry = pendingLinks[cmd.code];
              if (entry && entry.expiresAt > Date.now()) {
                await activateAgentChatLink(entry, token, meta, fetchImpl, channel);
                if (channel === "orders") {
                  subscribedOrderChatIds.add(meta.chatId);
                } else {
                  subscribedChatIds.add(meta.chatId);
                }
                linked += 1;
                replied += 1;
                continue;
              }
            }

            if (!isPrivate || !isRecent || cmd.kind === "none") continue;

            if (channel === "orders") {
              const alreadyAuthorized =
                subscribedOrderChatIds.has(meta.chatId) || subscribedChatIds.has(meta.chatId);
              if (alreadyAuthorized) {
                if (!subscribedOrderChatIds.has(meta.chatId) && orgIds.length > 0) {
                  for (const oid of orgIds) {
                    const orgCfg = await getRawTelegramConfig(oid).catch(() => null);
                    if (orgCfg) {
                      await saveTelegramConfig(oid, { ordersChatIds: [...orgCfg.ordersChatIds, meta.chatId] }).catch(() => {});
                    }
                  }
                  subscribedOrderChatIds.add(meta.chatId);
                }
                const sent = await sendTelegramHtml(
                  token,
                  meta.chatId,
                  `✅ <b>¡Bot de PEDIDOS activado, ${escapeTelegramHtml(meta.title)}!</b>\n` +
                    "Acá vas a recibir con prioridad <b>únicamente los pedidos confirmados</b> y la <b>planilla diaria de reparto</b>, sin mezclarse con consultas.",
                  salesButtons,
                  fetchImpl,
                ).catch(() => ({ ok: false }));
                if (sent.ok) replied += 1;
              } else {
                const sent = await sendTelegramHtml(
                  token,
                  meta.chatId,
                  `📦 <b>¡Hola ${escapeTelegramHtml(meta.title)}!</b>\n` +
                    "Este bot envía con prioridad los <b>pedidos confirmados</b> y la <b>planilla diaria de reparto</b> de <b>Seiva CRM</b>.\n\n" +
                    "Para activar tus alertas de pedidos:\n" +
                    "1. Abrí Seiva CRM → 🔔 <b>Alertas</b> o <b>Configuración → Telegram → Bot de Pedidos</b>\n" +
                    "2. Tocá <b>Detectar chats</b> y agregá este ID\n\n" +
                    `<i>Tu ID de chat: <code>${meta.chatId}</code></i>`,
                  startLinkButtons,
                  fetchImpl,
                ).catch(() => ({ ok: false }));
                if (sent.ok) replied += 1;
              }
              continue;
            }

            if (subscribedChatIds.has(meta.chatId)) {
              const sent = await sendTelegramHtml(
                token,
                meta.chatId,
                `✅ <b>¡Hola ${escapeTelegramHtml(meta.title)}!</b>\n` +
                  "Tus alertas de Seiva CRM ya están activas en este chat. Vas a recibir acá cada cliente que necesite atención humana.",
                crmButtons,
                fetchImpl,
              ).catch(() => ({ ok: false }));
              if (sent.ok) replied += 1;
            } else if (cmd.kind === "start_code") {
              const sent = await sendTelegramHtml(
                token,
                meta.chatId,
                "⚠️ <b>Ese enlace venció.</b>\n" +
                  "Para activar tus alertas en 2 toques:\n" +
                  "1. Abrí Seiva CRM (botón abajo) y tocá 🔔 <b>Alertas</b>\n" +
                  "2. Tocá <b>Abrir Telegram</b> y apretá <b>INICIAR</b>\n\n" +
                  `<i>ID de este chat: <code>${meta.chatId}</code></i>`,
                startLinkButtons,
                fetchImpl,
              ).catch(() => ({ ok: false }));
              if (sent.ok) replied += 1;
            } else {
              const sent = await sendTelegramHtml(
                token,
                meta.chatId,
                `👋 <b>¡Hola ${escapeTelegramHtml(meta.title)}!</b>\n` +
                  "Este bot envía las alertas de clientes por atender de <b>Seiva CRM</b>.\n\n" +
                  "Para activar las alertas en este celular:\n" +
                  "1. Abrí Seiva CRM (botón abajo)\n" +
                  "2. Tocá 🔔 <b>Alertas</b> arriba\n" +
                  "3. Tocá <b>Abrir Telegram</b> y apretá <b>INICIAR</b>\n\n" +
                  `<i>Si sos administrador, también podés agregar este chat desde Configuración → Telegram → Detectar chats (ID: <code>${meta.chatId}</code>).</i>`,
                startLinkButtons,
                fetchImpl,
              ).catch(() => ({ ok: false }));
              if (sent.ok) replied += 1;
            }
          }

          await writeKnownChats(token, knownChats);
          if (maxUpdateId >= offset) {
            await writePollOffset(token, maxUpdateId + 1);
          }
        } catch (err) {
          console.warn("[TELEGRAM] Error en ciclo de poller:", (err as Error).message);
        }
      }

      if (pendingChanged) {
        await writePendingAgentLinks(pendingLinks);
      }
    } finally {
      activePollPromise = null;
    }

    return { processed, linked, replied };
  })();

  return activePollPromise;
}

export async function detectTelegramChatsWithHistory(
  orgId: string,
  botTokenOverride?: string,
  fetchImpl: typeof fetch = fetch,
  channel: "alerts" | "orders" = "alerts",
): Promise<TelegramDetectedChat[]> {
  const cfg = await getRawTelegramConfig(orgId);
  const configuredToken = channel === "orders" ? cfg.ordersBotToken : cfg.botToken;
  const token = (botTokenOverride || configuredToken || "").trim();
  if (!token) throw new Error(channel === "orders" ? "No hay token del Bot de Pedidos configurado" : "No hay token de Telegram configurado");

  const isConfiguredToken = Boolean(configuredToken && token === configuredToken.trim());
  if (isConfiguredToken) {
    await pollTelegramUpdates(fetchImpl).catch(() => {});
  }

  const known = await readKnownChats(token);
  let live: TelegramDetectedChat[] = [];
  if (!isConfiguredToken || known.length === 0) {
    try {
      live = await detectTelegramChats(token, fetchImpl);
    } catch (err) {
      if (known.length === 0) throw err;
    }
  }

  const byId = new Map<string, TelegramDetectedChat>();
  for (const chat of [...live, ...known]) {
    if (!byId.has(chat.chatId)) {
      byId.set(chat.chatId, chat);
    }
  }
  return Array.from(byId.values());
}

export async function getAgentTelegramStatus(orgId: string, userId: string) {
  const [cfg, map] = await Promise.all([
    getRawTelegramConfig(orgId),
    readAgentChatsMap(orgId),
  ]);
  const [botUsername, ordersBotUsername] = await Promise.all([
    resolveBotUsername(cfg),
    resolveOrdersBotUsername(cfg),
  ]);
  const linked = map[userId];
  const subscribed = Boolean(linked?.chatId && cfg.chatIds.includes(linked.chatId));
  const ordersSubscribed = Boolean(
    linked?.chatId && (cfg.ordersChatIds.length ? cfg.ordersChatIds.includes(linked.chatId) : cfg.chatIds.includes(linked.chatId)),
  );

  return {
    available: Boolean(cfg.botToken && botUsername),
    botUsername,
    subscribed,
    chatTitle: subscribed ? linked.title : null,
    ordersAvailable: Boolean(cfg.ordersBotToken && ordersBotUsername),
    ordersBotUsername: ordersBotUsername || null,
    ordersSubscribed,
  };
}

export async function createAgentTelegramLink(
  orgId: string,
  userId: string,
  userName?: string | null,
) {
  const cfg = await getRawTelegramConfig(orgId);
  if (!cfg.botToken) {
    throw new Error("El administrador todavía no configuró el bot de Telegram.");
  }
  const [botUsername, ordersBotUsername] = await Promise.all([
    resolveBotUsername(cfg),
    resolveOrdersBotUsername(cfg),
  ]);
  if (!botUsername) {
    throw new Error("No se pudo obtener el usuario del bot de Telegram.");
  }

  const code = `seiva_${crypto.randomBytes(5).toString("hex")}`;
  const cleanUsername = botUsername.replace(/^@+/, "").trim();
  const cleanOrdersUsername = ordersBotUsername ? ordersBotUsername.replace(/^@+/, "").trim() : "";
  const pendingLinks = await readPendingAgentLinks();
  pendingLinks[code] = {
    orgId,
    userId,
    userName: (userName || "").trim() || "Vendedora",
    expiresAt: Date.now() + AGENT_LINK_TTL_MS,
    createdAtSec: Math.floor(Date.now() / 1000),
  };
  await writePendingAgentLinks(pendingLinks);

  return {
    botUsername: cleanUsername,
    code,
    deepLink: `https://t.me/${cleanUsername}?start=${code}`,
    tgAppLink: `tg://resolve?domain=${cleanUsername}&start=${code}`,
    ...(cleanOrdersUsername
      ? {
          ordersBotUsername: cleanOrdersUsername,
          ordersDeepLink: `https://t.me/${cleanOrdersUsername}?start=${code}`,
          ordersTgAppLink: `tg://resolve?domain=${cleanOrdersUsername}&start=${code}`,
        }
      : {}),
  };
}

export async function confirmAgentTelegramLink(
  orgId: string,
  userId: string,
  code: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; subscribed: boolean; chatTitle?: string; message?: string }> {
  const cleanCode = String(code || "").trim();

  const initialStatus = await getAgentTelegramStatus(orgId, userId);
  if (initialStatus.subscribed) {
    if (cleanCode) {
      const pending = await readPendingAgentLinks();
      if (pending[cleanCode]) {
        delete pending[cleanCode];
        await writePendingAgentLinks(pending);
      }
    }
    return { ok: true, subscribed: true, chatTitle: initialStatus.chatTitle || undefined };
  }

  await pollTelegramUpdates(fetchImpl).catch(() => {});

  const afterPollStatus = await getAgentTelegramStatus(orgId, userId);
  if (afterPollStatus.subscribed) {
    return { ok: true, subscribed: true, chatTitle: afterPollStatus.chatTitle || undefined };
  }

  const pendingLinks = await readPendingAgentLinks();
  const entry = cleanCode ? pendingLinks[cleanCode] : undefined;
  if (!entry || entry.expiresAt <= Date.now() || entry.orgId !== orgId || entry.userId !== userId) {
    if (cleanCode && entry) {
      delete pendingLinks[cleanCode];
      await writePendingAgentLinks(pendingLinks);
    }
    return {
      ok: false,
      subscribed: false,
      message: "El enlace venció. Generá uno nuevo y volvé a tocar Abrir Telegram.",
    };
  }

  const cfg = await getRawTelegramConfig(orgId);
  if (!cfg.botToken) {
    return { ok: false, subscribed: false, message: "Falta el token del bot de Telegram." };
  }

  const knownChats = await readKnownChats(cfg.botToken);
  const recentPrivate = knownChats.find(
    (c) =>
      (c.type === "private" || Number(c.chatId) > 0) &&
      (c.lastMessageAtSec || 0) >= entry.createdAtSec - 15,
  );
  if (!recentPrivate) {
    return {
      ok: false,
      subscribed: false,
      message: "Todavía no vimos tu mensaje en Telegram. Tocá Abrir Telegram, apretá INICIAR y después tocá Verificar.",
    };
  }

  await activateAgentChatLink(entry, cfg.botToken, {
    chatId: recentPrivate.chatId,
    title: recentPrivate.title,
  }, fetchImpl);
  delete pendingLinks[cleanCode];
  await writePendingAgentLinks(pendingLinks);

  return { ok: true, subscribed: true, chatTitle: recentPrivate.title };
}

export async function getAgentTelegramMap(
  orgId: string,
): Promise<Record<string, { chatId: string; title: string; linkedAt: string; active: boolean }>> {
  const [cfg, map] = await Promise.all([
    getRawTelegramConfig(orgId),
    readAgentChatsMap(orgId),
  ]);
  const out: Record<string, { chatId: string; title: string; linkedAt: string; active: boolean }> = {};
  for (const [uid, entry] of Object.entries(map)) {
    if (!entry?.chatId) continue;
    out[uid] = {
      chatId: entry.chatId,
      title: entry.title,
      linkedAt: entry.linkedAt,
      active: cfg.chatIds.includes(entry.chatId),
    };
  }
  return out;
}

export async function unlinkAgentTelegram(orgId: string, userId: string): Promise<void> {
  const map = await readAgentChatsMap(orgId);
  const existing = map[userId];
  if (!existing?.chatId) return;

  const removedChatId = existing.chatId;
  delete map[userId];
  await prisma.setting.upsert({
    where: { key: agentChatsKey(orgId) },
    create: { key: agentChatsKey(orgId), value: JSON.stringify(map) },
    update: { value: JSON.stringify(map) },
  });

  const stillUsedByAnother = Object.values(map).some((v) => v?.chatId === removedChatId);
  if (!stillUsedByAnother) {
    const cfg = await getRawTelegramConfig(orgId);
    if (cfg.chatIds.includes(removedChatId)) {
      await saveTelegramConfig(orgId, {
        chatIds: cfg.chatIds.filter((id) => id !== removedChatId),
      });
    }
  }
}
