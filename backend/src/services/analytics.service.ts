import prisma from "../lib/prisma";
import { BLACKLIST_TAG_PRISMA_OR } from "./blacklist.service";

export type DashboardRange = "today" | "7d" | "30d" | "all";

function getParaguayTodayKey(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Asuncion",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const y = parts.find((p) => p.type === "year")?.value || "2026";
  const m = parts.find((p) => p.type === "month")?.value || "01";
  const d = parts.find((p) => p.type === "day")?.value || "01";
  return `${y}-${m}-${d}`;
}

export function resolveDashboardRangeStart(
  range: DashboardRange,
  now = new Date(),
): Date | null {
  if (range === "all") return null;
  const todayKey = getParaguayTodayKey(now);
  const [y, m, d] = todayKey.split("-").map(Number);
  const daysBack = range === "today" ? 0 : range === "7d" ? 6 : 29;
  const target = new Date(Date.UTC(y, m - 1, d - daysBack));
  const yy = target.getUTCFullYear();
  const mm = String(target.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(target.getUTCDate()).padStart(2, "0");
  // 00:00 America/Asuncion (UTC-3) = 03:00 UTC
  return new Date(`${yy}-${mm}-${dd}T03:00:00.000Z`);
}

export function computeRatePercent(numerator: number, denominator: number): number {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) {
    return 0;
  }
  return Math.round((numerator / denominator) * 100);
}

export function computeDashboardCommercialRates(input: {
  inboundConversations: number;
  openDeals: number;
  wonDeals: number;
  lostDeals: number;
  wonValue: number;
}) {
  const validDeals = input.wonDeals + input.openDeals;
  const resolvedDeals = input.wonDeals + input.lostDeals;
  return {
    validDeals,
    chatToOrderRate: computeRatePercent(validDeals, input.inboundConversations),
    chatToWonRate: computeRatePercent(input.wonDeals, input.inboundConversations),
    deliveryRate: computeRatePercent(input.wonDeals, resolvedDeals),
    avgTicketWon: input.wonDeals > 0 ? Math.round(input.wonValue / input.wonDeals) : 0,
  };
}

export interface FollowUpAttemptLite {
  contactId: string;
  sentAt: Date;
  replied: boolean;
}

export interface FollowUpDealLite {
  id: string;
  contactId: string | null;
  status: string;
  value: number;
  createdAt: Date;
}

export function computeFollowUpConversionStats(
  attempts: FollowUpAttemptLite[],
  deals: FollowUpDealLite[],
  attributionWindowDays = 7,
) {
  const windowMs = Math.max(1, attributionWindowDays) * 24 * 60 * 60 * 1000;
  const attemptsByContact = new Map<string, number[]>();
  const repliedContacts = new Set<string>();

  for (const a of attempts) {
    if (!a.contactId) continue;
    const ts = new Date(a.sentAt).getTime();
    if (!Number.isFinite(ts)) continue;
    const list = attemptsByContact.get(a.contactId) || [];
    list.push(ts);
    attemptsByContact.set(a.contactId, list);
    if (a.replied) repliedContacts.add(a.contactId);
  }

  let convertedDeals = 0;
  let wonDeals = 0;
  let convertedValue = 0;
  let wonValue = 0;
  const convertedContacts = new Set<string>();

  for (const d of deals) {
    if (!d.contactId) continue;
    if (d.status !== "OPEN" && d.status !== "WON") continue;
    const sentTimes = attemptsByContact.get(d.contactId);
    if (!sentTimes || sentTimes.length === 0) continue;
    const dealMs = new Date(d.createdAt).getTime();
    if (!Number.isFinite(dealMs)) continue;

    const attributed = sentTimes.some((sentMs) => dealMs > sentMs && dealMs - sentMs <= windowMs);
    if (!attributed) continue;

    convertedDeals += 1;
    convertedValue += Number(d.value || 0);
    convertedContacts.add(d.contactId);
    if (d.status === "WON") {
      wonDeals += 1;
      wonValue += Number(d.value || 0);
    }
  }

  const uniqueContacts = attemptsByContact.size;
  return {
    uniqueContacts,
    repliedContacts: repliedContacts.size,
    convertedDeals,
    convertedContacts: convertedContacts.size,
    wonDeals,
    convertedValue,
    wonValue,
    conversionRateOfContacts: computeRatePercent(convertedContacts.size, uniqueContacts),
    conversionRateOfReplied: computeRatePercent(convertedContacts.size, repliedContacts.size),
  };
}

