import crypto from "crypto";
import prisma from "../lib/prisma";
import { generateResponse } from "./ai.service";
import { isExcludedTestContact } from "./meta-conversions.service";
import { getRawTelegramConfig, notifyTelegramWeeklyLearning, resolveAppUrl } from "./telegram.service";

export type SalesLearningNiche = "all" | "suplementos" | "hogar";

export interface SalesLearningLossReason {
  reason: string;
  percentage: number;
  count?: number;
}

export interface SalesLearningWinningPattern {
  title: string;
  niche: string;
  objectionOrSituation: string;
  winningResponse: string;
}

export interface SalesLearningDropOffPoint {
  stage: string;
  pattern: string;
  recommendedFix: string;
}

export interface SalesLearningSuggestion {
  id: string;
  category: "objecion" | "faq" | "cierre";
  niche: "suplementos" | "hogar" | "general";
  title: string;
  problem: string;
  ruleText: string;
  metaSafe: boolean;
  flaggedTerms: string[];
  status: "pending" | "applied" | "dismissed";
  appliedAt?: string;
}

export interface SalesLearningReport {
  id: string;
  createdAt: string;
  days: number;
  niche: SalesLearningNiche;
  includeAbandoned: boolean;
  stats: {
    wonCount: number;
    lostCount: number;
    abandonedCount: number;
    humanClosedWonCount: number;
    totalAnalyzed: number;
  };
  summary: string;
  lossReasons: SalesLearningLossReason[];
  winningPatterns: SalesLearningWinningPattern[];
  dropOffPoints: SalesLearningDropOffPoint[];
  suggestions: SalesLearningSuggestion[];
}

const REPORT_KEY_PREFIX = "sales_learning_reports_";
const DIGEST_SENT_PREFIX = "sales_learning_weekly_sent_";
const KNOWLEDGE_FILENAME = "aprendizajes_ventas_aprobados.txt";
const MAX_REPORTS_STORED = 10;

const SUPPLEMENT_RE =
  /\b(suplement|magnesio|colageno|omega|berberina|creatina|vitamina|probiot|ashwagandha|capsul|frasco|frascos)\b/i;
const HOME_RE =
  /\b(hogar|casa|filtro|agua|goma|sello|puerta|ventana|cocina|bano|canilla|botellon|organizador)\b/i;

const META_POLICY_PATTERNS: RegExp[] = [
  /\b(cura|curar|cures?|sana|sanar|trata|tratar|previene|prevenir|diabetes|cancer|c[aá]ncer|hipertensi[oó]n|artritis|depresi[oó]n|ozempic|semaglutida|testosterona|testo\s*booster|libido|quemador\s+de\s+grasa|lugol|reemplaza\s+medicamentos?)\b/gi,
  /\bbajar\s+\d+\s*(kg|kilos?)\b/gi,
];

function reportsKey(orgId: string): string {
  return `${REPORT_KEY_PREFIX}${orgId || "default"}`;
}

export function anonymizeTranscriptText(text: string): string {
  return String(text || "")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[EMAIL]")
    .replace(/-?\d{1,2}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}/g, "[GPS]")
    .replace(/(?:\+?595|09\d)[\d\s-]{6,14}/g, "[TEL]")
    .replace(/\b\d{7,}\b/g, "[NUM]");
}

export function classifyConversationOutcome(input: {
  dealStatus?: string | null;
  messageCount: number;
  lastMessageAt: Date;
  now?: Date;
}): "won" | "lost" | "abandoned" | "ignore" {
  const status = String(input.dealStatus || "").toUpperCase();
  if (status === "WON") return "won";
  if (status === "LOST") return "lost";
  const nowMs = (input.now || new Date()).getTime();
  const ageMs = nowMs - input.lastMessageAt.getTime();
  if (input.messageCount >= 3 && ageMs >= 24 * 3600_000) {
    return "abandoned";
  }
  return "ignore";
}

export function checkMetaPolicySafety(text: string): { safe: boolean; flaggedTerms: string[] } {
  const found = new Set<string>();
  const source = String(text || "");
  for (const pattern of META_POLICY_PATTERNS) {
    const regex = new RegExp(pattern.source, pattern.flags);
    for (const m of source.matchAll(regex)) {
      if (m[0]) found.add(m[0].toLowerCase().trim());
    }
  }
  const flaggedTerms = Array.from(found);
  return { safe: flaggedTerms.length === 0, flaggedTerms };
}

