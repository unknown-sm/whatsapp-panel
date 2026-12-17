import crypto from "crypto";
import prisma from "../lib/prisma";
import { encrypt, decrypt } from "./crypto.service";

export interface TelegramStoredConfig {
  botTokenEncrypted?: string;
  chatIds: string[];
  enabled: boolean;
  notifyEscalations: boolean;
  notifyOrders: boolean;
  botUsername?: string;
}

export interface TelegramResolvedConfig {
  botToken: string;
  chatIds: string[];
  enabled: boolean;
  notifyEscalations: boolean;
  notifyOrders: boolean;
  botUsername: string;
  source: { token: "db" | "env" | "none"; envTokenConfigured: boolean };
}

export interface TelegramDetectedChat {
  chatId: string;
  type: string;
  title: string;
  username?: string;
  lastText?: string;
}

export interface TelegramInlineButton {
  text: string;
  url: string;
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

  return {
    html: lines.join("\n"),
    buttons: buildActionButtons(params.conversationId, digits, params.appUrl),
  };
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
      botUsername: parsed.botUsername || undefined,
    };
  } catch {
    return null;
  }
}

export async function getRawTelegramConfig(orgId: string): Promise<TelegramResolvedConfig> {
  const stored = await readStoredConfig(orgId);
  const envToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || "";
  const envChats = parseChatIds(process.env.TELEGRAM_CHAT_ID);

  let dbToken = "";
  if (stored?.botTokenEncrypted) {
    try {
      dbToken = decrypt(stored.botTokenEncrypted).trim();
    } catch {
      dbToken = "";
    }
  }

  const botToken = dbToken || envToken;
  const chatIds = stored?.chatIds?.length ? stored.chatIds : envChats;

  return {
    botToken,
    chatIds,
    enabled: stored ? stored.enabled : true,
    notifyEscalations: stored ? stored.notifyEscalations : true,
    notifyOrders: stored ? stored.notifyOrders : true,
    botUsername: stored?.botUsername || "",
    source: {
      token: dbToken ? "db" : envToken ? "env" : "none",
      envTokenConfigured: !!envToken,
    },
  };
}