export async function getDashboardSummary(orgId: string, rawRange?: string) {
  const range: DashboardRange =
    rawRange === "today" || rawRange === "7d" || rawRange === "30d" || rawRange === "all"
      ? rawRange
      : "30d";
  const startDate = resolveDashboardRangeStart(range);
  const todayStart = resolveDashboardRangeStart("today")!;
  const blacklistSomeFilter = { tags: { some: { tag: { OR: BLACKLIST_TAG_PRISMA_OR } } } };
  const dealWhere = { orgId, ...(startDate ? { createdAt: { gte: startDate } } : {}) };

  const [
    activeBots,
    totalConversations,
    waitingAgent,
    followUpsSent,
    followUpsReplied,
    inboundConversations,
    respondedConversations,
    totalValueAgg,
    totalDeals,
    wonValueAgg,
    wonDeals,
    wonDealsWithValue,
    openValueAgg,
    openDeals,
    lostValueAgg,
    lostDeals,
    todayOrdersAgg,
    openDealsTags,
    followUpAttemptRows,
  ] = await Promise.all([
    prisma.bot.count({ where: { orgId, isActive: true } }),
    prisma.conversation.count({
      where: {
        orgId,
        contact: { NOT: blacklistSomeFilter },
        ...(startDate ? { updatedAt: { gte: startDate } } : {}),
      },
    }),
    prisma.conversation.count({
      where: {
        orgId,
        status: "waiting_agent",
        contact: { NOT: blacklistSomeFilter },
      },
    }),
    prisma.followUpAttempt.count({
      where: {
        status: "sent",
        conversation: { orgId },
        ...(startDate ? { sentAt: { gte: startDate } } : {}),
      },
    }),
    prisma.followUpAttempt.count({
      where: {
        status: "sent",
        replied: true,
        conversation: { orgId },
        ...(startDate ? { sentAt: { gte: startDate } } : {}),
      },
    }),
    prisma.conversation.count({
      where: {
        orgId,
        contact: { NOT: blacklistSomeFilter },
        messages: {
          some: {
            direction: "inbound",
            ...(startDate ? { timestamp: { gte: startDate } } : {}),
          },
        },
      },
    }),
    prisma.conversation.count({
      where: {
        orgId,
        contact: { NOT: blacklistSomeFilter },
        AND: [
          {
            messages: {
              some: {
                direction: "inbound",
                ...(startDate ? { timestamp: { gte: startDate } } : {}),
              },
            },
          },
          {
            messages: {
              some: {
                direction: "outbound",
                ...(startDate ? { timestamp: { gte: startDate } } : {}),
              },
            },
          },
        ],
      },
    }),
    prisma.deal.aggregate({ where: dealWhere, _sum: { value: true } }),
    prisma.deal.count({ where: dealWhere }),
    prisma.deal.aggregate({ where: { ...dealWhere, status: "WON" }, _sum: { value: true } }),
    prisma.deal.count({ where: { ...dealWhere, status: "WON" } }),
    prisma.deal.count({ where: { ...dealWhere, status: "WON", value: { gt: 0 } } }),
    prisma.deal.aggregate({ where: { ...dealWhere, status: "OPEN" }, _sum: { value: true } }),
    prisma.deal.count({ where: { ...dealWhere, status: "OPEN" } }),
    prisma.deal.aggregate({ where: { ...dealWhere, status: "LOST" }, _sum: { value: true } }),
    prisma.deal.count({ where: { ...dealWhere, status: "LOST" } }),
    prisma.deal.aggregate({
      where: {
        orgId,
        status: { not: "LOST" },
        createdAt: { gte: todayStart },
        NOT: { AND: [{ value: { lte: 0 } }, { tags: { has: "revisar-pedido" } }] },
      },
      _count: { id: true },
      _sum: { value: true },
    }),
    prisma.deal.findMany({
      where: { orgId, status: "OPEN" },
      select: { tags: true },
    }),
    prisma.followUpAttempt.findMany({
      where: {
        status: "sent",
        conversation: { orgId },
        ...(startDate ? { sentAt: { gte: startDate } } : {}),
      },
      select: {
        sentAt: true,
        replied: true,
        conversation: { select: { contactId: true } },
      },
    }),
  ]);

  const followUpAttemptsLite: FollowUpAttemptLite[] = followUpAttemptRows
    .map((row) => ({
      contactId: row.conversation?.contactId || "",
      sentAt: row.sentAt,
      replied: row.replied,
    }))
    .filter((row) => Boolean(row.contactId));
  const followUpContactIds = Array.from(new Set(followUpAttemptsLite.map((r) => r.contactId)));
  const followUpCandidateDeals = followUpContactIds.length
    ? await prisma.deal.findMany({
        where: {
          orgId,
          contactId: { in: followUpContactIds },
          status: { in: ["OPEN", "WON"] },
          ...(startDate ? { createdAt: { gte: startDate } } : {}),
        },
        select: {
          id: true,
          contactId: true,
          status: true,
          value: true,
          createdAt: true,
        },
      })
    : [];
  const followUpStats = computeFollowUpConversionStats(followUpAttemptsLite, followUpCandidateDeals, 7);

  let readyForDispatch = 0;
  let inTransit = 0;
  for (const deal of openDealsTags) {
    const lower = (deal.tags || []).map((t) => t.toLowerCase());
    if (lower.includes("en-camino")) inTransit += 1;
    else if (lower.includes("reconfirmado-humano")) readyForDispatch += 1;
  }
  const needsCoordination = Math.max(0, openDeals - inTransit - readyForDispatch);

  const wonValue = wonValueAgg._sum.value || 0;
  const openValue = openValueAgg._sum.value || 0;
  const lostValue = lostValueAgg._sum.value || 0;
  const commercial = computeDashboardCommercialRates({
    inboundConversations,
    openDeals,
    wonDeals,
    lostDeals,
    wonValue,
  });

  return {
    range,
    activeBots,
    totalConversations,
    waitingAgent,
    followUpsSent,
    followUpsReplied,
    followUpReplyRate: computeRatePercent(followUpsReplied, followUpsSent),
    followUpUniqueContacts: followUpStats.uniqueContacts,
    followUpRepliedContacts: followUpStats.repliedContacts,
    followUpConvertedDeals: followUpStats.convertedDeals,
    followUpWonDeals: followUpStats.wonDeals,
    followUpConvertedValue: followUpStats.convertedValue,
    followUpWonValue: followUpStats.wonValue,
    followUpConversionRate: followUpStats.conversionRateOfContacts,
    followUpReplyToOrderRate: followUpStats.conversionRateOfReplied,
    responseRate: computeRatePercent(respondedConversations, inboundConversations),
    inboundConversations,
    respondedConversations,
    revenue: {
      totalValue: totalValueAgg._sum.value || 0,
      validValue: wonValue + openValue,
      wonValue,
      openValue,
      lostValue,
      totalDeals,
      validDeals: commercial.validDeals,
      openDeals,
      wonDeals,
      lostDeals,
      conversionRate: commercial.chatToOrderRate,
      chatToOrderRate: commercial.chatToOrderRate,
      chatToWonRate: commercial.chatToWonRate,
      deliveryRate: commercial.deliveryRate,
      avgTicketWon: wonDealsWithValue > 0 ? Math.round(wonValue / wonDealsWithValue) : commercial.avgTicketWon,
      todayOrders: todayOrdersAgg._count.id || 0,
      todayOrdersValue: todayOrdersAgg._sum.value || 0,
      needsCoordination,
      readyForDispatch,
      inTransit,
    },
  };
}