function matchesNiche(text: string, niche: SalesLearningNiche): boolean {
  if (niche === "all") return true;
  if (niche === "suplementos") return SUPPLEMENT_RE.test(text);
  if (niche === "hogar") return HOME_RE.test(text);
  return true;
}

export function parseSalesLearningJson(raw: string): {
  summary: string;
  lossReasons: SalesLearningLossReason[];
  winningPatterns: SalesLearningWinningPattern[];
  dropOffPoints: SalesLearningDropOffPoint[];
  suggestions: SalesLearningSuggestion[];
} {
  const clean = String(raw || "")
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();

  const jsonMatch = clean.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    throw new Error("La IA no devolvio un JSON valido en el analisis de ventas");
  }

  const parsed = JSON.parse(jsonMatch[0]) as any;

  const lossReasons: SalesLearningLossReason[] = Array.isArray(parsed.lossReasons)
    ? parsed.lossReasons
        .filter((r: any) => r && r.reason)
        .slice(0, 5)
        .map((r: any) => ({
          reason: String(r.reason).trim(),
          percentage: Math.min(100, Math.max(0, Number(r.percentage) || 0)),
          ...(r.count !== undefined ? { count: Number(r.count) || 0 } : {}),
        }))
    : [];

  const winningPatterns: SalesLearningWinningPattern[] = Array.isArray(parsed.winningPatterns)
    ? parsed.winningPatterns
        .filter((w: any) => w && (w.title || w.winningResponse))
        .slice(0, 6)
        .map((w: any) => ({
          title: String(w.title || "Patron ganador").trim(),
          niche: String(w.niche || "general").trim(),
          objectionOrSituation: String(w.objectionOrSituation || "").trim(),
          winningResponse: String(w.winningResponse || "").trim(),
        }))
    : [];

  const dropOffPoints: SalesLearningDropOffPoint[] = Array.isArray(parsed.dropOffPoints)
    ? parsed.dropOffPoints
        .filter((d: any) => d && (d.stage || d.pattern))
        .slice(0, 6)
        .map((d: any) => ({
          stage: String(d.stage || "Conversacion").trim(),
          pattern: String(d.pattern || "").trim(),
          recommendedFix: String(d.recommendedFix || "").trim(),
        }))
    : [];

  const rawSuggestions = Array.isArray(parsed.suggestions) ? parsed.suggestions : [];
  const suggestions: SalesLearningSuggestion[] = rawSuggestions
    .filter((s: any) => s && s.title && s.ruleText)
    .slice(0, 8)
    .map((s: any) => {
      const cat = String(s.category || "").toLowerCase();
      const nicheRaw = String(s.niche || "").toLowerCase();
      const ruleText = String(s.ruleText).trim();
      const safety = checkMetaPolicySafety(`${s.title} ${s.problem || ""} ${ruleText}`);
      return {
        id: crypto.randomUUID(),
        category: cat === "faq" ? "faq" : cat === "cierre" ? "cierre" : "objecion",
        niche: nicheRaw === "suplementos" ? "suplementos" : nicheRaw === "hogar" ? "hogar" : "general",
        title: String(s.title).trim(),
        problem: String(s.problem || "").trim(),
        ruleText,
        metaSafe: safety.safe,
        flaggedTerms: safety.flaggedTerms,
        status: "pending",
      };
    });

  return {
    summary: String(parsed.summary || "Analisis completado.").trim(),
    lossReasons,
    winningPatterns,
    dropOffPoints,
    suggestions,
  };
}

