import prisma from "../lib/prisma";
import { z } from "zod";
import { clearConversationTelegramAlerts } from "./telegram.service";
import { BLACKLIST_TAG_PRISMA_OR, isBlacklistTagName } from "./blacklist.service";

type WindowRecord = {
  windowExpiresAt: Date;
  isOpen: boolean;
  freeEntryPointUntil: Date | null;
};

/** Expone a la interfaz la ventana efectiva para mensajes de texto libre. */
export function withWindowFields<T extends { contact?: { conversationWindow?: WindowRecord | null } | null }>(conversation: T) {
  const window = conversation.contact?.conversationWindow;
  const now = Date.now();
  const regularOpen = !!window?.isOpen && window.windowExpiresAt.getTime() > now;
  const freeEntryPointOpen = !!window?.freeEntryPointUntil && window.freeEntryPointUntil.getTime() > now;
  const windowExpiresAt = regularOpen
    ? window!.windowExpiresAt
    : freeEntryPointOpen
      ? window!.freeEntryPointUntil
      : window?.windowExpiresAt || null;

  return {
    ...conversation,
    windowOpen: regularOpen || freeEntryPointOpen,
    windowExpiresAt,
    freeEntryPointUntil: window?.freeEntryPointUntil || null,
  };
}

export function buildContactSearchWhere(rawSearch?: string): any[] | undefined {
  const trimmed = String(rawSearch || "").trim();
  if (!trimmed) return undefined;

  const orClauses: any[] = [];
  const seen = new Set<string>();
  const addClause = (clause: any) => {
    const key = JSON.stringify(clause);
    if (!seen.has(key)) {
      seen.add(key);
      orClauses.push(clause);
    }
  };

  addClause({ name: { contains: trimmed, mode: "insensitive" } });
  const plain = trimmed.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (plain.toLowerCase() !== trimmed.toLowerCase()) {
    addClause({ name: { contains: plain, mode: "insensitive" } });
  }

  addClause({ phone: { contains: trimmed } });
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length >= 4 && digits !== trimmed) {
    addClause({ phone: { contains: digits } });
  }
  if (digits.startsWith("0") && digits.length >= 9) {
    addClause({ phone: { contains: digits.slice(1) } });
    addClause({ phone: { contains: `595${digits.slice(1)}` } });
  }
  if (digits.startsWith("595") && digits.length >= 11) {
    addClause({ phone: { contains: digits.slice(3) } });
  }

  return orClauses;
}

export async function getConversations(filters: {
  status?: string;
  botId?: string;
  agentId?: string;
  search?: string;
  tagId?: string;
  onlyBlacklist?: boolean;
  page?: number;
  pageSize?: number;
  orgId: string;
}) {
  const where: any = { orgId: filters.orgId };
  if (filters.status === "human_attended") {
    where.status = "active";
    where.humanTakeover = true;
  } else if (filters.status === "active") {
    where.status = "active";
    where.humanTakeover = false;
  } else if (filters.status) {
    where.status = filters.status;
  }
  if (filters.botId) where.botId = filters.botId;
  if (filters.agentId) where.assignedAgentId = filters.agentId;

  const blacklistSomeFilter = { tags: { some: { tag: { OR: BLACKLIST_TAG_PRISMA_OR } } } };
  let isFilteringBlacklistTag = false;
  if (filters.tagId && !filters.onlyBlacklist) {
    const selectedTag = await prisma.tag
      .findUnique({ where: { id: filters.tagId }, select: { name: true } })
      .catch(() => null);
    isFilteringBlacklistTag = isBlacklistTagName(selectedTag?.name);
  }

  const contactFilter: any = {};
  const searchOr = buildContactSearchWhere(filters.search);
  if (searchOr) {
    contactFilter.OR = searchOr;
  }
  if (filters.onlyBlacklist) {
    contactFilter.tags = blacklistSomeFilter.tags;
  } else if (filters.tagId) {
    contactFilter.tags = { some: { tagId: filters.tagId } };
    if (!isFilteringBlacklistTag) {
      contactFilter.NOT = blacklistSomeFilter;
    }
  } else {
    contactFilter.NOT = blacklistSomeFilter;
  }
  if (Object.keys(contactFilter).length > 0) {
    where.contact = contactFilter;
  }

  const page = Math.max(1, filters.page || 1);
  const pageSize = Math.min(100, Math.max(1, filters.pageSize || 20));
  const skip = (page - 1) * pageSize;

  const [conversations, total, waitingCount, blacklistCount] = await Promise.all([
    prisma.conversation.findMany({
      where,
      include: {
        contact: { include: { conversationWindow: true, tags: { include: { tag: true } } } },
        bot: { select: { name: true } },
        assignedAgent: { select: { name: true, email: true } },
        messages: { orderBy: { timestamp: "desc" }, take: 1 },
      },
      orderBy: { updatedAt: "desc" },
      skip,
      take: pageSize,
    }),
    prisma.conversation.count({ where }),
    prisma.conversation.count({
      where: { orgId: filters.orgId, status: "waiting_agent", contact: { NOT: blacklistSomeFilter } },
    }),
    prisma.conversation.count({
      where: { orgId: filters.orgId, contact: blacklistSomeFilter },
    }),
  ]);

  return {
    conversations: conversations.map(withWindowFields),
    waitingCount,
    blacklistCount,
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
    },
  };
}

