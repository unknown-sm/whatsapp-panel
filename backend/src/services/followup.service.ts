import prisma from "../lib/prisma";
import { z } from "zod";
import { sendWhatsAppMessage } from "./whatsapp.service";
import { sendTemplate, resolveFollowUpTemplateVariables } from "./template.service";
import { isBlacklisted } from "./blacklist.service";
import { addScoreByCondition } from "./leadscore.service";
import { canSendFreeForm, trackOutbound } from "./session.service";
import { getIo } from "../lib/socket";

export async function getFollowUpRules(botId?: string, orgId?: string) {
  const where: any = {};
  if (botId) where.botId = botId;
  if (orgId) where.orgId = orgId;
  return prisma.followUpRule.findMany({ where, orderBy: { createdAt: "desc" } });
}

export type FollowUpWindowScope = "all" | "window_24h" | "fep_72h";

const WINDOW_SCOPE_SCHEMA = z.enum(["all", "window_24h", "fep_72h"]);

/**
 * Selecciona la primera regla de seguimiento compatible con el tipo de ventana del contacto
 * (anuncio CTWA de 72h vs ventana orgánica de 24h) que todavía tenga intentos disponibles.
 * Prioriza reglas específicas del tipo de ventana y usa "all" como respaldo.
 */
export function selectFollowUpRuleForWindow<T extends { id: string; maxAttempts: number; delayHours: number; windowScope?: string | null }>(
  rules: T[],
  attemptsByRuleId: Map<string, number> | Record<string, number>,
  isFep72h: boolean,
): T | undefined {
  const targetScope: FollowUpWindowScope = isFep72h ? "fep_72h" : "window_24h";
  const getUsed = (id: string) =>
    attemptsByRuleId instanceof Map ? attemptsByRuleId.get(id) || 0 : attemptsByRuleId[id] || 0;

  const sorted = [...rules].sort((a, b) => a.delayHours - b.delayHours);
  const specific = sorted.filter((r) => (r.windowScope || "all") === targetScope);
  const general = sorted.filter((r) => (r.windowScope || "all") === "all");

  const specificMatch = specific.find((r) => getUsed(r.id) < r.maxAttempts);
  if (specificMatch) return specificMatch;
  return general.find((r) => getUsed(r.id) < r.maxAttempts);
}

export async function createFollowUpRule(data: any) {
  const parsed = z.object({
    botId: z.string().uuid(),
    stepId: z.string().uuid().optional(),
    // Minimo ~1 minuto (0.017h) para permitir reglas de prueba en tiempo real
    delayHours: z.number().min(0.017),
    maxAttempts: z.number().int().min(1).max(5).default(3),
    message: z.string().min(1),
    templateId: z.string().uuid().optional(),
    windowScope: WINDOW_SCOPE_SCHEMA.default("all"),
    isActive: z.boolean().default(true),
    orgId: z.string().optional(),
  }).parse(data);

  return prisma.followUpRule.create({ data: parsed as any });
}

export async function updateFollowUpRule(id: string, data: any, orgId?: string) {
  if (orgId) {
    const existing = await prisma.followUpRule.findFirst({ where: { id, orgId }, select: { id: true } });
    if (!existing) return null;
  }
  const safeData: any = { ...data };
  if (safeData.windowScope !== undefined) {
    safeData.windowScope = WINDOW_SCOPE_SCHEMA.parse(safeData.windowScope);
  }
  return prisma.followUpRule.update({ where: { id }, data: safeData });
}

export async function deleteFollowUpRule(id: string, orgId?: string) {
  if (orgId) {
    const existing = await prisma.followUpRule.findFirst({ where: { id, orgId }, select: { id: true } });
    if (!existing) return null;
  }
  return prisma.followUpRule.delete({ where: { id } });
}