export async function getSalesLearningReports(orgId: string): Promise<SalesLearningReport[]> {
  const row = await prisma.setting.findUnique({ where: { key: reportsKey(orgId) } });
  if (!row?.value) return [];
  try {
    const parsed = JSON.parse(row.value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function saveSalesLearningReports(orgId: string, reports: SalesLearningReport[]) {
  const trimmed = reports.slice(0, MAX_REPORTS_STORED);
  await prisma.setting.upsert({
    where: { key: reportsKey(orgId) },
    create: { key: reportsKey(orgId), value: JSON.stringify(trimmed) },
    update: { value: JSON.stringify(trimmed) },
  });
}

type SampleChat = {
  outcome: "won" | "lost" | "abandoned";
  label: string;
  humanTakeover: boolean;
  transcript: string;
};

async function collectSampleChats(
  orgId: string,
  since: Date,
  now: Date,
  niche: SalesLearningNiche,
  includeAbandoned: boolean,
) {
  const deals = await prisma.deal.findMany({
    where: {
      orgId,
      status: { in: ["WON", "LOST"] },
      updatedAt: { gte: since },
      contactId: { not: null },
    },
    include: {
      contact: {
        include: {
          conversations: {
            orderBy: { updatedAt: "desc" },
            take: 1,
            include: { messages: { orderBy: { timestamp: "desc" }, take: 20 } },
          },
        },
      },
    },
    orderBy: { updatedAt: "desc" },
    take: 40,
  });

  const handledContactIds = new Set<string>();
  const samples: SampleChat[] = [];
  let wonCount = 0;
  let lostCount = 0;
  let abandonedCount = 0;
  let humanClosedWonCount = 0;

  for (const deal of deals) {
    if (!deal.contactId || handledContactIds.has(deal.contactId)) continue;
    if (isExcludedTestContact(deal.contact)) continue;
    const conv = deal.contact?.conversations?.[0];
    if (!conv || conv.messages.length === 0) continue;

    const ordered = [...conv.messages].reverse();
    const joined = ordered.map((m) => m.content || "").join(" ");
    if (!matchesNiche(`${deal.name} ${joined}`, niche)) continue;

    handledContactIds.add(deal.contactId);
    const outcome = deal.status === "WON" ? "won" : "lost";
    if (outcome === "won") {
      wonCount += 1;
      if (conv.humanTakeover || conv.assignedAgentId) humanClosedWonCount += 1;
    } else {
      lostCount += 1;
    }

    const lines = ordered.map((m) => {
      const speaker = m.direction === "inbound" ? "Cliente" : conv.humanTakeover ? "Agente/Bot" : "Bot";
      return `${speaker}: ${anonymizeTranscriptText(m.content || `[${m.type}]`).slice(0, 220)}`;
    });

    samples.push({
      outcome,
      label: `${outcome.toUpperCase()} (${anonymizeTranscriptText(deal.name).slice(0, 50)})`,
      humanTakeover: conv.humanTakeover,
      transcript: lines.join("\n"),
    });
  }

  if (includeAbandoned) {
    const cutoff24h = new Date(now.getTime() - 24 * 3600_000);
    const staleConvs = await prisma.conversation.findMany({
      where: {
        orgId,
        status: { in: ["active", "waiting_agent"] },
        updatedAt: { gte: since, lte: cutoff24h },
      },
      include: {
        messages: { orderBy: { timestamp: "desc" }, take: 20 },
      },
      orderBy: { updatedAt: "desc" },
      take: 40,
    });

    for (const conv of staleConvs) {
      if (handledContactIds.has(conv.contactId)) continue;
      if (conv.messages.length < 3) continue;
      const lastMsg = conv.messages[0];
      const classification = classifyConversationOutcome({
        dealStatus: null,
        messageCount: conv.messages.length,
        lastMessageAt: lastMsg?.timestamp || conv.updatedAt,
        now,
      });
      if (classification !== "abandoned") continue;

      const ordered = [...conv.messages].reverse();
      const joined = ordered.map((m) => m.content || "").join(" ");
      if (!matchesNiche(joined, niche)) continue;

      handledContactIds.add(conv.contactId);
      abandonedCount += 1;

      const lines = ordered.map((m) => {
        const speaker = m.direction === "inbound" ? "Cliente" : "Bot";
        return `${speaker}: ${anonymizeTranscriptText(m.content || `[${m.type}]`).slice(0, 220)}`;
      });

      samples.push({
        outcome: "abandoned",
        label: `ABANDONADA (${conv.messages.length} msgs, sin cierre >24h)`,
        humanTakeover: conv.humanTakeover,
        transcript: lines.join("\n"),
      });
    }
  }

  return {
    samples,
    stats: {
      wonCount,
      lostCount,
      abandonedCount,
      humanClosedWonCount,
      totalAnalyzed: wonCount + lostCount + abandonedCount,
    },
  };
}

export async function runSalesLearningAnalysis(
  orgId: string,
  options?: { days?: number; niche?: SalesLearningNiche; includeAbandoned?: boolean },
): Promise<SalesLearningReport> {
  const days = Math.min(90, Math.max(1, Number(options?.days) || 30));
  const niche: SalesLearningNiche =
    options?.niche === "suplementos" || options?.niche === "hogar" ? options.niche : "all";
  const includeAbandoned = options?.includeAbandoned !== false;

  const now = new Date();
  const since = new Date(now.getTime() - days * 24 * 3600_000);

  const { samples, stats } = await collectSampleChats(orgId, since, now, niche, includeAbandoned);

  if (stats.totalAnalyzed === 0) {
    const emptyReport: SalesLearningReport = {
      id: crypto.randomUUID(),
      createdAt: now.toISOString(),
      days,
      niche,
      includeAbandoned,
      stats,
      summary: `No se encontraron conversaciones ganadas, perdidas ni abandonadas en los últimos ${days} días para el filtro elegido.`,
      lossReasons: [],
      winningPatterns: [],
      dropOffPoints: [],
      suggestions: [],
    };
    const prev = await getSalesLearningReports(orgId);
    await saveSalesLearningReports(orgId, [emptyReport, ...prev]);
    return emptyReport;
  }

  const aiConfig = await prisma.aIConfig.findFirst({ where: { isDefault: true, isActive: true } });
  if (!aiConfig) {
    throw new Error("No hay una configuracion de IA por defecto activa en Configuracion -> IA");
  }

  const wonSamples = samples.filter((s) => s.outcome === "won").slice(0, 10);
  const lostSamples = samples.filter((s) => s.outcome !== "won").slice(0, 10);
  const selected = [...wonSamples, ...lostSamples];

  let promptBody = "";
  for (let i = 0; i < selected.length; i += 1) {
    const block = `\n--- CASO #${i + 1} [${selected[i].label}] ---\n${selected[i].transcript}\n`;
    if (promptBody.length + block.length > 22000) break;
    promptBody += block;
  }

  const systemPrompt =
    "Eres un Director de Ventas y QA de WhatsApp e-commerce en Paraguay (Seiva: suplementos de bienestar y productos para el hogar).\n" +
    "Analiza conversaciones REALES anonimizadas (Ganadas vs Perdidas/Abandonadas) para extraer qué argumentos/cierres funcionan y dónde se caen los clientes.\n" +
    "REGLA CRITICA DE CUMPLIMIENTO META: Prohibido sugerir frases médicas o curativas (cura, sana, trata, previene, diabetes, cáncer, hipertensión, ozempic, testosterona, libido, bajar X kilos). Usa siempre lenguaje de bienestar general o utilidad práctica.\n" +
    "Responde EXCLUSIVAMENTE un JSON válido (sin texto adicional) con esta estructura exacta:\n" +
    `{
  "summary": "Resumen ejecutivo de 2-3 oraciones comparando ganadas y perdidas",
  "lossReasons": [{ "reason": "Motivo concreto", "percentage": 40 }],
  "winningPatterns": [{ "title": "Nombre corto", "niche": "suplementos|hogar|general", "objectionOrSituation": "Qué dijo el cliente", "winningResponse": "Qué respuesta o táctica destrabó la venta" }],
  "dropOffPoints": [{ "stage": "Ej: Pedido de ubicación / Precio / Horario", "pattern": "Qué ocurrió antes de abandonar", "recommendedFix": "Qué ajustar en el flujo" }],
  "suggestions": [{ "category": "objecion|faq|cierre", "niche": "suplementos|hogar|general", "title": "Título breve", "problem": "Por qué se pierde hoy", "ruleText": "Regla o respuesta lista para que la IA use en WhatsApp (español paraguayo, sin términos médicos)" }]
}`;

  const userPrompt =
    `Período analizado: últimos ${days} días (nicho: ${niche}).\n` +
    `Totales reales: ${stats.wonCount} ganadas (${stats.humanClosedWonCount} con cierre humano), ${stats.lostCount} perdidas marcadas, ${stats.abandonedCount} abandonadas (>24h).\n` +
    `Conversaciones:\n${promptBody}`;

  const rawAi = await generateResponse(aiConfig.id, [{ role: "user", content: userPrompt }], {
    systemPrompt,
    maxTokens: 2200,
  });

  const parsed = parseSalesLearningJson(rawAi);
  const report: SalesLearningReport = {
    id: crypto.randomUUID(),
    createdAt: now.toISOString(),
    days,
    niche,
    includeAbandoned,
    stats,
    ...parsed,
  };

  const prev = await getSalesLearningReports(orgId);
  await saveSalesLearningReports(orgId, [report, ...prev]);
  return report;
}

export async function applySalesLearningSuggestion(
  orgId: string,
  reportId: string,
  suggestionId: string,
) {
  const reports = await getSalesLearningReports(orgId);
  const report = reports.find((r) => r.id === reportId);
  if (!report) throw new Error("Reporte no encontrado");
  const suggestion = report.suggestions.find((s) => s.id === suggestionId);
  if (!suggestion) throw new Error("Sugerencia no encontrada");

  const safety = checkMetaPolicySafety(suggestion.ruleText);
  if (!safety.safe) {
    throw new Error(
      `Bloqueado por politica de Meta (terminos detectados: ${safety.flaggedTerms.join(", ")})`,
    );
  }

  const entryBlock = `[${suggestion.category.toUpperCase()} | ${suggestion.niche}] ${suggestion.title}\n${suggestion.ruleText}`;

  const existingKb = await prisma.botKnowledge.findFirst({
    where: { botId: null, filename: KNOWLEDGE_FILENAME },
  });

  if (!existingKb) {
    const content = `## Reglas aprobadas desde Aprendizaje de Ventas\n\n${entryBlock}\n`;
    await prisma.botKnowledge.create({
      data: {
        botId: null,
        filename: KNOWLEDGE_FILENAME,
        mimeType: "text/plain",
        content,
        size: Buffer.byteLength(content, "utf8"),
      },
    });
  } else if (!existingKb.content.includes(suggestion.ruleText)) {
    const nextContent = `${existingKb.content.trimEnd()}\n\n${entryBlock}\n`;
    await prisma.botKnowledge.update({
      where: { id: existingKb.id },
      data: {
        content: nextContent,
        size: Buffer.byteLength(nextContent, "utf8"),
      },
    });
  }

  suggestion.status = "applied";
  suggestion.appliedAt = new Date().toISOString();
  await saveSalesLearningReports(orgId, reports);

  return { report, suggestion, knowledgeFile: KNOWLEDGE_FILENAME };
}

export async function dismissSalesLearningSuggestion(
  orgId: string,
  reportId: string,
  suggestionId: string,
) {
  const reports = await getSalesLearningReports(orgId);
  const report = reports.find((r) => r.id === reportId);
  if (!report) throw new Error("Reporte no encontrado");
  const suggestion = report.suggestions.find((s) => s.id === suggestionId);
  if (!suggestion) throw new Error("Sugerencia no encontrada");

  suggestion.status = "dismissed";
  await saveSalesLearningReports(orgId, reports);
  return { report, suggestion };
}

export async function sendSalesLearningDigestNow(orgId: string, days = 7) {
  const existing = await getSalesLearningReports(orgId);
  const recent = existing[0];
  const isFresh =
    recent &&
    Date.now() - new Date(recent.createdAt).getTime() < 12 * 3600_000 &&
    recent.days === days;

  const report = isFresh
    ? recent
    : await runSalesLearningAnalysis(orgId, { days, niche: "all", includeAbandoned: true });

  const pendingSuggestions = report.suggestions.filter((s) => s.status === "pending").length;
  const tgResult = await notifyTelegramWeeklyLearning(orgId, {
    days: report.days,
    wonCount: report.stats.wonCount,
    lostCount: report.stats.lostCount,
    abandonedCount: report.stats.abandonedCount,
    topLossReasons: report.lossReasons,
    pendingSuggestions,
    summary: report.summary,
    appUrl: resolveAppUrl(),
  });

  return { report, telegram: tgResult };
}

function getAsuncionMondayClock(now: Date): { isMondayNineAm: boolean; dateKey: string } {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Asuncion",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  const isMonday = parts.weekday === "Mon";
  const hour = Number(parts.hour);
  const minute = Number(parts.minute);
  const dateKey = `${parts.year}-${parts.month}-${parts.day}`;
  return {
    isMondayNineAm: isMonday && hour === 9 && minute < 20,
    dateKey,
  };
}

export async function checkWeeklySalesLearningDigest(now = new Date()): Promise<void> {
  const { isMondayNineAm, dateKey } = getAsuncionMondayClock(now);
  if (!isMondayNineAm) return;

  const orgs = await prisma.organization.findMany({ select: { id: true } });
  for (const org of orgs) {
    const sentKey = `${DIGEST_SENT_PREFIX}${org.id}_${dateKey}`;
    const already = await prisma.setting.findUnique({ where: { key: sentKey } });
    if (already) continue;

    const tgCfg = await getRawTelegramConfig(org.id);
    if (!tgCfg.enabled || !tgCfg.botToken || tgCfg.chatIds.length === 0) continue;

    await prisma.setting.create({ data: { key: sentKey, value: new Date().toISOString() } }).catch(() => {});
    await sendSalesLearningDigestNow(org.id, 7).catch((err) => {
      console.warn(`[SALES_LEARNING] Error en digest semanal org ${org.id}:`, err?.message || err);
    });
  }
}