export async function getConversation(id: string, orgId: string) {
  const conversation = await prisma.conversation.findFirst({
    where: { id, orgId },
    include: {
      contact: {
        include: {
          tags: { include: { tag: true } },
          notes: { include: { agent: true }, orderBy: { createdAt: "desc" } },
          conversationWindow: true,
          deals: {
            orderBy: { updatedAt: "desc" },
            take: 10,
            include: {
              stage: true,
              pipeline: { include: { stages: { orderBy: { order: "asc" } } } },
            },
          },
        },
      },
      bot: true,
      assignedAgent: true,
      messages: { orderBy: { timestamp: "asc" } },
    },
  });
  return conversation ? withWindowFields(conversation) : null;
}

export async function sendMessage(conversationId: string, content: string, direction: "inbound" | "outbound" = "outbound", agentId?: string) {
  const conv = await prisma.conversation.findUnique({
    where: { id: conversationId },
    include: { contact: { select: { id: true, phone: true } } },
  });
  if (!conv) throw new Error("Conversación no encontrada");

  let sentWamid: string | undefined;
  if (direction === "outbound") {
    // Detener inmediatamente cualquier tanda de respuesta que el bot tuviera en cola.
    import("./whatsapp.service").then((m) => m.cancelPendingBotReply(conversationId)).catch(() => {});
    // Gate de la ventana de 24h de Meta: texto libre solo con ventana abierta
    const { canSendFreeForm, trackOutbound } = await import("./session.service");
    const window = await canSendFreeForm(conv.contact.id);
    if (!window.allowed) {
      const err: any = new Error("WINDOW_CLOSED");
      err.code = "WINDOW_CLOSED";
      throw err;
    }
    const { resolveEngine } = await import("./whatsapp-engine");
    const sendRes = await resolveEngine().sendTextWithId(conv.contact.phone, content);
    if (!sendRes.ok) throw new Error("Meta rechazó el envío del mensaje");
    sentWamid = sendRes.wamid;
    trackOutbound(conv.contact.id).catch(() => {});
  }

  const message = await prisma.message.create({
    data: {
      conversationId,
      direction,
      type: "text",
      content,
      ...(sentWamid ? { externalId: sentWamid } : {}),
    },
  });

  const { unattendedTagAppliedAt: _dropUnattended, ...cleanVars } = clearConversationTelegramAlerts(conv.contextVars);

  await prisma.conversation.update({
    where: { id: conversationId },
    data: {
      updatedAt: new Date(),
      // Un humano escribió: el bot deja de responder esta conversación.
      // Además, si nadie estaba asignado, el agente que escribió queda asignado.
      ...(direction === "outbound"
        ? {
            ...(conv.status === "waiting_agent" ? { status: "active" } : {}),
            humanTakeover: true,
            contextVars: { ...cleanVars, humanTakeoverAt: new Date().toISOString() },
            ...(agentId && !conv.assignedAgentId ? { assignedAgentId: agentId } : {}),
          }
        : {}),
    },
  });

  // Si una vendedora respondió desde el CRM, limpiar etiqueta de desatendido, detectar "en camino" y reprogramar follow-ups
  if (direction === "outbound") {
    prisma.contactTags
      .deleteMany({
        where: {
          contactId: conv.contactId,
          tag: { name: { in: ["Atender humano", "Cliente desatendido"] } },
        },
      })
      .catch(() => {});
    import("./pipeline.service")
      .then((m) => m.markOpenDealInTransitFromHumanMessage(conv.contactId, content))
      .catch(() => {});
    import("./followup.service").then((m) => m.refreshFollowUpSchedule(conversationId)).catch(() => {});
  }

  return message;
}

