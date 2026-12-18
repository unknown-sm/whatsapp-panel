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

export async function createFollowUpRule(data: any) {
  const parsed = z.object({
    botId: z.string().uuid(),
    stepId: z.string().uuid().optional(),
    // Minimo ~1 minuto (0.017h) para permitir reglas de prueba en tiempo real
    delayHours: z.number().min(0.017),
    maxAttempts: z.number().int().min(1).max(5).default(3),
    message: z.string().min(1),
    templateId: z.string().uuid().optional(),
    isActive: z.boolean().default(true),
    orgId: z.string().optional(),
  }).parse(data);

  return prisma.followUpRule.create({ data: parsed });
}

export async function updateFollowUpRule(id: string, data: any, orgId?: string) {
  if (orgId) {
    const existing = await prisma.followUpRule.findFirst({ where: { id, orgId }, select: { id: true } });
    if (!existing) return null;
  }
  return prisma.followUpRule.update({ where: { id }, data });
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
    const attempts = await prisma.followUpAttempt.count({ where: { ruleId: rule.id } });
    const replied = await prisma.followUpAttempt.count({ where: { ruleId: rule.id, replied: true } });
    stats.push({
      ruleId: rule.id,
      botName: rule.bot.name,
      totalAttempts: attempts,
      reEngaged: replied,
      rate: attempts > 0 ? Math.round((replied / attempts) * 100) : 0,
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
    select: { id: true, contactId: true, botId: true, status: true, humanTakeover: true },
  });
  if (!conv) return;

  if (conv.status !== "active" || !conv.botId || conv.humanTakeover || (await hasConfirmedOrderBlock(conv.contactId))) {
    await prisma.conversation.update({ where: { id: conv.id }, data: { nextFollowUpDueAt: null } });
    return;
  }

  // La regla más corta define el primer vencimiento
  const rule = await prisma.followUpRule.findFirst({
    where: { botId: conv.botId, isActive: true },
    orderBy: { delayHours: "asc" },
  });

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

      const rules = await prisma.followUpRule.findMany({
        where: { botId: conv.botId!, isActive: true },
        orderBy: { delayHours: "asc" },
      });

      // Elegir la primera regla que aún tiene intentos disponibles
      const rule = rules.find((r) => conv.followUpAttempts.filter((a) => a.ruleId === r.id).length < r.maxAttempts);

      if (!rule) {
        // Sin intentos disponibles: pasa a agente y no se reprograma
        await prisma.conversation.update({
          where: { id: conv.id },
          data: { status: "waiting_agent", nextFollowUpDueAt: null },
        });
        getIo().emit("conversation:updated", { id: conv.id, status: "waiting_agent" });
        continue;
      }

      if ((await isBlacklisted(conv.contactId)) || (await hasConfirmedOrderBlock(conv.contactId))) {
        await prisma.conversation.update({ where: { id: conv.id }, data: { nextFollowUpDueAt: null } });
        continue;
      }

      const attemptCount = conv.followUpAttempts.filter((a) => a.ruleId === rule.id).length;
      const window = await canSendFreeForm(conv.contactId);

      const recentMsgs = await prisma.message.findMany({
        where: { conversationId: conv.id },
        orderBy: { timestamp: "desc" },
        take: 6,
        select: { content: true },
      });
      const adaptedMessage = adaptFollowUpMessageForContext(rule.message, {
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
    const rules = await prisma.followUpRule.findMany({
      where: { botId: conv.botId!, isActive: true },
      orderBy: { delayHours: "asc" },
    });
    if (rules.length === 0) continue;

    const rule = rules.find((r) => conv.followUpAttempts.filter((a) => a.ruleId === r.id).length < r.maxAttempts);
    const window = await canSendFreeForm(conv.contactId);
    const blacklisted = await isBlacklisted(conv.contactId);
    const confirmedOrderBlocked = await hasConfirmedOrderBlock(conv.contactId);

    let action: string;
    let metaPolicy: string;
    if (blacklisted) {
      action = "skip_blacklist";
      metaPolicy = "Contacto en lista negra: no se envía nada.";
    } else if (confirmedOrderBlocked) {
      action = "skip_confirmed_order";
      metaPolicy = "Cliente con pedido confirmado o reciente: no se envía seguimiento de venta.";
    } else if (!rule) {
      action = "handoff_waiting_agent";
      metaPolicy = "Sin intentos disponibles: pasa a agente, no se envía nada.";
    } else if (window.allowed && window.freeEntryPointActive) {
      action = "send_freeform_fep";
      metaPolicy = "Free Entry Point (anuncio CTWA, 72h): texto libre permitido y sin cargo.";
    } else if (window.allowed) {
      action = "send_freeform";
      metaPolicy = "Ventana de servicio de 24h abierta: texto libre permitido.";
    } else if (rule.templateId) {
      action = "send_template";
      metaPolicy = "Ventana 24h cerrada: solo se puede enviar el template aprobado (sin cargo si hay FEP activo).";
    } else {
      action = "blocked_window_closed";
      metaPolicy = "Ventana 24h cerrada y sin template: Meta rechazaría (error 131047), se pasa a agente SIN enviar.";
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
        ? { id: rule.id, delayHours: rule.delayHours, maxAttempts: rule.maxAttempts, attemptsUsed: conv.followUpAttempts.filter((a) => a.ruleId === rule.id).length, hasTemplate: !!rule.templateId }
        : null,
      action,
      metaPolicy,
    });
  }
  return { now, count: items.length, items };
}