export async function getMessagesOverTime(days: number = 30, orgId?: string) {
  const startDate = new Date();
  startDate.setDate(startDate.getDate() - days);

  const messages = await prisma.message.groupBy({
    by: ["timestamp"],
    where: {
      timestamp: { gte: startDate },
      ...(orgId ? { conversation: { orgId } } : {}),
    },
    _count: { id: true },
  });

  // Group by date
  const byDate = new Map<string, number>();
  messages.forEach((m) => {
    const date = m.timestamp.toISOString().split("T")[0];
    byDate.set(date, (byDate.get(date) || 0) + m._count.id);
  });

  // Fill missing dates
  const result = [];
  for (let i = days; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const dateStr = d.toISOString().split("T")[0];
    result.push({ date: dateStr, count: byDate.get(dateStr) || 0 });
  }

  return result;
}

export async function getConversationsByBot(orgId?: string) {
  return prisma.conversation.groupBy({
    by: ["botId"],
    _count: { id: true },
    where: { botId: { not: null }, ...(orgId ? { orgId } : {}) },
  });
}

export async function getContactGrowth(days: number = 30, orgId?: string) {
  const startDate = new Date();
  startDate.setDate(startDate.getDate() - days);

  const contacts = await prisma.contact.groupBy({
    by: ["createdAt"],
    where: { createdAt: { gte: startDate }, ...(orgId ? { orgId } : {}) },
    _count: { id: true },
  });

  const byDate = new Map<string, number>();
  contacts.forEach((c) => {
    const date = c.createdAt.toISOString().split("T")[0];
    byDate.set(date, (byDate.get(date) || 0) + c._count.id);
  });

  const result = [];
  let cumulative = 0;
  for (let i = days; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const dateStr = d.toISOString().split("T")[0];
    cumulative += byDate.get(dateStr) || 0;
    result.push({ date: dateStr, new: byDate.get(dateStr) || 0, total: cumulative });
  }

  return result;
}