export async function assignAgent(conversationId: string, agentId: string) {
  const existing = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { contextVars: true },
  });
  const prevVars =
    existing?.contextVars && typeof existing.contextVars === "object"
      ? (existing.contextVars as Record<string, any>)
      : {};
  return prisma.conversation.update({
    where: { id: conversationId },
    // Transferir a un humano frena el bot (humanTakeover) aunque el botId siga puesto
    data: {
      assignedAgentId: agentId,
      status: "active",
      humanTakeover: true,
      contextVars: { ...prevVars, humanTakeoverAt: new Date().toISOString() },
    },
    include: { assignedAgent: true },
  });
}

/**
 * Reinicia la memoria del bot para pruebas: el flujo vuelve al paso 0, se
 * libera el control humano y la IA solo "ve" los mensajes posteriores al reset
 * (memoryResetAt). Los mensajes NO se borran del historial visible del CRM.
 * Cuando `clearOrder` es true, limpia además las etiquetas automáticas, la
 * ubicación GPS de prueba y cualquier pedido abierto (OPEN) para poder
 * probar el flujo completo de venta desde cero.
 */
export async function resetBotMemory(
  conversationId: string,
  options?: { clearOrder?: boolean },
) {
  const conversation = await prisma.conversation.update({
    where: { id: conversationId },
    data: {
      status: "active",
      humanTakeover: false,
      assignedAgentId: null,
      currentStepId: null,
      silencedUntil: null,
      nextFollowUpDueAt: null,
      contextVars: { currentStepIndex: 0, memoryResetAt: new Date().toISOString() },
    },
  });

  let deletedOpenDeals = 0;
  if (options?.clearOrder) {
    await prisma.contactTags.deleteMany({
      where: {
        contactId: conversation.contactId,
        tag: { name: { in: ["Pedido confirmado", "Atender humano", "Cliente desatendido", "Falta GPS", "GPS recibido"] } },
      },
    });
    await prisma.contact.update({
      where: { id: conversation.contactId },
      data: {
        latitude: null,
        longitude: null,
        locationName: null,
        address: null,
        locationUpdatedAt: null,
      },
    });
    const deleted = await prisma.deal.deleteMany({
      where: { contactId: conversation.contactId, status: "OPEN" },
    });
    deletedOpenDeals = deleted.count;
  }

  return { conversation, deletedOpenDeals };
}