export async function getPublicTelegramConfig(orgId: string) {
  const cfg = await getRawTelegramConfig(orgId);
  let botUsername = cfg.botUsername;
  if (cfg.botToken && !botUsername) {
    try {
      const info = await getTelegramBotInfo(cfg.botToken);
      botUsername = info.username;
    } catch {
      botUsername = "";
    }
  }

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

export async function saveTelegramConfig(
  orgId: string,
  input: {
    botToken?: string;
    chatIds?: string[] | string;
    enabled?: boolean;
    notifyEscalations?: boolean;
    notifyOrders?: boolean;
  },
) {
  const existing = await readStoredConfig(orgId);
  const newRawToken = typeof input.botToken === "string" ? input.botToken.trim() : "";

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
    ...(botUsername ? { botUsername } : {}),
  };

  await prisma.setting.upsert({
    where: { key: settingKey(orgId) },
    create: { key: settingKey(orgId), value: JSON.stringify(next) },
    update: { value: JSON.stringify(next) },
  });

  return getPublicTelegramConfig(orgId);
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

export async function notifyTelegramEscalation(
  orgId: string,
  params: {
    contactName?: string | null;
    contactPhone: string;
    lastUserMessage?: string;
    botReply?: string;
    conversationId: string;
    appUrl?: string;
  },
): Promise<void> {
  try {
    const cfg = await getRawTelegramConfig(orgId);
    if (!cfg.enabled || !cfg.notifyEscalations || !cfg.botToken || cfg.chatIds.length === 0) return;

    const payload = buildTelegramEscalationMessage({
      ...params,
      appUrl: params.appUrl || resolveAppUrl(),
    });
    const { errors } = await broadcastToChats(cfg.botToken, cfg.chatIds, payload.html, payload.buttons);
    if (errors.length > 0) {
      console.warn("[TELEGRAM] Fallo parcial enviando derivacion:", errors.join("; "));
    }
  } catch (err) {
    console.warn("[TELEGRAM] Error enviando alerta de derivacion:", (err as Error).message);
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
    conversationId: string;
    appUrl?: string;
  },
): Promise<void> {
  try {
    const cfg = await getRawTelegramConfig(orgId);
    if (!cfg.enabled || !cfg.notifyOrders || !cfg.botToken || cfg.chatIds.length === 0) return;

    const payload = buildTelegramOrderMessage({
      ...params,
      appUrl: params.appUrl || resolveAppUrl(),
    });
    const { errors } = await broadcastToChats(cfg.botToken, cfg.chatIds, payload.html, payload.buttons);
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
  overrides?: { botToken?: string; chatIds?: string[] | string },
) {
  const cfg = await getRawTelegramConfig(orgId);
  const botToken = overrides?.botToken?.trim() || cfg.botToken;
  const chatIds =
    overrides?.chatIds !== undefined ? parseChatIds(overrides.chatIds) : cfg.chatIds;

  if (!botToken) throw new Error("Falta configurar el token del bot de Telegram");
  if (chatIds.length === 0) {
    throw new Error("Agrega al menos un Chat ID (usa Detectar chats despues de escribirle al bot)");
  }

  const appUrl = resolveAppUrl();
  const convUrl = `${appUrl}/conversations`;
  const buttons = isPublicHttpUrl(convUrl)
    ? [[{ text: "💬 Abrir Inbox en CRM", url: convUrl }]]
    : undefined;
  const html =
    "🔔 <b>Prueba de alertas Seiva CRM</b>\n" +
    "Las notificaciones de pedidos y clientes por atender están conectadas correctamente.";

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

/* ── Auto-vinculacion por vendedora (1 toque desde la PWA) ── */

const AGENT_CHATS_PREFIX = "telegram_agent_chats_";
const AGENT_LINK_TTL_MS = 15 * 60 * 1000;
const pendingAgentLinks = new Map<
  string,
  { orgId: string; userId: string; userName: string; expiresAt: number; createdAtSec: number }
>();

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

function pruneExpiredAgentLinks() {
  const now = Date.now();
  for (const [k, v] of pendingAgentLinks.entries()) {
    if (v.expiresAt <= now) pendingAgentLinks.delete(k);
  }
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
  if (cfg.botUsername) return cfg.botUsername.replace(/^@+/, "").trim();
  if (!cfg.botToken) return "";
  try {
    const info = await getTelegramBotInfo(cfg.botToken);
    return (info.username || "").replace(/^@+/, "").trim();
  } catch {
    return "";
  }
}

export async function getAgentTelegramStatus(orgId: string, userId: string) {
  const [cfg, map] = await Promise.all([
    getRawTelegramConfig(orgId),
    readAgentChatsMap(orgId),
  ]);
  const botUsername = await resolveBotUsername(cfg);
  const linked = map[userId];
  const subscribed = Boolean(linked?.chatId && cfg.chatIds.includes(linked.chatId));

  return {
    available: Boolean(cfg.botToken && botUsername),
    botUsername,
    subscribed,
    chatTitle: subscribed ? linked.title : null,
  };
}

export async function createAgentTelegramLink(
  orgId: string,
  userId: string,
  userName?: string | null,
) {
  pruneExpiredAgentLinks();
  const cfg = await getRawTelegramConfig(orgId);
  if (!cfg.botToken) {
    throw new Error("El administrador todavía no configuró el bot de Telegram.");
  }
  const botUsername = await resolveBotUsername(cfg);
  if (!botUsername) {
    throw new Error("No se pudo obtener el usuario del bot de Telegram.");
  }

  const code = `seiva_${crypto.randomBytes(5).toString("hex")}`;
  const cleanUsername = botUsername.replace(/^@+/, "").trim();
  pendingAgentLinks.set(code, {
    orgId,
    userId,
    userName: (userName || "").trim() || "Vendedora",
    expiresAt: Date.now() + AGENT_LINK_TTL_MS,
    createdAtSec: Math.floor(Date.now() / 1000),
  });

  return {
    botUsername: cleanUsername,
    code,
    deepLink: `https://t.me/${cleanUsername}?start=${code}`,
    tgAppLink: `tg://resolve?domain=${cleanUsername}&start=${code}`,
  };
}

export async function confirmAgentTelegramLink(
  orgId: string,
  userId: string,
  code: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; subscribed: boolean; chatTitle?: string; message?: string }> {
  const cleanCode = String(code || "").trim();
  const entry = cleanCode ? pendingAgentLinks.get(cleanCode) : undefined;
  if (!entry || entry.expiresAt <= Date.now() || entry.orgId !== orgId || entry.userId !== userId) {
    if (cleanCode) pendingAgentLinks.delete(cleanCode);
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

  const res = await fetchImpl(`https://api.telegram.org/bot${cfg.botToken.trim()}/getUpdates?limit=50`);
  const data = (await res.json().catch(() => null)) as any;
  if (!res.ok || !data?.ok) {
    throw new Error(data?.description || "No se pudieron consultar los mensajes de Telegram.");
  }

  const updates = data.result || [];
  const match =
    findStartCodeChatInUpdates(updates, cleanCode) ||
    findRecentPrivateStartInUpdates(updates, entry.createdAtSec);
  if (!match) {
    return {
      ok: false,
      subscribed: false,
      message: "Todavía no vimos tu mensaje en Telegram. Tocá Abrir Telegram, apretá INICIAR y después tocá Confirmar.",
    };
  }

  await saveTelegramConfig(orgId, {
    chatIds: [...cfg.chatIds, match.chatId],
    enabled: true,
    notifyEscalations: true,
    notifyOrders: true,
  });
  await writeAgentChatMapping(orgId, userId, { chatId: match.chatId, title: match.title });
  pendingAgentLinks.delete(cleanCode);

  const appUrl = resolveAppUrl();
  const convUrl = `${appUrl}/conversations`;
  const buttons = isPublicHttpUrl(convUrl)
    ? [[{ text: "💬 Abrir Conversaciones en CRM", url: convUrl }]]
    : undefined;
  await sendTelegramHtml(
    cfg.botToken,
    match.chatId,
    `✅ <b>Alertas activadas para ${escapeTelegramHtml(entry.userName)}</b>\n` +
      "A partir de ahora vas a recibir acá cada pedido confirmado y cada cliente que necesite atención humana.",
    buttons,
    fetchImpl,
  ).catch(() => {});

  return { ok: true, subscribed: true, chatTitle: match.title };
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