export async function getFollowUpStats(orgId?: string) {
  const rules = await prisma.followUpRule.findMany({
    where: orgId ? { orgId } : {},
    include: { bot: true },
  });
  const stats = [];

  for (const rule of rules) {
    const attemptRows = await prisma.followUpAttempt.findMany({
      where: { ruleId: rule.id, status: "sent" },
      select: {
        id: true,
        replied: true,
        sentAt: true,
        conversation: { select: { contactId: true } },
      },
    });
    const attempts = attemptRows.length;
    const replied = attemptRows.filter((a) => a.replied).length;

    const firstSentByContact = new Map<string, Date>();
    for (const a of attemptRows) {
      const cid = a.conversation?.contactId;
      if (!cid) continue;
      const prev = firstSentByContact.get(cid);
      if (!prev || a.sentAt < prev) firstSentByContact.set(cid, a.sentAt);
    }

    let convertedOrders = 0;
    let convertedValue = 0;
    const contactIds = Array.from(firstSentByContact.keys());
    if (contactIds.length > 0) {
      const [wonDeals, confirmedTags] = await Promise.all([
        prisma.deal.findMany({
          where: {
            contactId: { in: contactIds },
            status: "WON",
            ...(orgId ? { orgId } : {}),
          },
          select: { contactId: true, value: true, updatedAt: true },
        }),
        prisma.contactTags.findMany({
          where: {
            contactId: { in: contactIds },
            tag: { name: { equals: "Pedido confirmado", mode: "insensitive" } },
          },
          select: { contactId: true },
        }),
      ]);

      const convertedContacts = new Set<string>();
      for (const d of wonDeals) {
        if (!d.contactId) continue;
        const firstSent = firstSentByContact.get(d.contactId);
        if (firstSent && d.updatedAt >= firstSent) {
          convertedContacts.add(d.contactId);
          convertedValue += Number(d.value || 0);
        }
      }
      for (const ct of confirmedTags) {
        if (!convertedContacts.has(ct.contactId)) {
          convertedContacts.add(ct.contactId);
        }
      }
      convertedOrders = convertedContacts.size;
    }

    const uniqueContacts = contactIds.length;
    stats.push({
      ruleId: rule.id,
      botName: rule.bot.name,
      windowScope: ((rule as any).windowScope || "all") as FollowUpWindowScope,
      delayHours: rule.delayHours,
      maxAttempts: rule.maxAttempts,
      totalAttempts: attempts,
      reEngaged: replied,
      rate: attempts > 0 ? Math.round((replied / attempts) * 100) : 0,
      convertedOrders,
      convertedValue: Math.round(convertedValue),
      conversionRate: uniqueContacts > 0 ? Math.round((convertedOrders / uniqueContacts) * 100) : 0,
    });
  }

  return stats;
}

/**
 * Recalcula `nextFollowUpDueAt` de una conversación tras cualquier actividad
 * (inbound/outbound/asignación de bot). El cron luego solo consulta las filas
 * vencidas (`nextFollowUpDueAt <= now`) en vez de escanear todas las activas.
 */
const FOLLOWUP_OPEN_HOUR = 8;
const FOLLOWUP_CLOSE_HOUR = 21;

function getParaguayHour(date: Date): number {
  const hourStr = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Asuncion",
    hour: "2-digit",
    hour12: false,
  }).format(date);
  const h = Number(hourStr);
  return Number.isFinite(h) ? (h === 24 ? 0 : h) : 12;
}

/** Devuelve la próxima hora hábil de follow-up (08:15 AM Paraguay) si estamos en horario nocturno/madrugada. */
export function getNextFollowUpAllowedTime(now = new Date()): Date | null {
  const hour = getParaguayHour(now);
  if (hour >= FOLLOWUP_OPEN_HOUR && hour < FOLLOWUP_CLOSE_HOUR) {
    return null;
  }
  const waitHours = hour < FOLLOWUP_OPEN_HOUR ? FOLLOWUP_OPEN_HOUR - hour : 24 - hour + FOLLOWUP_OPEN_HOUR;
  return new Date(now.getTime() + waitHours * 60 * 60 * 1000 + 15 * 60 * 1000);
}