export async function getDealFunnel(pipelineId?: string, orgId?: string) {
  const stages = await prisma.pipelineStage.findMany({
    where: {
      ...(pipelineId ? { pipelineId } : {}),
      ...(orgId ? { pipeline: { orgId } } : {}),
    },
    include: { _count: { select: { deals: true } } },
    orderBy: { order: "asc" },
  });

  return stages.map((s) => ({
    stage: s.name,
    count: s._count.deals,
    color: s.color,
  }));
}

export async function getTopBots(limit: number = 5, orgId?: string) {
  const bots = await prisma.bot.findMany({
    where: orgId ? { orgId } : {},
    include: {
      _count: {
        select: { conversations: true, keywords: true },
      },
    },
    orderBy: { conversations: { _count: "desc" } },
    take: limit,
  });

  return bots.map((b) => ({
    id: b.id,
    name: b.name,
    conversations: b._count.conversations,
    keywords: b._count.keywords,
    isActive: b.isActive,
  }));
}

export async function getOverviewStats(orgId?: string) {
  const whereOrg = orgId ? { orgId } : {};
  const [
    totalContacts,
    totalConversations,
    totalMessages,
    totalDeals,
    wonDeals,
    totalValue,
    activeBots,
  ] = await Promise.all([
    prisma.contact.count({ where: whereOrg }),
    prisma.conversation.count({ where: whereOrg }),
    prisma.message.count({ where: orgId ? { conversation: { orgId } } : {} }),
    prisma.deal.count({ where: whereOrg }),
    prisma.deal.count({ where: { ...whereOrg, status: "WON" } }),
    prisma.deal.aggregate({ _sum: { value: true }, where: whereOrg }),
    prisma.bot.count({ where: { isActive: true, ...whereOrg } }),
  ]);

  return {
    totalContacts,
    totalConversations,
    totalMessages,
    totalDeals,
    wonDeals,
    totalValue: totalValue._sum.value || 0,
    activeBots,
    conversionRate: totalDeals > 0 ? Math.round((wonDeals / totalDeals) * 100) : 0,
  };
}

/* Revenue by ad source */
export async function getRevenueBySource(days: number = 90, orgId?: string) {
  const startDate = new Date();
  startDate.setDate(startDate.getDate() - days);

  const attributions = await prisma.adAttribution.findMany({
    where: { conversionAt: { gte: startDate }, ...(orgId ? { orgId } : {}) },
  });

  const bySource: Record<string, { leads: number; conversions: number; revenue: number }> = {};
  for (const a of attributions) {
    const src = a.source || "organic";
    if (!bySource[src]) bySource[src] = { leads: 0, conversions: 0, revenue: 0 };
    bySource[src].leads++;
    if (a.conversionAt) {
      bySource[src].conversions++;
      bySource[src].revenue += a.conversionValue || 0;
    }
  }

  return Object.entries(bySource).map(([source, data]) => ({
    source,
    leads: data.leads,
    conversions: data.conversions,
    revenue: Math.round(data.revenue * 100) / 100,
    roas: data.leads > 0 ? Math.round(data.revenue / data.leads) : 0,
  }));
}

