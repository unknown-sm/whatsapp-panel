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
import { getDispatchConfig, getDispatchWindowStatus, type DispatchWindowStatus } from "./dispatch.service";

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
      !lowerTags.some((t) => /falta-gps|falta gps/i.test(t)) &&
      deal.contact?.latitude !== null &&
      deal.contact?.latitude !== undefined;
    const orderTracking = detectHumanOrderFollowUpState({
      dealCreatedAt: deal.createdAt,
      dealUpdatedAt: deal.updatedAt,
      status: deal.status,
      tags: deal.tags,
      hasGps,
      humanTakeover: Boolean(conv?.humanTakeover),
      humanTakeoverAt: (conv?.contextVars as any)?.humanTakeoverAt || null,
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

const TAG_HUMAN_RECONFIRMED = "reconfirmado-humano";
const TAG_IN_TRANSIT = "en-camino";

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
  status?: string | null;
  tags?: string[] | null;
  hasGps?: boolean;
  humanTakeover: boolean;
  humanTakeoverAt?: string | null;
  messages: Array<{ direction: string; content: string; timestamp: Date }>;
  dispatchStatus?: Pick<DispatchWindowStatus, "isOpenForToday" | "autoTransitMinutes">;
  now?: Date;
}): OrderTrackingInfo {
  const nowMs = (params.now || new Date()).getTime();
  const lowerTags = (params.tags || []).map((t) => t.toLowerCase());

  const maybeAutoTransit = (
    base: OrderTrackingInfo,
    reconfirmedAtMs: number | null,
  ): OrderTrackingInfo => {
    const ds = params.dispatchStatus;
    if (!ds) return base;
    if (!ds.isOpenForToday) {
      return { ...base, scheduledForTomorrow: true };
    }
    if (
      ds.autoTransitMinutes > 0 &&
      params.hasGps !== false &&
      reconfirmedAtMs !== null &&
      Number.isFinite(reconfirmedAtMs) &&
      nowMs - reconfirmedAtMs >= ds.autoTransitMinutes * 60_000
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
    const reconfirmedAtMs = params.dealUpdatedAt
      ? new Date(params.dealUpdatedAt).getTime()
      : new Date(params.dealCreatedAt).getTime();
    return maybeAutoTransit(
      { humanContacted: true, autoStage: null, stateLabel: "manual" },
      reconfirmedAtMs,
    );
  }

  const createdMs = new Date(params.dealCreatedAt).getTime();
  const takeoverMs = params.humanTakeoverAt ? new Date(params.humanTakeoverAt).getTime() : NaN;
  const hasHumanTakeoverAfterOrder =
    params.humanTakeover && Number.isFinite(takeoverMs) && takeoverMs >= createdMs;

  const afterOrder = [...(params.messages || [])]
    .filter((m) => new Date(m.timestamp).getTime() > createdMs)
    .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

  const humanStartMs = Number.isFinite(takeoverMs)
    ? Math.max(createdMs, takeoverMs - 5000)
    : createdMs;

  const humanOutbound = params.humanTakeover
    ? afterOrder.filter((m) => m.direction === "outbound" && new Date(m.timestamp).getTime() >= humanStartMs)
    : [];

  const humanContacted = hasHumanTakeoverAfterOrder || humanOutbound.length > 0;
  if (!humanContacted) {
    return { humanContacted: false, autoStage: null, stateLabel: "no_contact" };
  }

  if (humanOutbound.some((m) => HUMAN_IN_TRANSIT_RE.test(m.content || ""))) {
    return { humanContacted: true, autoStage: "in_transit", stateLabel: "auto_in_transit" };
  }

  const reconfirmedMsg = humanOutbound.find((m) => HUMAN_RECONFIRMED_RE.test(m.content || ""));
  if (reconfirmedMsg) {
    return maybeAutoTransit(
      { humanContacted: true, autoStage: "human_reconfirmed", stateLabel: "auto_reconfirmed" },
      new Date(reconfirmedMsg.timestamp).getTime(),
    );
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
    return maybeAutoTransit(
      { humanContacted: true, autoStage: "human_reconfirmed", stateLabel: "auto_reconfirmed" },
      new Date(customerConfirmMsg.timestamp).getTime(),
    );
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
  const cleaned = (currentTags || []).filter(
    (t) => t.toLowerCase() !== TAG_HUMAN_RECONFIRMED && t.toLowerCase() !== TAG_IN_TRANSIT,
  );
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
  targetStage: ConfirmedOrderStage,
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
  const nextTags = applyConfirmedOrderStageTransition(existing.tags, targetStage);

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
  const prefix = params.notePrefix?.trim() || "Pedido detectado por IA";
  const noteText = `${prefix}${params.city ? ` (${params.city})` : ""}: ${params.summary}`;
  const baseTags = Array.from(
    new Set(["pedido-bot", ...(params.city ? [params.city] : []), ...(params.extraTags || [])]),
  );

  const twelveHoursAgo = new Date(Date.now() - 12 * 60 * 60 * 1000);
  const recentOpenDeal = await prisma.deal.findFirst({
    where: {
      contactId: params.contactId,
      status: "OPEN",
      createdAt: { gte: twelveHoursAgo },
    },
    orderBy: { createdAt: "desc" },
  });

  if (recentOpenDeal) {
    const mergedTags = params.extraTags?.length
      ? Array.from(new Set([...(recentOpenDeal.tags || []), ...params.extraTags]))
      : (recentOpenDeal.tags || []).filter((t) => t !== "falta-gps");
    const deal = await prisma.deal.update({
      where: { id: recentOpenDeal.id },
      data: {
        name: dealTitle,
        ...(params.value > 0 ? { value: params.value } : {}),
        currency: recentOpenDeal.currency || "PYG",
        tags: mergedTags,
        notes: noteText,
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
    },
    include: { contact: true, stage: true },
  });

  addScoreByCondition(deal.orgId || "", params.contactId, "DEAL_CREATED", `Pedido IA: ${deal.name}`).catch(() => {});
  return { deal, created: true };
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

export async function getRevenueSummary() {
  const [totalValue, totalDeals, wonValue, wonDeals, openValue, openDeals, avgDealValue] = await Promise.all([
    prisma.deal.aggregate({ _sum: { value: true } }),
    prisma.deal.count(),
    prisma.deal.aggregate({ where: { status: "WON" }, _sum: { value: true } }),
    prisma.deal.count({ where: { status: "WON" } }),
    prisma.deal.aggregate({ where: { status: "OPEN" }, _sum: { value: true } }),
    prisma.deal.count({ where: { status: "OPEN" } }),
    prisma.deal.aggregate({ _avg: { value: true } }),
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