/**
 * Evita que una regla de follow-up escrita genéricamente para "suplementos" se envíe
 * hablando de suplementos a clientes que consultaron por filtros/hogar u otro producto,
 * y suaviza cierres agresivos de venta para mantener un tono consultivo y cálido.
 */
export function adaptFollowUpMessageForContext(
  rawMessage: string,
  context: {
    activePromo?: { name?: string | null; category?: string | null; message?: string | null } | null;
    recentText?: string;
  },
): string {
  let msg = String(rawMessage || "").trim();
  if (!msg) return msg;

  const promoName = context.activePromo?.name?.trim() || "";
  const promoCat = (context.activePromo?.category || "").toLowerCase();
  const combined = `${promoName} ${context.activePromo?.message || ""} ${context.recentText || ""}`.toLowerCase();
  const isHomeOrFilter =
    promoCat === "hogar" ||
    /\b(filtro|purificador|canilla|goma|sello|hogar|repuesto|grifo)\b/i.test(combined);

  if (/suplemento/i.test(msg) && (isHomeOrFilter || (promoCat !== "suplementos" && Boolean(promoName)))) {
    const replacement = /\b(filtro|purificador)\b/i.test(combined)
      ? "el *Filtro Purificador de Agua*"
      : promoName
        ? `*${promoName}*`
        : "nuestros productos";
    msg = msg
      .replace(/\bnuestros\s+suplementos\b/gi, replacement)
      .replace(/\bsuplementos\b/gi, replacement);
  }

  // Suavizar frases de cierre/venta desesperada en follow-ups para mantener tono consultivo
  const beforeSoften = msg;
  msg = msg
    .replace(/\s+y\s+te\s+paso\s+precios?(?:\s+y\s+opciones\s+de\s+env[ií]o)?\.?/gi, ".")
    .replace(/\s+y\s+coordinamos\s+(?:tu|el)\s+(?:pedido|env[ií]o)\.?/gi, ".")
    .replace(
      /\s*¿?(?:cu[aá]nt[oa]s?\s+(?:unidades?|frascos?)\s+(?:quer[eé]s|te\s+llev[aá]s|vas\s+a\s+llevar)|quer[eé]s\s+que\s+te\s+reserve|cerramos\s+tu\s+pedido|te\s+reservo\s+(?:el\s+tuyo|tu\s+pedido)|te\s+lo\s+agendo|aprovech[aá]\s+(?:antes|hoy|la\s+promo))[^.?!]*[?.!]?/gi,
      "",
    )
    .replace(/\s+([.?!])/g, "$1")
    .replace(/\.{2,}/g, ".")
    .replace(/\s{2,}/g, " ")
    .trim();

  if (msg !== beforeSoften && !/(ayud|duda|consulta|pregunt|contame)/i.test(msg)) {
    msg = `${msg}${/[.?!]$/.test(msg) ? " " : ". "}Si tenés alguna duda, contame tranquilo en qué te puedo ayudar.`;
  }

  return msg;
}

const FAREWELL_DISINTEREST_RE =
  /\b(no\s+me\s+interesa|no\s+gracias|no,?\s*gracias|no\s+quiero(?:\s+hablar|\s+nada|\s+m[aá]s)?|no\s+necesito|ya\s+no\s+necesito|ya\s+consegu[ií]|ya\s+compr[eé]|dej[aá]\s+nom[aá]s|no\s+me\s+escrib(?:as|an)|no\s+molest(?:es|en)|por\s+ahora\s+no|paso\s+por\s+ahora|no\s+voy\s+a\s+llevar|cancelar\s+todo)\b/i;