/* Agent performance */
export async function getAgentPerformance(days: number = 30, orgId?: string) {
  const startDate = new Date();
  startDate.setDate(startDate.getDate() - days);

  const agents = await prisma.user.findMany({
    where: {
      role: "AGENT",
      isActive: true,
      ...(orgId ? { memberships: { some: { orgId } } } : {}),
    },
    select: { id: true, name: true, email: true },
  });

  const results = [];
  for (const agent of agents) {
    const [assignedDeals, wonDeals, totalResponses] = await Promise.all([
      prisma.deal.count({ where: { assignedToId: agent.id, ...(orgId ? { orgId } : {}) } }),
      prisma.deal.count({ where: { assignedToId: agent.id, status: "WON", ...(orgId ? { orgId } : {}) } }),
      prisma.message.count({
        where: {
          direction: "outbound",
          timestamp: { gte: startDate },
          conversation: { assignedAgentId: agent.id, ...(orgId ? { orgId } : {}) },
        },
      }),
    ]);

    results.push({
      id: agent.id,
      name: agent.name || agent.email,
      assignedDeals,
      wonDeals,
      totalResponses,
      conversionRate: assignedDeals > 0 ? Math.round((wonDeals / assignedDeals) * 100) : 0,
    });
  }

  return results.sort((a, b) => b.wonDeals - a.wonDeals);
}

/* Simple revenue forecast (linear projection) */
export async function getForecast(months: number = 3, orgId?: string) {
  const startDate = new Date();
  startDate.setMonth(startDate.getMonth() - months);

  // Get monthly revenue for past months
  const deals = await prisma.deal.findMany({
    where: { status: "WON", updatedAt: { gte: startDate }, ...(orgId ? { orgId } : {}) },
    select: { value: true, updatedAt: true },
  });

  const byMonth: Record<string, number> = {};
  for (const d of deals) {
    const key = d.updatedAt.toISOString().slice(0, 7); // YYYY-MM
    byMonth[key] = (byMonth[key] || 0) + (d.value || 0);
  }

  const monthsList = Object.entries(byMonth).sort();
  if (monthsList.length < 2) return { forecast: 0, past: monthsList, trend: "stable" };

  // Simple linear regression
  const n = monthsList.length;
  let sumX = 0, sumY = 0, sumXY = 0, sumX2 = 0;
  for (let i = 0; i < n; i++) {
    const y = monthsList[i][1];
    sumX += i;
    sumY += y;
    sumXY += i * y;
    sumX2 += i * i;
  }
  const slope = (n * sumXY - sumX * sumY) / (n * sumX2 - sumX * sumX);
  const nextMonthRevenue = Math.max(0, Math.round(slope * n + (sumY - slope * sumX) / n));

  return {
    forecast: nextMonthRevenue,
    trend: slope > 500 ? "up" : slope < -500 ? "down" : "stable",
    past: monthsList.map(([month, revenue]) => ({ month, revenue: Math.round(revenue) })),
    nextMonth: nextMonthRevenue,
  };
}

export interface SalesInsightsConversationInput {
  id: string;
  contactId: string;
  status: string;
  humanTakeover: boolean;
  assignedAgentId?: string | null;
  createdAt: Date;
  contextVars?: any;
  messageCount: number;
  isAd72h: boolean;
  hasConfirmedTag: boolean;
  followUps: Array<{ attemptNumber: number; sentAt: Date; replied: boolean; status: string }>;
}

export interface SalesInsightsDealInput {
  contactId: string;
  status: string;
  value: number;
  updatedAt: Date;
}

function getParaguayHour(date: Date): number {
  const hourStr = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Asuncion",
    hour: "2-digit",
    hour12: false,
  }).format(date);
  const h = Number(hourStr);
  return Number.isFinite(h) ? (h === 24 ? 0 : h) : 12;
}

/**
 * Calcula métricas de atribución de ventas (Bot vs. Humano, impacto de follow-ups,
 * rendimiento 72h CTWA vs 24h orgánico, embudo WhatsApp, promos y salud operativa).
 */