export async function updateStatus(conversationId: string, status: string, agentId?: string) {
  const existing = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { contactId: true, contextVars: true, assignedAgentId: true },
  });

  if (status === "human_attended") {
    const { unattendedTagAppliedAt: _dropU, ...cleanVars } = clearConversationTelegramAlerts(existing?.contextVars);
    const updated = await prisma.conversation.update({
      where: { id: conversationId },
      data: {
        status: "active",
        humanTakeover: true,
        nextFollowUpDueAt: null,
        contextVars: { ...cleanVars, humanTakeoverAt: new Date().toISOString() },
        ...(agentId && !existing?.assignedAgentId ? { assignedAgentId: agentId } : {}),
      },
      include: { assignedAgent: { select: { id: true, name: true, email: true } } },
    });

    if (existing?.contactId) {
      await prisma.contactTags
        .deleteMany({
          where: {
            contactId: existing.contactId,
            tag: { name: { in: ["Atender humano", "Cliente desatendido"] } },
          },
        })
        .catch(() => {});
    }

    return updated;
  }

  if (status === "curious") {
    const { humanTakeoverAt: _drop, unattendedTagAppliedAt: _dropU, ...cleanVars } = clearConversationTelegramAlerts(existing?.contextVars);
    const updated = await prisma.conversation.update({
      where: { id: conversationId },
      data: {
        status: "active",
        humanTakeover: false,
        contextVars: cleanVars,
      },
      include: { assignedAgent: { select: { id: true, name: true, email: true } } },
    });

    if (existing?.contactId) {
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
            tag: { name: { in: ["Atender humano", "Cliente desatendido"] } },
          },
        })
        .catch(() => {});
    }

    return updated;
  }

  const releasingTakeover = status === "active" || status === "closed";
  let nextVars: Record<string, any> | undefined;
  if (releasingTakeover && existing?.contextVars && typeof existing.contextVars === "object") {
    const { humanTakeoverAt: _drop, unattendedTagAppliedAt: _dropU, ...rest } = clearConversationTelegramAlerts(existing.contextVars);
    nextVars = rest;
  }

  const updated = await prisma.conversation.update({
    where: { id: conversationId },
    // "active" reactiva el bot: es la forma de devolverle la conversación.
    // "closed" también libera el takeover (el próximo inbound crea conversación nueva).
    data: {
      status,
      ...(releasingTakeover ? { humanTakeover: false } : {}),
      ...(nextVars ? { contextVars: nextVars } : {}),
    },
    include: { assignedAgent: { select: { id: true, name: true, email: true } } },
  });

  if (status === "active" && existing?.contactId) {
    await prisma.contactTags
      .deleteMany({
        where: {
          contactId: existing.contactId,
          tag: { name: { in: ["Atender humano", "Cliente desatendido"] } },
        },
      })
      .catch(() => {});
  }

  return updated;
}

export async function addNote(contactId: string, content: string, agentId?: string) {
  return prisma.contactNote.create({
    data: { contactId, content, agentId },
    include: { agent: true },
  });
}

export async function addTag(contactId: string, tagId: string) {
  const tag = await prisma.tag.findUnique({ where: { id: tagId }, select: { name: true } });
  const normalized = (tag?.name || "").trim().toLowerCase();
  if (normalized === "gps recibido") {
    await prisma.contactTags.deleteMany({
      where: { contactId, tag: { name: { equals: "Falta GPS", mode: "insensitive" } } },
    });
  } else if (normalized === "falta gps") {
    await prisma.contactTags.deleteMany({
      where: { contactId, tag: { name: { equals: "GPS recibido", mode: "insensitive" } } },
    });
  }
  return prisma.contactTags.upsert({
    where: { contactId_tagId: { contactId, tagId } },
    create: { contactId, tagId },
    update: {},
  });
}

export async function removeTag(contactId: string, tagId: string) {
  return prisma.contactTags.deleteMany({ where: { contactId, tagId } });
}

export async function getOwnedConversation(id: string, orgId: string) {
  return prisma.conversation.findFirst({ where: { id, orgId }, select: { id: true, contactId: true } });
}

export async function getOwnedContact(id: string, orgId: string) {
  return prisma.contact.findFirst({ where: { id, orgId }, select: { id: true } });
}

export async function getContacts(search: string | undefined, page: number | undefined, pageSize: number | undefined, orgId: string) {
  const where: any = { orgId };
  const searchOr = buildContactSearchWhere(search);
  if (searchOr) {
    where.OR = searchOr;
  }

  const p = Math.max(1, page || 1);
  const ps = Math.min(100, Math.max(1, pageSize || 50));
  const skip = (p - 1) * ps;

  const [contacts, total] = await Promise.all([
    prisma.contact.findMany({
      where,
      include: {
        tags: { include: { tag: true } },
        _count: { select: { conversations: true } },
      },
      orderBy: { lastActivity: "desc" },
      skip,
      take: ps,
    }),
    prisma.contact.count({ where }),
  ]);

  return {
    contacts,
    pagination: { page: p, pageSize: ps, total, totalPages: Math.ceil(total / ps) },
  };
}

export async function exportContacts(orgId: string) {
  const contacts = await prisma.contact.findMany({
    where: { orgId },
    include: { tags: { include: { tag: true } } },
    orderBy: { createdAt: "desc" },
  });

  return contacts.map((c) => ({
    phone: c.phone,
    name: c.name || "",
    firstContact: c.firstContact.toISOString(),
    lastActivity: c.lastActivity.toISOString(),
    tags: c.tags.map((ct) => ct.tag.name).join(", "),
  }));
}