const FAREWELL_CLOSING_RE =
  /^(?:(?:ok|okay|dale|bueno|listo|perfecto|genial|entiendo|entendido|excelente|barbaro|b[aá]rbaro|s[ií]|si)[,.\s!]*)?(?:muchas\s+gracias|mil\s+gracias|gracias(?:\s+igual|\s+por\s+todo|\s+por\s+la\s+info)?|chau|chao|adi[oó]s|hasta\s+luego|hasta\s+pronto|nos\s+vemos|bye|buenas\s+noches|que\s+tengas\s+(?:un\s+)?buen\s+d[ií]a|igualmente|despu[eé]s\s+te\s+aviso|luego\s+te\s+aviso|te\s+aviso\s+cualquier\s+cosa|cualquier\s+cosa\s+te\s+(?:escribo|aviso))(?:[,.\s!]*(?:chau|chao|adi[oó]s|hasta\s+luego|gracias|buen\s+d[ií]a|bendiciones|saludos))?[.\s!😊🙏👍👌👋❤️]*$/i;

const FAREWELL_EMOJI_ONLY_RE = /^[\s👍👌🙏👋🤝✅❤️😊🙂]+$/u;

const CONTINUATION_SIGNAL_RE =
  /\?|\b(ten[eé]s|tienen|cu[aá]nto|precio|costo|sale|cuesta|otro|otra|prefiero|env[ií]o|delivery|mandame|enviame|quiero\s+\d|quiero\s+el|quiero\s+la|quiero\s+un|hola|buen\s+d[ií]a|buenas\s+tardes)\b/i;

/**
 * Detecta si el cliente se está despidiendo o indicando que no quiere seguir hablando.
 * Evita falsos positivos cuando el mensaje incluye una nueva consulta o pedido.
 */
export function detectConversationFarewell(text?: string | null): "disinterest" | "farewell" | null {
  const raw = String(text || "").trim();
  if (!raw || raw.length > 140) return null;

  const hasContinuation = CONTINUATION_SIGNAL_RE.test(raw);
  if (FAREWELL_DISINTEREST_RE.test(raw) && !hasContinuation) {
    return "disinterest";
  }

  if (raw.length <= 80 && !hasContinuation) {
    if (FAREWELL_EMOJI_ONLY_RE.test(raw)) return "farewell";
    if (FAREWELL_CLOSING_RE.test(raw)) return "farewell";
  }

  return null;
}

function extractCleanFirstName(contactName?: string | null): string {
  const raw = String(contactName || "").trim();
  if (!raw || /^\+?\d[\d\s-]{5,}$/.test(raw)) return "";
  const first = raw.split(/\s+/)[0]?.replace(/[^A-Za-zÁÉÍÓÚáéíóúÑñÜü]/g, "") || "";
  if (first.length < 2 || /^(cliente|usuario|whatsapp|admin|test)$/i.test(first)) return "";
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
}

export function buildFarewellReply(kind: "disinterest" | "farewell", contactName?: string | null): string {
  const name = extractCleanFirstName(contactName);
  const hi = name ? `${name}, ` : "";
  if (kind === "disinterest") {
    return `¡Entendido${name ? `, ${name}` : ""}! Gracias por avisarme, no te molesto más. Si en algún momento necesitás algo, acá estamos 😊`;
  }
  return `¡De nada! ${hi}que tengas un excelente día 😊 Cualquier cosa que necesites, escribime nomás.`;
}

function stableHash(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return h;
}

function inferProductTopic(context: {
  activePromo?: { name?: string | null; category?: string | null; message?: string | null } | null;
  recentText?: string;
}): string {
  const promoName = context.activePromo?.name?.trim() || "";
  if (promoName) {
    const cleaned = promoName
      .replace(/\b(promo|promoci[oó]n|delivery\s+gratis|oferta|\d+x\d+)\b/gi, "")
      .replace(/\s{2,}/g, " ")
      .trim();
    if (cleaned.length >= 3) return `*${cleaned}*`;
  }
  const combined = `${promoName} ${context.activePromo?.message || ""} ${context.recentText || ""}`;
  if (/\b(purificador|filtro\s+de\s+agua|filtro\s+purificador)\b/i.test(combined)) {
    return "el *Purificador de Agua*";
  }
  if (/\b(goma\s+sello|burlete)\b/i.test(combined)) {
    return "la *Goma Sello*";
  }
  if (/\bberberina\b/i.test(combined)) return "la *Berberina*";
  if (/\bor[eé]gano\b/i.test(combined)) return "el *Aceite de Orégano*";
  if (/\bomega\b/i.test(combined)) return "el *Omega*";
  return "lo que estuvimos viendo";
}