export function computeSalesInsights(params: {
  conversations: SalesInsightsConversationInput[];
  deals: SalesInsightsDealInput[];
  days: number;
}) {
  const { conversations, deals, days } = params;

  const wonByContact = new Map<string, { value: number; closedAt: Date }>();
  for (const d of deals) {
    if (d.status !== "WON") continue;
    const prev = wonByContact.get(d.contactId);
    wonByContact.set(d.contactId, {
      value: (prev?.value || 0) + Number(d.value || 0),
      closedAt: !prev || d.updatedAt > prev.closedAt ? d.updatedAt : prev.closedAt,
    });
  }

  // Última conversación por contacto para atribuir cierres sin duplicar
  const latestConvByContact = new Map<string, SalesInsightsConversationInput>();
  for (const c of conversations) {
    const prev = latestConvByContact.get(c.contactId);
    if (!prev || c.createdAt > prev.createdAt) {
      latestConvByContact.set(c.contactId, c);
    }
  }

  let botOnlyOrders = 0;
  let botOnlyRevenue = 0;
  let humanAssistedOrders = 0;
  let humanAssistedRevenue = 0;

  let totalFollowUpsSent = 0;
  let totalFollowUpsReplied = 0;
  let followUpConvsCount = 0;
  let recoveredOrders = 0;
  let recoveredRevenue = 0;

  const attemptBuckets = new Map<number, { sent: number; replied: number; recoveredOrders: number }>();
  const windowStats = {
    fep72h: { conversations: 0, followUpsSent: 0, replied: 0, orders: 0, revenue: 0 },
    organic24h: { conversations: 0, followUpsSent: 0, replied: 0, orders: 0, revenue: 0 },
  };
  const promoStats = new Map<string, { name: string; conversations: number; orders: number; revenue: number }>();
  const hourCounts = new Map<number, { leads: number; orders: number }>();

  let engagedConvs = 0;
  let handoffConvs = 0;
  let farewellOptOuts = 0;

  for (const conv of conversations) {
    const bucket = conv.isAd72h ? windowStats.fep72h : windowStats.organic24h;
    bucket.conversations++;

    const hour = getParaguayHour(conv.createdAt);
    const hEntry = hourCounts.get(hour) || { leads: 0, orders: 0 };
    hEntry.leads++;
    hourCounts.set(hour, hEntry);

    if (conv.messageCount >= 2) engagedConvs++;
    if (conv.humanTakeover || conv.status === "waiting_agent") handoffConvs++;
    if (Boolean(conv.contextVars?.optedOutFollowUp)) farewellOptOuts++;

    const sentFollowUps = conv.followUps.filter((f) => f.status === "sent");
    if (sentFollowUps.length > 0) followUpConvsCount++;

    for (const f of sentFollowUps) {
      totalFollowUpsSent++;
      bucket.followUpsSent++;
      if (f.replied) {
        totalFollowUpsReplied++;
        bucket.replied++;
      }
      const key = f.attemptNumber >= 3 ? 3 : Math.max(1, f.attemptNumber);
      const ab = attemptBuckets.get(key) || { sent: 0, replied: 0, recoveredOrders: 0 };
      ab.sent++;
      if (f.replied) ab.replied++;
      attemptBuckets.set(key, ab);
    }

    const promoName = String(conv.contextVars?.activePromo?.name || "").trim();
    if (promoName) {
      const pEntry = promoStats.get(promoName) || { name: promoName, conversations: 0, orders: 0, revenue: 0 };
      pEntry.conversations++;
      promoStats.set(promoName, pEntry);
    }
  }

  let confirmedOrderContacts = 0;

  for (const [contactId, conv] of latestConvByContact.entries()) {
    const won = wonByContact.get(contactId);
    const hasOrder = Boolean(won) || conv.hasConfirmedTag;
    if (!hasOrder) continue;

    confirmedOrderContacts++;
    const orderRevenue = won?.value || 0;
    const bucket = conv.isAd72h ? windowStats.fep72h : windowStats.organic24h;
    bucket.orders++;
    bucket.revenue += orderRevenue;

    const orderHour = getParaguayHour(won?.closedAt || conv.createdAt);
    const hEntry = hourCounts.get(orderHour) || { leads: 0, orders: 0 };
    hEntry.orders++;
    hourCounts.set(orderHour, hEntry);

    if (conv.humanTakeover) {
      humanAssistedOrders++;
      humanAssistedRevenue += orderRevenue;
    } else {
      botOnlyOrders++;
      botOnlyRevenue += orderRevenue;
    }

    const sentFollowUps = conv.followUps
      .filter((f) => f.status === "sent")
      .sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime());

    if (sentFollowUps.length > 0) {
      // Si hay fecha de cierre de deal, verificar que hubo un follow-up previo; si solo hay tag, atribuir al último intento
      const relevantFollowUps = won
        ? sentFollowUps.filter((f) => f.sentAt <= won.closedAt)
        : sentFollowUps;
      if (relevantFollowUps.length > 0) {
        recoveredOrders++;
        recoveredRevenue += orderRevenue;
        const lastAttempt = relevantFollowUps[relevantFollowUps.length - 1];
        const key = lastAttempt.attemptNumber >= 3 ? 3 : Math.max(1, lastAttempt.attemptNumber);
        const ab = attemptBuckets.get(key) || { sent: 0, replied: 0, recoveredOrders: 0 };
        ab.recoveredOrders++;
        attemptBuckets.set(key, ab);
      }
    }

    const promoName = String(conv.contextVars?.activePromo?.name || "").trim();
    if (promoName && promoStats.has(promoName)) {
      const pEntry = promoStats.get(promoName)!;
      pEntry.orders++;
      pEntry.revenue += orderRevenue;
    }
  }

  const totalOrders = botOnlyOrders + humanAssistedOrders;
  const totalRevenue = Math.round(botOnlyRevenue + humanAssistedRevenue);
  const totalConvs = conversations.length;

  const byAttempt = [1, 2, 3]
    .map((attempt) => {
      const b = attemptBuckets.get(attempt) || { sent: 0, replied: 0, recoveredOrders: 0 };
      return {
        label: attempt === 3 ? "Intento 3+" : `Intento ${attempt}`,
        attempt,
        sent: b.sent,
        replied: b.replied,
        replyRatePct: b.sent > 0 ? Math.round((b.replied / b.sent) * 100) : 0,
        recoveredOrders: b.recoveredOrders,
      };
    })
    .filter((a) => a.sent > 0 || a.recoveredOrders > 0);

  const formatWindowRow = (key: "fep_72h" | "window_24h", label: string, data: typeof windowStats.fep72h) => ({
    key,
    label,
    conversations: data.conversations,
    followUpsSent: data.followUpsSent,
    replied: data.replied,
    replyRatePct: data.followUpsSent > 0 ? Math.round((data.replied / data.followUpsSent) * 100) : 0,
    orders: data.orders,
    conversionRatePct: data.conversations > 0 ? Math.round((data.orders / data.conversations) * 100) : 0,
    revenue: Math.round(data.revenue),
  });

  const topPromos = Array.from(promoStats.values())
    .map((p) => ({
      ...p,
      revenue: Math.round(p.revenue),
      conversionRatePct: p.conversations > 0 ? Math.round((p.orders / p.conversations) * 100) : 0,
    }))
    .sort((a, b) => b.orders - a.orders || b.conversations - a.conversations)
    .slice(0, 6);

  const peakHours = Array.from(hourCounts.entries())
    .map(([hour, data]) => ({
      hour,
      label: `${String(hour).padStart(2, "0")}:00`,
      leads: data.leads,
      orders: data.orders,
    }))
    .sort((a, b) => b.orders - a.orders || b.leads - a.leads)
    .slice(0, 5);

  return {
    days,
    botVsHuman: {
      totalOrders,
      totalRevenue,
      botOnly: {
        orders: botOnlyOrders,
        revenue: Math.round(botOnlyRevenue),
        sharePct: totalOrders > 0 ? Math.round((botOnlyOrders / totalOrders) * 100) : 0,
      },
      humanAssisted: {
        orders: humanAssistedOrders,
        revenue: Math.round(humanAssistedRevenue),
        sharePct: totalOrders > 0 ? Math.round((humanAssistedOrders / totalOrders) * 100) : 0,
      },
    },
    followUpImpact: {
      totalSent: totalFollowUpsSent,
      totalReplied: totalFollowUpsReplied,
      replyRatePct: totalFollowUpsSent > 0 ? Math.round((totalFollowUpsReplied / totalFollowUpsSent) * 100) : 0,
      followedUpConversations: followUpConvsCount,
      recoveredOrders,
      recoveredRevenue: Math.round(recoveredRevenue),
      recoveryRatePct: followUpConvsCount > 0 ? Math.round((recoveredOrders / followUpConvsCount) * 100) : 0,
      byAttempt,
    },
    windowComparison: [
      formatWindowRow("fep_72h", "Anuncios CTWA (72h)", windowStats.fep72h),
      formatWindowRow("window_24h", "Orgánicos (24h)", windowStats.organic24h),
    ],
    whatsappFunnel: [
      { stage: "Leads entrantes", count: totalConvs, pct: 100 },
      { stage: "Interactuaron", count: engagedConvs, pct: totalConvs > 0 ? Math.round((engagedConvs / totalConvs) * 100) : 0 },
      { stage: "Con seguimiento", count: followUpConvsCount, pct: totalConvs > 0 ? Math.round((followUpConvsCount / totalConvs) * 100) : 0 },
      { stage: "Derivados a humano", count: handoffConvs, pct: totalConvs > 0 ? Math.round((handoffConvs / totalConvs) * 100) : 0 },
      { stage: "Pedidos confirmados", count: confirmedOrderContacts, pct: totalConvs > 0 ? Math.round((confirmedOrderContacts / totalConvs) * 100) : 0 },
    ],
    operationalHealth: {
      totalConversations: totalConvs,
      humanHandoffCount: handoffConvs,
      humanHandoffRatePct: totalConvs > 0 ? Math.round((handoffConvs / totalConvs) * 100) : 0,
      farewellOptOutCount: farewellOptOuts,
      farewellOptOutRatePct: totalConvs > 0 ? Math.round((farewellOptOuts / totalConvs) * 100) : 0,
      topPromos,
      peakHours,
    },
  };
}

export async function getSalesInsights(days: number = 30, orgId?: string) {
  const safeDays = Math.min(365, Math.max(1, Number(days) || 30));
  const startDate = new Date();
  startDate.setDate(startDate.getDate() - safeDays);

  const whereOrg = orgId ? { orgId } : {};

  const [convs, deals] = await Promise.all([
    prisma.conversation.findMany({
      where: {
        ...whereOrg,
        OR: [{ createdAt: { gte: startDate } }, { updatedAt: { gte: startDate } }],
      },
      select: {
        id: true,
        contactId: true,
        status: true,
        humanTakeover: true,
        assignedAgentId: true,
        createdAt: true,
        contextVars: true,
        _count: { select: { messages: true } },
        followUpAttempts: {
          select: { attemptNumber: true, sentAt: true, replied: true, status: true },
        },
        contact: {
          select: {
            conversationWindow: { select: { freeEntryPointUntil: true, fepReplyDeadline: true } },
            adAttributions: { select: { id: true }, take: 1 },
            tags: { select: { tag: { select: { name: true } } } },
          },
        },
      },
    }),
    prisma.deal.findMany({
      where: {
        ...whereOrg,
        status: "WON",
        updatedAt: { gte: startDate },
      },
      select: { contactId: true, status: true, value: true, updatedAt: true },
    }),
  ]);

  const mappedConvs: SalesInsightsConversationInput[] = convs.map((c) => {
    const win = c.contact?.conversationWindow;
    const isAd72h = Boolean(
      win?.freeEntryPointUntil ||
        win?.fepReplyDeadline ||
        (c.contact?.adAttributions && c.contact.adAttributions.length > 0),
    );
    const hasConfirmedTag = (c.contact?.tags || []).some((ct) =>
      /\bpedido\s+confirmado\b/i.test(ct.tag?.name || ""),
    );
    return {
      id: c.id,
      contactId: c.contactId,
      status: c.status,
      humanTakeover: c.humanTakeover,
      assignedAgentId: c.assignedAgentId,
      createdAt: c.createdAt,
      contextVars: c.contextVars,
      messageCount: c._count.messages,
      isAd72h,
      hasConfirmedTag,
      followUps: c.followUpAttempts,
    };
  });

  return computeSalesInsights({
    conversations: mappedConvs,
    deals: deals
      .filter((d): d is typeof d & { contactId: string } => Boolean(d.contactId))
      .map((d) => ({
        contactId: d.contactId,
        status: d.status,
        value: Number(d.value || 0),
        updatedAt: d.updatedAt,
      })),
    days: safeDays,
  });
}