/**
 * Genera mensajes de seguimiento variados y naturales según el número de intento,
 * el nombre del cliente y el producto consultado, para evitar repetir el mismo texto.
 */
export function buildVariedFollowUpMessage(params: {
  rawMessage: string;
  attemptNumber: number;
  conversationId: string;
  contactName?: string | null;
  activePromo?: { name?: string | null; category?: string | null; message?: string | null } | null;
  recentText?: string;
}): string {
  const attempt = Math.max(1, Number(params.attemptNumber) || 1);
  const name = extractCleanFirstName(params.contactName);
  const saludo = name ? `Hola ${name}` : "Hola";
  const topic = inferProductTopic({ activePromo: params.activePromo, recentText: params.recentText });
  const seed = stableHash(`${params.conversationId}:${attempt}`);

  if (attempt === 1) {
    const adaptedRule = adaptFollowUpMessageForContext(params.rawMessage, {
      activePromo: params.activePromo,
      recentText: params.recentText,
    });
    const variants = [
      `${saludo}, ¿cómo estás? Te escribía por si te quedó alguna duda sobre ${topic} 😊`,
      `${saludo} 🙌 Quedé atento por si querías saber algún detalle más sobre ${topic}.`,
      `${saludo}, paso a consultarte tranquilo si pudiste ver la info de ${topic} o si te ayudo con algo más.`,
      adaptedRule && name && !adaptedRule.toLowerCase().includes(name.toLowerCase())
        ? adaptedRule.replace(/^hola\b/i, saludo)
        : adaptedRule,
    ].filter(Boolean);
    return variants[seed % variants.length];
  }

  if (attempt === 2) {
    const variants = [
      `${saludo}, paso a saludarte nomás 😊 Si necesitás que te aclare algo sobre ${topic} o el envío, avisame sin compromiso.`,
      `${saludo} 🙌 Seguimos a disposición por si te surgió alguna consulta sobre ${topic}.`,
      `${saludo}, te dejo este mensajito corto por si querías retomar lo de ${topic} cuando tengas un ratito.`,
    ];
    return variants[seed % variants.length];
  }

  const closingVariants = [
    `${saludo}, no te molesto más por ahora 😊 Si más adelante querés retomar lo de ${topic}, escribime cuando gustes. ¡Que tengas un excelente día!`,
    `${saludo}, dejo cerrada esta consulta para no incomodarte 🙌 Cualquier cosa que necesites más adelante sobre ${topic}, acá estamos.`,
    `${saludo}, te mando un saludo y no te escribo más por ahora 😊 Cuando quieras consultar de nuevo sobre ${topic}, avisame nomás.`,
  ];
  return closingVariants[seed % closingVariants.length];
}

const CONFIRMED_ORDER_TAG_RE = /\bpedido\s+confirmado\b/i;

export function shouldSkipFollowUpForContact(params: {
  contactTags?: string[];
  hasConfirmedOrRecentOrder?: boolean;
}): boolean {
  if (params.hasConfirmedOrRecentOrder) return true;
  const tags = params.contactTags || [];
  return tags.some((t) => CONFIRMED_ORDER_TAG_RE.test(String(t || "")));
}

async function hasConfirmedOrderBlock(contactId: string): Promise<boolean> {
  const [contactTags, recentDeals] = await Promise.all([
    prisma.contactTags.findMany({
      where: { contactId },
      include: { tag: { select: { name: true } } },
    }),
    prisma.deal.findMany({
      where: {
        contactId,
        OR: [
          { status: "OPEN" },
          { status: "WON", updatedAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) } },
        ],
      },
      select: { status: true, tags: true },
      take: 5,
    }),
  ]);
  const tagNames = contactTags.map((ct) => ct.tag?.name || "").filter(Boolean);
  const hasConfirmedOrRecentOrder = recentDeals.some((d) => {
    const dealTags = Array.isArray(d.tags) ? d.tags.map((t) => t.toLowerCase()) : [];
    if (d.status === "WON") return true;
    return !dealTags.includes("falta-gps");
  });
  return shouldSkipFollowUpForContact({ contactTags: tagNames, hasConfirmedOrRecentOrder });
}

export async function refreshFollowUpSchedule(conversationId: string) {
  const conv = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: {
      id: true,
      contactId: true,
      botId: true,
      status: true,
      humanTakeover: true,
      contextVars: true,
      followUpAttempts: { select: { ruleId: true } },
    },
  });
  if (!conv) return;

  const optedOut = Boolean((conv.contextVars as any)?.optedOutFollowUp);
  if (conv.status !== "active" || !conv.botId || conv.humanTakeover || optedOut || (await hasConfirmedOrderBlock(conv.contactId))) {
    await prisma.conversation.update({ where: { id: conv.id }, data: { nextFollowUpDueAt: null } });
    return;
  }

  const [rules, window] = await Promise.all([
    prisma.followUpRule.findMany({
      where: { botId: conv.botId, isActive: true },
      orderBy: { delayHours: "asc" },
    }),
    canSendFreeForm(conv.contactId),
  ]);

  const attemptsByRule = new Map<string, number>();
  for (const a of conv.followUpAttempts) {
    attemptsByRule.set(a.ruleId, (attemptsByRule.get(a.ruleId) || 0) + 1);
  }

  const rule = selectFollowUpRuleForWindow(rules as any[], attemptsByRule, Boolean(window.freeEntryPointActive));

  await prisma.conversation.update({
    where: { id: conv.id },
    data: { nextFollowUpDueAt: rule ? new Date(Date.now() + rule.delayHours * 60 * 60 * 1000) : null },
  });
}

// Cron job: procesa SOLO los follow-ups vencidos (índice sobre nextFollowUpDueAt)
export async function checkFollowUps() {
  const now = new Date();
  const conversations = await prisma.conversation.findMany({
    where: { status: "active", humanTakeover: false, nextFollowUpDueAt: { lte: now } },
    include: {
      contact: true,
      followUpAttempts: true,
    },
  });

  for (const conv of conversations) {
    try {
      const deferTo = getNextFollowUpAllowedTime(now);
      if (deferTo) {
        await prisma.conversation.update({
          where: { id: conv.id },
          data: { nextFollowUpDueAt: deferTo },
        });
        continue;
      }

      const [rules, window] = await Promise.all([
        prisma.followUpRule.findMany({
          where: { botId: conv.botId!, isActive: true },
          orderBy: { delayHours: "asc" },
        }),
        canSendFreeForm(conv.contactId),
      ]);

      const attemptsByRule = new Map<string, number>();
      for (const a of conv.followUpAttempts) {
        attemptsByRule.set(a.ruleId, (attemptsByRule.get(a.ruleId) || 0) + 1);
      }

      // Elegir la primera regla compatible con la ventana (72h anuncio vs 24h orgánico) con intentos disponibles
      const rule = selectFollowUpRuleForWindow(rules as any[], attemptsByRule, Boolean(window.freeEntryPointActive));

      if (!rule) {
        // Sin intentos disponibles: detenemos el follow-up sin ensuciar la cola humana
        await prisma.conversation.update({
          where: { id: conv.id },
          data: { nextFollowUpDueAt: null },
        });
        continue;
      }

      if (
        Boolean((conv.contextVars as any)?.optedOutFollowUp) ||
        (await isBlacklisted(conv.contactId)) ||
        (await hasConfirmedOrderBlock(conv.contactId))
      ) {
        await prisma.conversation.update({ where: { id: conv.id }, data: { nextFollowUpDueAt: null } });
        continue;
      }

      const attemptCount = attemptsByRule.get(rule.id) || 0;

      const recentMsgs = await prisma.message.findMany({
        where: { conversationId: conv.id },
        orderBy: { timestamp: "desc" },
        take: 6,
        select: { content: true, direction: true },
      });
      const lastInbound = recentMsgs.find((m) => m.direction === "inbound");
      if (lastInbound && detectConversationFarewell(lastInbound.content)) {
        await prisma.conversation.update({ where: { id: conv.id }, data: { nextFollowUpDueAt: null } });
        continue;
      }

      const adaptedMessage = buildVariedFollowUpMessage({
        rawMessage: rule.message,
        attemptNumber: attemptCount + 1,
        conversationId: conv.id,
        contactName: conv.contact.name,
        activePromo: (conv.contextVars as any)?.activePromo,
        recentText: recentMsgs.map((m) => m.content || "").join(" "),
      });

      let sent = false;
      let status = "sent";
      let content = adaptedMessage;

      if (window.allowed) {
        // Ventana de 24h abierta o Free Entry Point de 72h activo: texto libre
        sent = await sendWhatsAppMessage(conv.contact.phone, adaptedMessage);
        if (sent) trackOutbound(conv.contactId).catch(() => {});
      } else if (rule.templateId && conv.orgId) {
        // Ventana cerrada: solo template aprobado (gratis si hay FEP activo)
        try {
          const template = await prisma.messageTemplate.findFirst({
            where: { id: rule.templateId, orgId: conv.orgId },
          });
          if (!template || template.status !== "APPROVED") {
            sent = false;
          } else {
            const deal = await prisma.deal.findFirst({
              where: { contactId: conv.contactId },
              orderBy: { updatedAt: "desc" },
              select: { name: true, value: true },
            });
            const vars = resolveFollowUpTemplateVariables(template, {
              contactName: conv.contact.name,
              activePromo: (conv.contextVars as any)?.activePromo,
              deal,
            });
            await sendTemplate(conv.contact.phone, rule.templateId, vars, conv.orgId);
            sent = true;
            content = `[Plantilla: ${template.name}] ${template.bodyText.replace(/\{\{(\d+)\}\}/g, (p, i) => vars[Number(i) - 1] || p)}`;
            trackOutbound(conv.contactId).catch(() => {});
          }
        } catch {
          sent = false;
        }
      } else {
        // Ventana cerrada y sin template configurado: no se puede escribir (Meta 131047).
        // Se registra el intento para cortar el reintento en bucle y se pasa a agente.
        status = "skipped_window_closed";
      }

      if (!sent && status === "sent") status = "failed";

      await prisma.followUpAttempt.create({
        data: {
          conversationId: conv.id,
          ruleId: rule.id,
          attemptNumber: attemptCount + 1,
          status,
        },
      });

      if (sent) {
        await prisma.message.create({
          data: {
            conversationId: conv.id,
            direction: "outbound",
            type: "text",
            content,
          },
        });

        getIo().emit("message:new", {
          conversationId: conv.id,
          content,
          direction: "outbound",
          timestamp: new Date().toISOString(),
        });
        // Lead scoring: MESSAGE_SENT
        addScoreByCondition(conv.orgId || "", conv.contactId, "MESSAGE_SENT", "Follow-up enviado").catch(() => {});
      }

      // Reprogramar o terminar: al agotarse los intentos (o saltar por ventana cerrada),
      // solo detenemos la agenda sin mover leads fríos a `waiting_agent` para no ensuciar la cola humana.
      const exhausted = attemptCount + 1 >= rule.maxAttempts || status === "skipped_window_closed";
      await prisma.conversation.update({
        where: { id: conv.id },
        data: exhausted
          ? { nextFollowUpDueAt: null }
          : { nextFollowUpDueAt: new Date(Date.now() + rule.delayHours * 60 * 60 * 1000) },
      });
    } catch (err) {
      console.error(`Follow-up error en conversación ${conv.id}:`, err);
    }
  }
}

/**
 * Simulación (dry-run) del cron: NO envía nada. Devuelve, por cada
 * conversación activa con follow-up vencido o programado, qué haría el
 * sistema ahora mismo y por qué — para probar en tiempo real contra las
 * políticas de Meta (ventana 24h, FEP 72h, template requerido).
 */
export async function previewFollowUps(orgId?: string) {
  const now = new Date();
  const conversations = await prisma.conversation.findMany({
    where: { status: "active", humanTakeover: false, botId: { not: null }, ...(orgId ? { orgId } : {}) },
    include: { contact: true, followUpAttempts: true, bot: { select: { name: true } } },
    take: 50,
  });

  const items = [];
  for (const conv of conversations) {
    const [rules, window, blacklisted, confirmedOrderBlocked] = await Promise.all([
      prisma.followUpRule.findMany({
        where: { botId: conv.botId!, isActive: true },
        orderBy: { delayHours: "asc" },
      }),
      canSendFreeForm(conv.contactId),
      isBlacklisted(conv.contactId),
      hasConfirmedOrderBlock(conv.contactId),
    ]);
    if (rules.length === 0) continue;

    const attemptsByRule = new Map<string, number>();
    for (const a of conv.followUpAttempts) {
      attemptsByRule.set(a.ruleId, (attemptsByRule.get(a.ruleId) || 0) + 1);
    }
    const rule = selectFollowUpRuleForWindow(rules as any[], attemptsByRule, Boolean(window.freeEntryPointActive));

    let action: string;
    let metaPolicy: string;
    if (blacklisted) {
      action = "skip_blacklist";
      metaPolicy = "Contacto en lista negra: no se envía nada.";
    } else if (confirmedOrderBlocked) {
      action = "skip_confirmed_order";
      metaPolicy = "Cliente con pedido confirmado o reciente: no se envía seguimiento de venta.";
    } else if (!rule) {
      action = "no_matching_rule";
      metaPolicy = "Sin reglas activas con intentos disponibles para este tipo de ventana.";
    } else if (window.allowed && window.freeEntryPointActive) {
      action = "send_freeform_fep";
      metaPolicy = "Free Entry Point (anuncio CTWA, 72h): texto libre permitido y sin cargo.";
    } else if (window.allowed) {
      action = "send_freeform";
      metaPolicy = "Ventana de servicio de 24h abierta: texto libre permitido.";
    } else if (rule.templateId) {
      action = "send_template";
      metaPolicy = "Ventana cerrada: solo se puede enviar el template aprobado.";
    } else {
      action = "blocked_window_closed";
      metaPolicy = "Ventana cerrada y sin template: no se envía para evitar rechazo de Meta (131047).";
    }

    items.push({
      conversationId: conv.id,
      contact: { id: conv.contactId, name: conv.contact.name, phone: conv.contact.phone },
      bot: conv.bot?.name,
      dueAt: conv.nextFollowUpDueAt,
      dueNow: !!conv.nextFollowUpDueAt && conv.nextFollowUpDueAt <= now,
      window: {
        open: window.allowed,
        reason: window.reason,
        expiresAt: window.expiresAt,
        freeEntryPointActive: window.freeEntryPointActive || false,
        freeEntryPointUntil: window.freeEntryPointUntil,
      },
      rule: rule
        ? { id: rule.id, windowScope: ((rule as any).windowScope || "all"), delayHours: rule.delayHours, maxAttempts: rule.maxAttempts, attemptsUsed: attemptsByRule.get(rule.id) || 0, hasTemplate: !!rule.templateId }
        : null,
      action,
      metaPolicy,
    });
  }
  return { now, count: items.length, items };
}
